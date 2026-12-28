import { istDate } from '../core/dates';
import { Capacitor } from '@capacitor/core';

// Ritual actions belong to the installed Android app. The website can read
// server receipts for its score, but authentication alone never writes one.
const androidRitual = () => Capacitor.getPlatform() === 'android';
import { mountUpdateCheck } from '../native/updates';
import { enrollBiometric, revokeBiometric, biometricPunch } from '../native/biometrics';
import { Store } from '../core/store';
import { esc } from '../ui/dom';
import { client, configured, refreshRitualRecords, recordRitual, clearRitualRecords, ritualToday, RitualReceiptPendingError, verifiedMissedMorning, markMissedMorning } from './service';
import { PrivateQRScanner } from './scanner';
import { lockEncryptedSync, syncOriginals, syncStatus, syncIsUnlocked, prepareLogoutVault, finishLogoutVault, flushSuiteOrThrow, UnsavedSuiteError, pauseSyncForSignout, resumeSyncAfterFailedSignout, setupEncryptedSync, attachEncryptedPages, pageSyncConfigured, pageSyncStatus, reviewPageConflicts, pageSyncConflicts } from './original-sync';
import { protectedValues, cancelPreparedVault } from './local-vault';
import { announceSignout } from './signout-signal';

const NIGHT_VIEW_KEY = 'sabha::night-view';
const SIGNOUT_NOTICE_KEY = 'sabha::signout-notice';
let scanner: PrivateQRScanner | null = null;
let panel: HTMLDivElement;
let onEntry: () => void;
let onPreview: () => void;
let kind: 'morning' | 'night' = 'morning';
let entered = false;
let busy = false;
// Supabase's PostgrestError is an object with a message, not always an Error
// instance. Show the server's explanation instead of misreporting every SQL
// rejection (including an out-of-hours scan) as a connection failure.
const errorText = (e: unknown): string => {
  if (e && typeof e === 'object' && 'message' in e && typeof e.message === 'string' &&
      e.message.trim() && e.message.trim() !== '{}') {
    return e.message;
  }
  return 'The server request could not be confirmed. Check the synced record before trying again.';
};
const setError = (message: string) => { const el = panel.querySelector<HTMLElement>('.ritual-error'); if (el) el.textContent = message; };
function stopCamera(): void { scanner?.stop(); scanner = null; }
/** End an account session without silently destroying local originals or suite data. */
async function endAccountSession(allowUnprotected = false): Promise<string> {
  if(!allowUnprotected && syncIsUnlocked()){
    await syncOriginals();
    await syncOriginals(); // Recheck edits made while the first attempt was in flight.
    if(syncStatus()!=='Encrypted originals synced')
      throw new Error(`${syncStatus()}. Sign-out paused; encrypted original edits must sync first.`);
    if(pageSyncConfigured && pageSyncStatus()!=='Encrypted page reports synced')
      throw new Error(`${pageSyncStatus()}. Sign-out paused; encrypted page reports must sync first.`);
  }
  // Even an explicitly forced sign-out must wait for a pull already underway.
  // Otherwise it could write an original-app key AFTER the vault was sealed.
  await pauseSyncForSignout();
  let signedOut=false;
  try {
    if(!allowUnprotected && syncIsUnlocked() &&
      (syncStatus()!=='Encrypted originals synced'||pageSyncConfigured&&pageSyncStatus()!=='Encrypted page reports synced'))
      throw new Error('Encrypted sync changed during sign-out. Retry after checking both original and page sync status.');
    flushSuiteOrThrow();
    let prepared: Awaited<ReturnType<typeof prepareLogoutVault>>;
    let warning = '';
    try { prepared = await prepareLogoutVault(); }
    catch (err) {
      if(err instanceof UnsavedSuiteError)throw err;
      if (!allowUnprotected) throw new Error(`Local data could not be safely locked: ${errorText(err)} Sign out anyway? It will remain readable in this browser.`);
      warning = 'Local data could not be locked and remains readable in this browser.';
    }
    if (!prepared && !allowUnprotected && Object.keys(protectedValues(localStorage)).length)
      throw new Error('Local data could not be safely locked without the private sync passphrase. Nothing was deleted; unlock sync or make an independent backup first.');
    const { error } = await client!.auth.signOut({scope:'local'});
    if (error) {
      // Nothing was removed. Do not replay an obsolete vault after an error.
      try { await cancelPreparedVault(prepared,localStorage); }
      catch { throw new Error(`${error.message}. The local vault could not be disarmed; readable entries were kept. Do not delete browser data.`); }
      throw error;
    }
    signedOut=true; // Never resume cloud work after the account session ends.
    const otherTabsNotified=announceSignout();
    if (prepared) {
      try {
        if(!await finishLogoutVault(prepared)) warning='Local backup changed during sign-out, so readable entries were kept. Please check this device before using a shared browser.';
      } catch {
        warning='Local locking was interrupted. The encrypted copy remains, but some entries may still be readable on this device.';
      }
    }
    if (!prepared && Object.keys(protectedValues(localStorage)).length) warning ||= 'Local data remains readable in this browser. Unlock private sync before signing out to lock it.';
    if(!otherTabsNotified)warning += ' Other open tabs could not be notified; close them manually before using a shared device.';
    window.dispatchEvent(new Event('sabha:account-signed-out'));
    lockEncryptedSync();clearRitualRecords();
    entered=false;sessionStorage.removeItem('sabha::entered-on');
    return warning;
  } finally {
    if(!signedOut)resumeSyncAfterFailedSignout();
  }
}
function reloadAfterSignout(message:string):void {
  sessionStorage.setItem(SIGNOUT_NOTICE_KEY,message);
  history.replaceState(null,'',location.pathname+location.search+'#/home');
  location.reload(); // Drop in-memory suite data and create a clean account gate.
}
function shellBlocked(value: boolean): void {
  document.body.classList.toggle('ritual-gated', value);
  panel.hidden = !value;
}
function draw(inner: string, scene: 'login' | 'morning' | 'night' | 'closed' = 'login'): void {
  stopCamera();
  shellBlocked(true);
  const night = scene === 'night' || scene === 'closed';
  panel.innerHTML = `<div class="ritual-layout ritual-layout-${scene} ${night ? 'ritual-layout-night' : ''}">
    <section class="ritual-scene" aria-label="Sabha identity">
      <div class="ritual-brand"><span class="ritual-seal">स</span><span>सभा<small>Your daily space</small></span></div>
      ${scene === 'login' ? `<div class="ritual-scene-center ritual-login-scene"><div class="ritual-login-orbit" aria-hidden="true"><span>✦</span></div>
        <p>A little space for your day.</p></div><div class="ritual-scene-foot ritual-login-foot">Right where you left off.</div>` : `<div class="ritual-scene-center"><span class="ritual-kicker">${night ? 'Time to wind down' : 'A fresh start'}</span>
        <div class="ritual-scene-title">${night ? 'आज का दिन<br><em>यहीं पूर्ण।</em>' : 'आज का पन्ना<br><em>तुम्हारे नाम।</em>'}</div>
        <p>${night ? 'The last promise of today is to rest.' : 'Show up. Turn the page. Begin.'}</p></div>
      <div class="ritual-scene-foot"><span>One day · one page</span><span>Private by design</span></div>`}
    </section>
    <section class="ritual-panel"><div class="ritual-label"><span class="ritual-label-mark">${scene === 'login' ? 'Your account' : night ? 'Night check-out' : 'Morning check-in' }</span><span>${scene === 'login' ? 'One day · one page' : 'सभा · SABHA'}</span></div>${inner}${import.meta.env.DEV ? '<p class="ritual-review-link"><a href="/review/morning-missed.html">Review the 07:30 / 08:30 no-QR rule ↗</a><small>Local mock only · not live account access</small></p>' : ''}</section>
  </div>`;
  // Safe update checks remain reachable even when login or today's QR is
  // unavailable. This does not bypass the gate or expose saved originals.
  const updateArea=panel.querySelector<HTMLElement>('.ritual-panel');
  if(updateArea)mountUpdateCheck(updateArea,true);
  // A tall scanner must not inherit a login form's scroll position on phones.
  panel.scrollTop = 0;
}
function login(message = ''): void {
  if (!message) {message=sessionStorage.getItem(SIGNOUT_NOTICE_KEY)??'';sessionStorage.removeItem(SIGNOUT_NOTICE_KEY);}
  draw(`<div class="ritual-login-copy"><h1>Welcome back</h1><p>Come on in. Pick up where you left off.</p></div>
    <form id="ritual-login"><label>Email address <input name="email" type="email" autocomplete="username" inputmode="email" enterkeyhint="next" required></label>
      <label>Password <input name="password" type="password" autocomplete="current-password" enterkeyhint="go" required minlength="8"></label>
      <div class="ritual-actions"><button type="submit">Sign in</button></div></form>
    <div class="ritual-login-links"><a href="./recover.html">Forgot password?</a><button type="button" data-ritual="signup">Create account</button></div>
    <p class="ritual-error" role="alert">${esc(message)}</p>
    <small>${androidRitual() ? 'Your camera stays off until you choose to scan. Fingerprint private-sync unlock comes after sign-in, if saved.' : 'Website sign-in never records a QR punch. Unlock private sync separately after signing in.'}</small>`);
}
function nightView(): void {
  const notice=sessionStorage.getItem(SIGNOUT_NOTICE_KEY)??'';
  sessionStorage.removeItem(SIGNOUT_NOTICE_KEY);
  draw(`<h1>The day is closed.</h1><p>Your night punch was recorded on the server, and you have signed out. Wind down for sleep.</p>${notice?`<p role="alert">${esc(notice)}</p>`:''}<p>Calls, alarms, and emergency access on your phone are not restricted by Sabha.</p><button data-ritual="login">Return to sign in</button>`, 'closed');
}
function enterDay(missedDay: string | null = null): void {
  // An account-only late entry does not create a QR receipt or award points.
  markMissedMorning(missedDay);
  document.body.classList.remove('sabha-preview');
  document.getElementById('sabha-preview-label')?.remove();
  sessionStorage.setItem('sabha::entered-on', istDate());
  entered = true; shellBlocked(false); onEntry();
}
function enterLocalPreview(): void {
  if (!import.meta.env.DEV) return; // Never available in packaged Windows/Android builds.
  stopCamera();
  markMissedMorning(null);
  entered = false; // Not a morning check-in, and night scanning is unavailable.
  document.body.classList.add('sabha-preview');
  const badge = document.createElement('div');
  badge.id = 'sabha-preview-label';
  badge.textContent = 'LOCAL PREVIEW · NO CHECK-IN · NO CLOUD SYNC';
  document.body.appendChild(badge);
  shellBlocked(false);
  onPreview(); // Bypass ONLY the sync unlock in this explicitly chosen local preview.
}
async function useSyncedDay(): Promise<void> {
  // No web ritual gate. The verified account and the separate private-sync
  // passphrase guard access; a phone receipt may still appear in the score.
  // A phone's night checkout never silently signs out a separate website tab.
  if (!androidRitual()) { enterDay(); return; }
  if (ritualToday('night')) {
    try {
      const warning=await endAccountSession(false);
      localStorage.setItem(NIGHT_VIEW_KEY,istDate());
      reloadAfterSignout(warning);
    } catch(err) {scanScreen('night',`Night QR is already recorded, but readable data could not be sealed and you remain signed in: ${errorText(err)} Use Retry safe sign-out after resolving this.`);}
    return;
  }
  if (ritualToday('morning')) { enterDay(); return; }
  // The receipt query above remains authoritative for existing check-ins.
  // Only a fresh, authenticated server-clock response can grant late access.
  // A missing RPC, offline request or unverifiable clock fails closed.
  const missedDay=await verifiedMissedMorning();
  if (missedDay) { enterDay(missedDay); return; }
  scanScreen('morning');
}
function accountSyncError(message: string): void {
  draw(`<h1>Account sync unavailable.</h1><p>Sabha did not open private data or record a ritual. Check your connection, then retry your verified account session.</p><div class="ritual-actions"><button data-ritual="retry-account">Retry account sync</button><button data-ritual="logout">Sign out</button></div><p class="ritual-error" role="alert">${esc(message)}</p>`);
}
function scanScreen(mode: 'morning' | 'night', message = ''): void {
  if (!androidRitual()) { accountSyncError(message || 'QR scanning is only available in the Android app.'); return; }
  kind = mode;
  draw(`<h1>${mode === 'morning' ? 'Begin with the real page.' : 'Night QR sign-out.'}</h1>
    <p>${mode === 'morning' ? 'Before the cutoff, scan your same printed QR to enter Sabha: 04:30–07:29:59 IST Monday–Friday; 04:30–08:29:59 IST Saturday–Sunday. After the cutoff, sign in and check your synced status to enter with a missed morning and no QR points.' : 'Scan that same QR to log out and begin wind-down. Night window: 20:30–23:59 IST.'}</p>
    <div class="ritual-camera"><video id="ritual-video" playsinline muted aria-label="Live camera view for local QR scanning"></video><span id="ritual-camera-idle">Camera off</span></div>
    <div class="ritual-actions"><button data-ritual="biometric-punch">Use strong biometric</button><button data-ritual="biometric-enroll">Set up biometrics</button><button data-ritual="biometric-revoke">Remove biometric key</button><button data-ritual="start-camera">Start camera</button><button data-ritual="stop-camera">Stop camera</button>${mode === 'night' ? `<button data-ritual="refresh">Retry safe sign-out / check synced night QR</button>${import.meta.env.VITE_ORIGINAL_SYNC === 'true' ? `<button data-ritual="unlock-for-signout">Unlock private sync to seal this device</button>${pageSyncConflicts().length?'<button data-ritual="review-pages">Review page conflict</button>':''}` : ''}<button data-ritual="cancel">Back to Sabha</button>` : `<button data-ritual="refresh">Check synced record / late access</button><button data-ritual="logout">Sign out</button>${import.meta.env.DEV ? '<button data-ritual="preview">Explore locally tonight · no check-in</button>' : ''}`} </div>
    <p class="ritual-error" role="alert">${esc(message)}</p>
    <small>Biometric points require a Google-rooted, hardware-attested, biometric-only key and a fresh server-verified signature; a local fingerprint popup alone cannot score. The QR remains available. The camera runs only while this screen is open. QR frames stay on this device; only the server receipt and time are synced.</small>`, mode);
}
async function beginCamera(): Promise<void> {
  if (!androidRitual() || busy || scanner) return;
  const video = panel.querySelector<HTMLVideoElement>('#ritual-video');
  if (!video) return;
  setError('');
  const idle = panel.querySelector<HTMLElement>('#ritual-camera-idle');
  const start = panel.querySelector<HTMLButtonElement>('[data-ritual="start-camera"]');
  start?.setAttribute('disabled', '');
  const current = new PrivateQRScanner(video, () => { void onScan(); });
  scanner = current;
  try {
    await current.start();
    if (scanner !== current) { current.stop(); return; }
    if (idle) idle.hidden = true;
  } catch (e) {
    current.stop(); if (scanner === current) scanner = null;
    setError(`Camera unavailable: ${errorText(e)} Nothing was recorded.`);
  } finally { start?.removeAttribute('disabled'); }
}
async function onScan(): Promise<void> {
  if (!androidRitual() || busy) return;
  busy = true;
  // Freeze the QR action before awaiting the network. A separate UI event
  // cannot turn an in-flight morning receipt into a night sign-out (or vice versa).
  const scannedKind = kind;
  stopCamera();
  const idle = panel.querySelector<HTMLElement>('#ritual-camera-idle');
  if (idle) idle.textContent = 'QR recognized. Confirming with the server…';
  try {
    const event = await recordRitual(scannedKind);
    if (scannedKind === 'morning') {
      enterDay();
    } else {
      // Night is committed first; only then is the session ended.
      const warning=await endAccountSession(false);
      localStorage.setItem(NIGHT_VIEW_KEY,event.ist_day);
      reloadAfterSignout(warning);
    }
  } catch (e) {
    const retry=e instanceof RitualReceiptPendingError || scannedKind==='night';
    scanScreen(scannedKind, `${errorText(e)} ${retry ? 'Use the synced-record retry button before any new scan.' : 'No new punch-in was confirmed.'}`);
  } finally { busy = false; }
}
export function setupRitualGate(enter: () => void, preview: () => void): void {
  onEntry = enter;
  onPreview = preview;
  panel = document.createElement('div');
  panel.className = 'ritual-gate';
  // Individual status/error nodes announce changes; making the whole gate a
  // live region re-announces a large screen on every small state transition.
  document.body.appendChild(panel);
  if (!configured || !client) {
    // A missing/mistyped publishable account configuration is a failed
    // release, NEVER permission to read the four originals without signing in.
    draw('<h1>Account unavailable.</h1><p role="alert">Sabha account service is not configured in this build. No original apps or saved entries were opened. Install a correctly configured release; do not clear app data.</p>');
    return;
  }
  draw('<h1>Checking account…</h1><p>Camera is off. Verifying your saved sign-in before opening Sabha.</p>');
  // Android keyboards can emit Enter without performing a browser form submit.
  // Route that key through the same validated submit as the visible button.
  panel.addEventListener('keydown', e => {
    const input=e.target;
    if(e.key!=='Enter' || e.isComposing || !(input instanceof HTMLInputElement) ||
      input.name!=='password' || input.form?.id!=='ritual-login')return;
    e.preventDefault();
    if(!busy)input.form.requestSubmit(input.form.querySelector<HTMLButtonElement>('button[type="submit"]')!);
  });
  panel.addEventListener('submit', async e => {
    if (!(e.target instanceof HTMLFormElement) || e.target.id !== 'ritual-login') return;
    e.preventDefault(); // Even a second Enter must not reload the page while busy.
    if(busy)return;
    const form=e.target;
    const submit=form.querySelector<HTMLButtonElement>('button[type="submit"]');
    busy = true; setError('');
    form.setAttribute('aria-busy','true');
    if(submit){submit.disabled=true;submit.textContent='Signing in…';}
    const values = new FormData(form);
    const email = String(values.get('email') ?? '').trim();
    const password = String(values.get('password') ?? '');
    try {
      const { error } = await client!.auth.signInWithPassword({ email, password });
      if (error) { setError(error.message); return; }
      try { await refreshRitualRecords(); await useSyncedDay(); }
      catch (err) { scanScreen('morning', `Signed in, but sync is unavailable: ${errorText(err)}`); }
    } catch (err) {
      setError(`Sign-in could not be verified: ${errorText(err)}`);
    } finally {
      busy = false;
      if(form.isConnected){form.removeAttribute('aria-busy');if(submit){submit.disabled=false;submit.textContent='Sign in';}}
    }
  });
  panel.addEventListener('click', async e => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ritual]');
    if (!button || busy) return;
    switch (button.dataset.ritual) {
      case 'retry-account':
        busy = true; setError('Checking your account…');
        try {
          const {data,error}=await client!.auth.getUser();
          if(error || !data.user)throw error || new Error('Account is not signed in.');
          await refreshRitualRecords(); await useSyncedDay();
        } catch(err) {accountSyncError(errorText(err));}
        finally {busy=false;}
        break;
      case 'biometric-enroll':
        busy=true;stopCamera();setError('Checking hardware attestation and revocation with the server…');
        try{await enrollBiometric();setError('Biometric key verified for this account. Use strong biometric to record today’s punch.');}
        catch(err){setError(`${errorText(err)} No punch was recorded. QR remains available.`);}
        finally{busy=false;}break;
      case 'biometric-revoke':
        if(!window.confirm('Remove this account’s server-verified punch key from the server and this phone? QR will still work. This does not remove your separate phone-only private-sync biometric unlock.'))break;
        busy=true;stopCamera();setError('Revoking biometric key…');
        try{await revokeBiometric();setError('Biometric key removed. Set it up again or use QR.');}
        catch(err){setError(`Revocation could not be confirmed: ${errorText(err)} Use QR.`);}
        finally{busy=false;}break;
      case 'biometric-punch': {
        busy=true;stopCamera();const selected=kind;
        setError('Waiting for strong biometric and server verification…');
        try{
          const event=await biometricPunch(selected);
          if(selected==='morning')enterDay();
          else{
            const warning=await endAccountSession(false);
            localStorage.setItem(NIGHT_VIEW_KEY,event.ist_day);
            reloadAfterSignout(warning);
          }
        }catch(err){scanScreen(selected,`${errorText(err)} Check synced record before trying again; QR remains available.`);}
        finally{busy=false;}
        break;
      }
      case 'start-camera': if(androidRitual())void beginCamera(); break;
      case 'stop-camera': stopCamera(); { const idle = panel.querySelector<HTMLElement>('#ritual-camera-idle'); if (idle) { idle.hidden = false; idle.textContent='Camera off'; } } break;
      case 'cancel':
        stopCamera();
        // A confirmed night check-out cannot be cancelled back into an
        // unlocked day merely because safe local sealing is still pending.
        if (kind === 'night' && ritualToday('night'))
          setError('Night QR is already recorded. Retry safe sign-out; returning to Sabha is blocked until local data is safely sealed.');
        else if (entered) shellBlocked(false);
        else setError('Unlock private sync to seal your local data before leaving the night gate.');
        break;
      case 'review-pages': reviewPageConflicts(); break;
      case 'unlock-for-signout':
        if (!ritualToday('night')) {setError('No server-confirmed night QR yet. Scan the printed marker first.');break;}
        stopCamera();
        setupEncryptedSync(()=>{
          if(pageSyncConfigured)attachEncryptedPages(Store.load(localStorage).store);
          void useSyncedDay();
        });
        break;
      case 'preview': if (kind === 'morning' && import.meta.env.DEV) enterLocalPreview(); break;
      case 'login': login(); break;
      case 'refresh':
        stopCamera(); busy = true; setError('Checking the synced record…');
        try { await refreshRitualRecords(); await useSyncedDay(); }
        catch (err) { setError(`Cannot verify a synced punch-in: ${errorText(err)}`); }
        finally { busy = false; }
        break;
      case 'logout':
        stopCamera(); busy = true;
        try {const warning=await endAccountSession(true);reloadAfterSignout(`Signed out. No night QR event was recorded. ${warning}`);}
        catch(err){setError(`Could not sign out: ${errorText(err)}`);}
        finally{busy=false;}
        break;
      case 'signup': {
        const form = panel.querySelector<HTMLFormElement>('#ritual-login');
        if (!form?.reportValidity()) break;
        busy = true; setError('Creating account…');
        try {
          const formData = new FormData(form);
          const { error } = await client!.auth.signUp({ email:String(formData.get('email')), password:String(formData.get('password')) });
          setError(error ? error.message : 'Account requested. Check your email for confirmation, then sign in.');
        } catch (err) { setError(`Account request could not be confirmed: ${errorText(err)}`); }
        finally { busy = false; }
        break;
      }
    }
  });
  window.addEventListener('sabha:sync-unlock-signed-out',()=>{
    stopCamera();entered=false;sessionStorage.removeItem('sabha::entered-on');
    clearRitualRecords();location.hash='#/home';
    reloadAfterSignout('Signed out. No night QR event was recorded. Local data may remain readable because private sync was not unlocked.');
  });
  // Manual sign-out never fakes the night ritual. Known local data is sealed
  // and verified before plaintext is removed; force remains an explicit fallback.
  window.addEventListener('sabha:settings-signout', async event => {
    if (busy || !client) return;
    const allowUnsynced=!!(event as CustomEvent<{allowUnsynced:boolean}>).detail?.allowUnsynced;
    const reply=(message:string,needConfirm=false)=>window.dispatchEvent(
      new CustomEvent('sabha:settings-signout-result',{detail:{message,needConfirm}}));
    busy=true;
    try {
      if (!allowUnsynced && syncIsUnlocked()) {
        await syncOriginals(); // Finish an in-flight sync first.
        await syncOriginals(); // Then check for any edits made during it.
        if (syncStatus()!=='Encrypted originals synced' || pageSyncConfigured && pageSyncStatus()!=='Encrypted page reports synced') {
          reply(`${syncStatus()}; ${pageSyncStatus()}. Sign out anyway? Unsynced edits stay on this device.`,true);
          return;
        }
      }
      stopCamera();
      const warning=await endAccountSession(allowUnsynced);
      reloadAfterSignout(`Signed out. No night QR event was recorded. ${warning}`);
    } catch(err) {
      const text=errorText(err);
      reply(`Could not sign out: ${text}`,text.includes('Local data could not be safely locked'));
    }
    finally {busy=false;}
  });
  window.addEventListener('sabha:start-night', () => { if (androidRitual() && entered && !busy) scanScreen('night'); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); });
  window.addEventListener('pagehide', stopCamera);
  window.addEventListener('hashchange', stopCamera);
  const checkDate = () => { if (entered && sessionStorage.getItem('sabha::entered-on') !== istDate()) {
    markMissedMorning(null);
    if (androidRitual()) { entered = false; sessionStorage.removeItem('sabha::entered-on'); scanScreen('morning'); }
    else sessionStorage.setItem('sabha::entered-on',istDate()); // New web day needs no new punch.
  } };
  // The one printed QR creates an ACCOUNT-WIDE receipt. If the other device
  // records night while this device is still open, fetch that server record
  // when it is foregrounded and periodically while online. Never infer a
  // night event from this device's clock or invent one when offline.
  const checkSyncedNight = async () => {
    checkDate();
    if (!entered || busy) return;
    busy = true;
    try {
      await refreshRitualRecords();
      if (androidRitual() && ritualToday('night')) await useSyncedDay();
    } catch { /* No verified receipt: do not claim a remote check-out. */ }
    finally { busy = false; }
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void checkSyncedNight(); });
  window.addEventListener('focus', () => { void checkSyncedNight(); });
  window.setInterval(() => { void checkSyncedNight(); }, 60_000);
  void (async () => {
    // A missing saved session is normal on first launch. Never use a locally
    // cached session as authorization: verify any existing session online.
    const { data: saved, error: sessionError } = await client.auth.getSession();
    if (!saved.session) {
      if (localStorage.getItem(NIGHT_VIEW_KEY) === istDate()) nightView();
      else login(sessionError ? 'Could not check your saved sign-in. Try again when online.' : '');
      return;
    }
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) {
      login('Unable to verify your account online. Sign in again when connected.');
      return;
    }
    try { await refreshRitualRecords(); await useSyncedDay(); }
    catch (err) { scanScreen('morning', `Sync unavailable: ${errorText(err)} Nothing has been confirmed.`); }
  })().catch(e => login(errorText(e)));
}
