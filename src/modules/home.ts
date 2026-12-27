import { istDate, longDate, istTime12 } from '../core/dates';
import { Capacitor } from '@capacitor/core';
import { configured, ritualToday, ritualRecords, istClock, missedMorningToday } from '../ritual/service';
import { scoreFromCurrentOriginals, type ScorePreview } from '../domain/score-sources';
import { pageSyncConfigured, pageSyncStatus, syncPageReports, copyPlanToTodo, toggleHomeTodoTask, syncIsUnlocked } from '../ritual/original-sync';
import { readHomeTodo, type HomeTodoDay } from '../domain/home-todo';
import { navigate } from '../shell/router';
import { mountHomeSwipe } from '../shell/original-switch';
import type { Ctx, Update } from '../shell/router';
import { esc, toast } from '../ui/dom';

const timeNow = () => istTime12();

export function mountHome({ host, store }: Ctx): Update {
  let todo:HomeTodoDay|null=null;
  let todoError='';
  let todoBusy=false;
  const update: Update = () => {
    const preview=document.body.classList.contains('sabha-preview');
    const score = configured && !preview
      ? scoreFromCurrentOriginals(localStorage,store.current,ritualRecords(),istDate(),pageSyncConfigured) : null;
    todo=null;todoError='';
    if(!preview && configured){
      try{todo=readHomeTodo(localStorage,istDate());}
      catch(error){todoError=error instanceof Error?error.message:'Could not read original To-Do tasks.';}
    }
    host.innerHTML = view(store.current.sabha.days[istDate()]?.pages ?? 0,score,todo,todoError,todoBusy);
  };
  const timer = window.setInterval(() => {
    if (!host.isConnected) { clearInterval(timer); return; }
    const el = host.querySelector<HTMLElement>('.sabha-clock');
    if (el) el.textContent = timeNow();
  }, 1000);
  window.addEventListener('sabha:sync-status', () => { if(host.isConnected) update(store.current); });
  window.addEventListener('storage', event => {
    if(host.isConnected && event.key?.startsWith('dharmaTodo::'))update(store.current);
  });
  window.addEventListener('focus',()=>{
    if(host.isConnected && !todoBusy && todo?.raw!==localStorage.getItem(`dharmaTodo::day:${istDate()}`))update(store.current);
  });
  mountHomeSwipe(host);
  const savePages=():void=>{
    const input=host.querySelector<HTMLInputElement>('#pages-today');
    const v=Number(input?.value);
    if(!input || !input.value.trim() || !Number.isInteger(v) || v<0 || v>500){
      toast('Enter a page count from 0 to 500','bad');return;
    }
    const applied=store.update(d=>{ d.sabha.startedOn ??= istDate(); (d.sabha.days[istDate()] ??= {}).pages=v; });
    if(!applied){toast('Page count was not changed: this tab is no longer allowed to save. Reopen Sabha safely.','bad');return;}
    // The same verified local write is required for button AND keyboard saves.
    if(!store.flush()){
      toast('Page count could not be saved to this device. It remains only in memory; use the unsaved-data download or Retry save before leaving.','bad');
      return;
    }
    if(pageSyncConfigured){void syncPageReports();toast('Page count saved here. Check encrypted page-sync status before signing out.');}
    else toast('Page count saved on this device only');
  };
  host.addEventListener('submit',event=>{
    if(!(event.target instanceof HTMLFormElement) || !event.target.matches('.sabha-page-row'))return;
    event.preventDefault();
    savePages();
  });
  host.addEventListener('keydown',event=>{
    const input=event.target;
    if(event.key!=='Enter' || event.isComposing || !(input instanceof HTMLInputElement) ||
      input.id!=='pages-today' || !host.contains(input))return;
    event.preventDefault();
    input.form?.requestSubmit();
  });
  host.addEventListener('click', (event) => {
    const t = (event.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!t || !host.contains(t)) return;
    if (t.dataset.action === 'go') { navigate(t.dataset.to!); return; }
    if (t.dataset.action === 'todo-tick') {
      if(todoBusy || !todo || !syncIsUnlocked()){
        toast('Unlock private sync before ticking original To-Do tasks here.','bad');return;
      }
      const index=Number(t.dataset.index);
      const task=Number.isInteger(index) ? todo.tasks[index] : undefined;
      if(!task){toast('This To-Do task changed. Refresh Home and try again.','bad');update(store.current);return;}
      const raw=todo.raw,date=istDate();
      todoBusy=true;t.setAttribute('disabled','');
      void toggleHomeTodoTask(date,task.id,raw,task.done)
        .then(()=>toast('To-Do updated here. Check encrypted sync status before leaving.'))
        .catch(error=>toast(error instanceof Error?error.message:'To-Do tick could not be saved.','bad'))
        .finally(()=>{todoBusy=false;if(host.isConnected)update(store.current);});
      return;
    }
    if (t.dataset.action === 'night-scan' && configured && Capacitor.getPlatform()==='android') {
      window.dispatchEvent(new Event('sabha:start-night'));
    }
    if (t.dataset.action === 'copy-plan') {
      if(!window.confirm('Copy this week’s unfinished Planner battles into their dated original To-Do lists? Existing To-Do tasks will not be changed. Completing either copy will not tick the other.'))return;
      const button=t as HTMLButtonElement;button.disabled=true;
      void copyPlanToTodo().then(({imported,skipped})=>toast(
        `Planner → To-Do: ${imported} copied locally, ${skipped} already present. Completing To-Do will not tick Planner. Check encrypted sync status before leaving.`
      )).catch(e=>toast(`Planner copy paused: ${e instanceof Error?e.message:'Planner import failed'}`,'bad'))
        .finally(()=>{button.disabled=false;});
      return;
    }
  });
  return update;
}

function scoreAtTop(score:ScorePreview|null):string {
  if(!score)return '';
  const {sections,total,week}=score.score;
  const percent=Math.max(0,Math.min(100,total));
  return `<section class="sabha-score" aria-label="Weekly score estimate">
    <div class="sabha-score-head"><span>THIS WEEK · ${esc(week)}</span><span>ESTIMATE${score.issues.length?' · PARTIAL DATA':''}</span></div>
    <div class="sabha-score-line"><strong>${total}</strong><span>/ 100 points</span><div class="sabha-score-track" role="progressbar" aria-label="Weekly score" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><i style="width:${percent}%"></i></div></div>
    <details class="sabha-score-details"><summary>Score details${score.issues.length?' · check data':''}</summary>
      <div class="sabha-score-breakdown"><span>Tasks ${sections.tasks}/40</span><span>Morning ${sections.punch}/20</span><span>Night ${sections.night}/15</span><span>Diary ${sections.journal}/10</span><span>Reading &amp; writing ${sections.book}/10</span><span>Plan ${sections.plan}/5</span></div>
      <small>Based on readable data on this device and ${score.receipts} server-confirmed ritual records. Pages are self-reported${pageSyncConfigured?`; ${esc(pageSyncStatus())}`:' and stored on this device'}.</small>
      ${score.issues.filter(issue=>!issue.startsWith('Physical pages')).map(issue=>`<p role="status">⚠ ${esc(issue)}</p>`).join('')}
    </details>
  </section>`;
}

function todoAtTop(day:HomeTodoDay|null,error:string,busy:boolean,preview:boolean):string {
  const tasks=day?.tasks??[];
  const done=tasks.filter(task=>task.done).length;
  const canTick=!preview && !!day && syncIsUnlocked() && !busy;
  return `<section class="sabha-card sabha-home-todo" aria-label="Today's original To-Do">
    <div class="sabha-card-top"><span>TODAY · ORIGINAL TO-DO</span><span>${error?'CHECK DATA':preview?'LOCAL PREVIEW':`${done} / ${tasks.length} DONE`}</span></div>
    <div class="sabha-home-todo-heading"><h2>आज के कर्म</h2><button data-action="go" data-to="karm">Open To-Do ↗</button></div>
    ${error?`<p class="sabha-todo-message" role="alert">${esc(error)}</p>`:
      preview?'<p class="sabha-todo-message">No account tasks are shown in this local preview.</p>':
      !tasks.length?'<p class="sabha-todo-message">No tasks in the original To-Do for today.</p>':
      `<div class="sabha-home-todo-list">${tasks.slice(0,4).map((task,index)=>`
        <div class="sabha-task ${task.done?'is-done':''}">
          <button type="button" data-action="todo-tick" data-index="${index}" aria-label="${task.done?'Reopen':'Complete'}: ${esc(task.name)}" aria-pressed="${task.done}" ${canTick?'':'disabled'}>${task.done?'✓':''}</button>
          <div><span>${esc(task.name)}</span></div>
        </div>`).join('')}</div>${tasks.length>4?`<small class="sabha-todo-more">${tasks.length-4} more in the original To-Do</small>`:''}
      ${!syncIsUnlocked()?'<small class="sabha-todo-more">Unlock private sync to tick tasks here.</small>':''}`}
  </section>`;
}

function view(pages: number, score:ScorePreview|null,todo:HomeTodoDay|null,todoError:string,todoBusy:boolean): string {
  const today = istDate();
  const preview = document.body.classList.contains('sabha-preview');
  const onAndroid = Capacitor.getPlatform()==='android';
  const punch = ritualToday('morning');
  const missed = !preview && missedMorningToday();
  const late = punch ? istClock(punch.recorded_at) > '05:35' : false;
  return `<div class="sabha-main">${preview ? '<div class="sabha-preview-note"><strong>Local preview only.</strong> No QR check-in or cloud sync has been saved. Anything you write stays in this preview browser and could be lost if its address changes. Do not use this as your only copy. Refresh the page to leave the preview.</div>' : ''}
    <div class="sabha-heading"><div><div class="sabha-eyebrow">YOUR DAY · दिन की शुरुआत</div><h1>सुप्रभात<span class="sabha-accent">.</span></h1>
      <p>${esc(longDate(today))}</p></div><div class="sabha-live"><span class="sabha-dot"></span><span class="sabha-clock">${timeNow()}</span> IST</div></div>
    ${todoAtTop(todo,todoError,todoBusy,preview)}
    ${scoreAtTop(score)}
    <div class="sabha-grid"><section class="sabha-primary">
      <div class="sabha-card sabha-punch"><div class="sabha-card-top"><span>01 / MORNING CHECK-IN · ANDROID ONLY</span><span>WAKE TARGET 05:30 · PUNCH BY 05:35</span></div>
        <div class="sabha-punch-body"><div><div class="sabha-muted">Your first commitment</div>
          <h2>${preview ? 'Take a look around.' : punch ? 'You showed up.' : missed ? 'Morning missed. Continue your day.' : configured ? 'The day begins here.' : 'Account setup pending.'}</h2>
          <p>${preview ? 'This is an unsynced local preview for tonight. Return for a real morning QR check-in during the allowed window.' : punch ? `Your <strong>server-confirmed</strong> phone punch-in was ${esc(istClock(punch.recorded_at))} IST${late ? ' · after 05:35' : ''}.` : missed ? 'Morning check-in was missed. Sabha is open without a morning receipt; morning points are <strong>0</strong>.' : configured && !onAndroid ? 'Website sign-in and private sync never count as a punch-in. Use the Android app to record a morning ritual.' : configured ? 'Use the Android morning ritual before the cutoff. No camera frame is uploaded.' : 'Account sync is not configured yet. No punch-in can be recorded.'}</p></div>
          <span class="sabha-status-pill">${preview ? 'LOCAL PREVIEW · NOT CHECKED IN' : punch ? '✓ SYNCED CHECK-IN' : missed ? 'MORNING MISSED · 0 POINTS' : configured && !onAndroid ? 'WEBSITE OPEN · NO PUNCH RECORDED' : configured ? 'PHONE PUNCH PENDING' : 'NOT ACTIVE YET'}</span></div>
      </div>
      <div class="sabha-worlds"><div class="sabha-section-head"><div><span class="sabha-eyebrow">YOUR FOUR SPACES</span><h3>The original apps.</h3></div></div>
        <div class="sabha-world-grid">
          <button class="sabha-world story" data-action="go" data-to="kahaani"><span>01 / REFLECT</span><strong>आज की कहानी</strong><small>Your original diary.</small><i>↗</i></button>
          <button class="sabha-world actions" data-action="go" data-to="karm"><span>02 / ACT</span><strong>आज के कर्म</strong><small>Your original To-Do.</small><i>↗</i></button>
          <button class="sabha-world time" data-action="go" data-to="yatra"><span>03 / PLAN</span><strong>साप्ताहिक योजना</strong><small>Your original weekly planner.</small><i>↗</i></button>
          <button class="sabha-world book" data-action="go" data-to="kathaa"><span>04 / WRITE</span><strong>कथा</strong><small>Your original Kathaa.</small><i>↗</i></button>
        </div></div>
      <div class="sabha-card sabha-plan-copy"><div class="sabha-card-top"><span>PLANNER → TO-DO</span><span>ONE-WAY · EXPLICIT</span></div>
        <p>After saving this week's battles in the original Planner, copy unfinished tasks to their dated original To-Do lists. Existing tasks and Planner checkboxes stay unchanged; your To-Do receives an encrypted local backup first.</p>
        <button data-action="copy-plan" ${preview||!configured?'disabled':''}>Copy current Planner week to To-Do</button>
        <small>Repeating this skips linked tasks. Diary's tomorrow vow already links to To-Do. This does not prove completion time or enforce a restriction.</small>
      </div>
    </section><aside class="sabha-side">
      <div class="sabha-card sabha-read"><div class="sabha-card-top"><span>PHYSICAL READING</span><span>50 PAGES / DAY</span></div>
        <h3>${Math.min(50, pages)}<small> / 50 pages logged</small></h3><p>Record physical pages when you read. ${pageSyncConfigured ? `Encrypted account sync: ${esc(pageSyncStatus())}. Self-report is not proof of reading.` : 'This count is stored on this device only and is not part of cloud sync.'}</p>
        <form class="sabha-page-row"><input type="number" id="pages-today" min="0" max="500" step="1" enterkeyhint="done" required value="${pages}" aria-label="Physical pages read today"/><button type="submit" data-action="pages">Save pages</button></form>
      </div>
      ${onAndroid ? `<div class="sabha-night-action"><span>Night phone ritual · from 20:30 IST</span>
        <button data-action="night-scan" ${configured && !preview ? '' : 'disabled'}>${preview ? 'Night ritual unavailable in local preview' : configured ? 'Open night check-out ↗' : 'Night ritual available after account setup'}</button>
      </div>` : '<div class="sabha-night-action"><span>Website access</span><p>No website QR punching or night check-out. Use the Android app for rituals; sign out here from Settings whenever you wish.</p></div>'}
    </aside></div></div>`;
}
