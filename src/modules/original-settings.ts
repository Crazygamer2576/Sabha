import type { Ctx, Update } from '../shell/router';
import { configured } from '../ritual/service';
import { pageSyncConfigured, pageSyncStatus, pageSyncConflicts, syncPageReports, reviewPageConflicts, showPageRecovery, syncStatus, syncConflicts, syncOriginals, reviewSyncConflicts, showSyncRecovery } from '../ritual/original-sync';
import { toast, esc } from '../ui/dom';
import { mountAndroidFocus } from '../native/android-focus';
import { mountUpdateCheck } from '../native/updates';

/** Shell settings only; the four embedded original HTML documents stay untouched. */
export function mountOriginalSettings({ host }: Ctx): Update {
  const localPreview=document.body.classList.contains('sabha-preview');
  host.innerHTML = `
    <div class="sabha-settings">
      <section class="card">
        <div class="eyebrow">SABHA · ACCOUNT</div>
        <h1 class="sheet-title" style="margin:12px 0">Your account</h1>
        <p>Sign out on this device. This does <strong>not</strong> count as a night QR scan. To record the night ritual, use the QR control on Home instead.</p>
        <p>Your four original apps and unsynced edits are never deliberately discarded. When private sync is unlocked, Sabha verifies an encrypted copy on this device before removing readable entries at sign-out; enter the same private passphrase to restore them next time.</p>
        <p><strong>Shared-device warning:</strong> entries may still be readable before sign-out, if a browser tab closes unexpectedly, or if you choose “Sign out anyway” after a backup problem. Keep independent backups; do not rely on this as device-level encryption.</p>
        ${configured ? '<button class="settings-signout" type="button" data-settings="ask-signout">Sign out of Sabha</button>' : '<p>Account sign-in is not configured in this preview.</p>'}
        <div class="settings-confirm" hidden>
          <p>Sign out now without recording a night QR check-in?</p>
          <div class="settings-actions"><button type="button" data-settings="confirm-signout">Yes, sign out</button><button type="button" data-settings="cancel-signout">Cancel</button></div>
        </div>
        <p class="settings-feedback" role="status" aria-live="polite"></p>
      </section>
      <section class="card">
        <div class="eyebrow">SABHA · ORIGINALS</div>
        <h2 class="sheet-title hi" style="margin:12px 0">मूल ऐप सुरक्षित हैं</h2>
        <p>The four original apps remain unchanged. Their own Backup/Export controls are still important; don't use cloud sync as your only copy.</p>
        <p>When configured and unlocked, Sabha syncs encrypted snapshots of their saved data. ${pageSyncConfigured ? 'Physical-page counts have an opt-in encrypted sync path; unverified or conflicting reports stay on this device.' : 'Your separate physical-page count is still stored only on this device.'} The explicit one-way Planner → To-Do copy is on Home. The score is informational only; Sunday device restrictions are not active.</p>
        ${localPreview ? '' : `<div class="settings-sync-tools"><h3>Backup &amp; sync</h3>
          ${import.meta.env.VITE_ORIGINAL_SYNC === 'true' ? `<p data-original-sync-status role="status">Originals: ${esc(syncStatus())}</p><div class="settings-actions"><button type="button" data-sync="retry">Retry encrypted sync</button><button type="button" data-sync="review" ${syncConflicts().length?'':'hidden'}>Review original conflict</button><button type="button" data-sync="recovery">Original recovery copies</button></div>` : ''}
          <p>${pageSyncConfigured ? `Page reports: ${esc(pageSyncStatus())}` : 'Page counts are stored on this device only.'}</p>
          <div class="settings-actions">${pageSyncConfigured ? `<button type="button" data-sync="retry-pages">Retry page sync</button>${pageSyncConflicts().length?'<button type="button" data-sync="review-pages">Review page conflict</button>':''}` : ''}<button type="button" data-sync="page-recovery">Encrypted page backup</button></div>
        </div>`}
      </section>
    </div>`;
  mountUpdateCheck(host.querySelector<HTMLElement>('.sabha-settings')!);
  mountAndroidFocus(host.querySelector<HTMLElement>('.sabha-settings')!);
  const updateSyncStatus=()=>{
    if(!host.isConnected){window.removeEventListener('sabha:sync-status',updateSyncStatus);return;}
    const text=host.querySelector<HTMLElement>('[data-original-sync-status]');
    if(text)text.textContent=`Originals: ${syncStatus()}`;
    const review=host.querySelector<HTMLButtonElement>('[data-sync="review"]');
    if(review)review.hidden=syncConflicts().length===0;
  };
  window.addEventListener('sabha:sync-status',updateSyncStatus);
  const confirm = host.querySelector<HTMLElement>('.settings-confirm')!;
  const feedback = host.querySelector<HTMLElement>('.settings-feedback')!;
  const buttons = () => host.querySelectorAll<HTMLButtonElement>('[data-settings]');
  let waiting = false;
  const result = (event: Event) => {
    if (!host.isConnected) {window.removeEventListener('sabha:settings-signout-result',result);return;}
    const info = (event as CustomEvent<{message:string;needConfirm?:boolean}>).detail;
    waiting = false;
    buttons().forEach(b=>b.disabled=false);
    feedback.textContent = info.message;
    if (info.needConfirm) {
      confirm.hidden = false;
      const yes=host.querySelector<HTMLButtonElement>('[data-settings="confirm-signout"]')!;
      yes.dataset.settings='force-signout';
      yes.textContent='Sign out anyway · local edits remain here';
    }
  };
  window.addEventListener('sabha:settings-signout-result',result);
  host.addEventListener('click',event=>{
    const syncButton=(event.target as HTMLElement).closest<HTMLButtonElement>('[data-sync]');
    if(syncButton && host.contains(syncButton) && !localPreview){
      switch(syncButton.dataset.sync){
        case 'retry': void syncOriginals().catch(e=>toast(`Encrypted sync unavailable: ${e instanceof Error?e.message:'Retry failed'}`,'bad')); break;
        case 'review': reviewSyncConflicts(); break;
        case 'recovery': void showSyncRecovery().catch(e=>toast(`Original recovery unavailable: ${e instanceof Error?e.message:'Could not read encrypted backups'}`,'bad')); break;
        case 'retry-pages': void syncPageReports().catch(e=>toast(`Page sync unavailable: ${e instanceof Error?e.message:'Retry failed'}`,'bad')); break;
        case 'review-pages': reviewPageConflicts(); break;
        case 'page-recovery': void showPageRecovery().catch(e=>toast(`Page recovery unavailable: ${e instanceof Error?e.message:'Could not read encrypted backups'}`,'bad')); break;
      }
      return;
    }
    const button=(event.target as HTMLElement).closest<HTMLButtonElement>('[data-settings]');
    if (!button||waiting)return;
    switch(button.dataset.settings){
      case 'ask-signout': confirm.hidden=false;feedback.textContent='';break;
      case 'cancel-signout': confirm.hidden=true;feedback.textContent='';break;
      case 'confirm-signout':
      case 'force-signout': {
        const allowUnsynced=button.dataset.settings==='force-signout';
        waiting=true;buttons().forEach(b=>b.disabled=true);
        feedback.textContent=allowUnsynced?'Signing out on this device…':'Checking encrypted sync before signing out…';
        window.dispatchEvent(new CustomEvent('sabha:settings-signout',{detail:{allowUnsynced}}));
        break;
      }
    }
  });
  return () => {};
}
