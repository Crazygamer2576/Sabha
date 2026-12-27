import { navigate } from './router';

/** The original HTML files stay independent; navigation belongs to Sabha's shell. */
export const ORIGINALS = [
  { id: 'kahaani', label: 'Diary' },
  { id: 'karm', label: 'To-Do' },
  { id: 'yatra', label: 'Week' },
  { id: 'kathaa', label: 'Notes' },
] as const;
export type OriginalId = typeof ORIGINALS[number]['id'];
export type SwipeRoute = OriginalId | 'home';
const ORDER: readonly SwipeRoute[] = ['home', ...ORIGINALS.map(({id})=>id)];

/** Left = ahead; right = back. Stop at the ends; never surprise-wrap an editor. */
export function adjacentOriginal(id: SwipeRoute, direction: -1 | 1): SwipeRoute {
  const index=ORDER.indexOf(id);
  return ORDER[Math.max(0,Math.min(ORDER.length-1,index+direction))]!;
}

export function swipeDirection(dx: number, dy: number): -1 | 1 | null {
  // A 55px horizontal gesture is deliberate on a phone, but does not demand
  // a quarter-screen drag. Vertical scrolling still wins decisively.
  if (Math.abs(dx) < 55 || Math.abs(dx) < Math.abs(dy) * 1.35) return null;
  return dx > 0 ? -1 : 1;
}

export function confirmLeaveOriginal(frame: HTMLIFrameElement): boolean {
  const active = frame.contentDocument?.activeElement;
  const editing = !!active?.matches('input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable="true"]') &&
    !active.closest('.add-panel:not(.show), [hidden]') &&
    // Opening Diary focuses its empty onboarding name; that is not a draft.
    !(active.id === 'setup-name' && !(active as HTMLInputElement).value.trim());
  return !editing || window.confirm('Save your unfinished writing or task first. Switch apps anyway?');
}

const originalBlocked = 'button:not(.grantha:not(.add)), a, input, textarea, select, label, [contenteditable], [role="button"]:not(.grantha:not(.add)), .task[data-task], [draggable="true"], .add-panel, .overlay';
const homeBlocked = 'input, textarea, select, label, [contenteditable], [role="button"], button:not(.sabha-world), a';

/** Capture only a committed horizontal swipe; do not steal vertical scrolling/taps. */
export function installAppSwipe(target:Document|HTMLElement,onSwipe:(direction:-1|1)=>void,home=false,
  canStart:()=>boolean=()=>true):void {
  // The original Notes shelf is made of large book-shaped buttons. A swipe
  // across a book should switch apps; a tap still opens that same book. Small
  // buttons, editors, modals and draggable tasks remain protected.
  let start:{x:number;y:number;id:number;selection:string;vertical:boolean}|null=null;
  const blocked=home?homeBlocked:originalBlocked;
  const doc=target.nodeType===9?target as Document:target.ownerDocument;
  target.addEventListener('touchstart',(raw)=>{
    const event=raw as TouchEvent;
    start=null;
    if(!canStart() || event.touches.length!==1 || (event.target as Element)?.closest?.(blocked))return;
    const touch=event.touches[0]!;
    start={x:touch.clientX,y:touch.clientY,id:touch.identifier,
      selection:doc?.getSelection()?.toString()??'',vertical:false};
  },{passive:true,capture:true});
  target.addEventListener('touchmove',(raw)=>{
    const event=raw as TouchEvent;
    if(!start||event.touches.length!==1){start=null;return;}
    const touch=[...event.touches].find(t=>t.identifier===start!.id);
    if(!touch){start=null;return;}
    const dx=touch.clientX-start.x,dy=touch.clientY-start.y;
    if(!start.vertical && Math.abs(dy)>18 && Math.abs(dy)>Math.abs(dx)*1.2)start.vertical=true;
    // Claim a horizontal gesture early, before Android WebView starts a page
    // pan and cancels its touch stream. Never block a vertical scroll.
    if(!start.vertical && Math.abs(dx)>18 && Math.abs(dx)>Math.abs(dy)*1.35 && event.cancelable)event.preventDefault();
  },{passive:false,capture:true});
  target.addEventListener('touchend',(raw)=>{
    const event=raw as TouchEvent;
    if(!start||event.touches.length){start=null;return;}
    const touch=[...event.changedTouches].find(t=>t.identifier===start!.id);
    if(!touch){start=null;return;}
    const direction=start.vertical?null:swipeDirection(touch.clientX-start.x,touch.clientY-start.y);
    // Do not navigate when this gesture actually selected new text. A stale
    // selection from an earlier gesture must not disable all future swipes.
    const selection=doc?.getSelection()?.toString()??'';
    const selectedNow=!!selection && selection!==start.selection;
    start=null;
    if(direction && !selectedNow)onSwipe(direction);
  },{passive:true,capture:true});
  target.addEventListener('touchcancel',()=>{start=null;},{passive:true,capture:true});
}

/** Home is first in the same sequence, not a separate gesture dead end. */
export function mountHomeSwipe(host:HTMLElement):void {
  installAppSwipe(host,direction=>{
    if(!host.isConnected)return;
    const next=adjacentOriginal('home',direction);
    if(next!=='home')navigate(next);
  },true);
}

/** Swipe inside the same-origin iframe; never rewrite the original's HTML. */
export function mountOriginalSwitch(host:HTMLElement,id:OriginalId,frame:HTMLIFrameElement):void {
  frame.addEventListener('load',()=>{
    const doc=frame.contentDocument;
    if(!doc)return;
    installAppSwipe(doc,direction=>{
      if(!host.isConnected||!confirmLeaveOriginal(frame))return;
      const next=adjacentOriginal(id,direction);
      if(next!==id)navigate(next);
    },false,()=>{
      // The To-Do workshop's future two-level navigation keeps horizontal
      // gestures inside its checklist/tabs. Only its read-only overview may
      // use Sabha's app-switch gesture. Decide at touchstart (capture phase):
      // child stopPropagation is too late after a parent capture handler.
      if(id!=='karm')return true;
      const view=frame.contentWindow as (Window&{todoNavigationMode?:()=>string})|null;
      return view?.todoNavigationMode?.()!=='inside';
    });
  });

  if(id!=='karm')return;
  const add=document.createElement('button');
  add.type='button';
  add.className='original-task-fab';
  add.innerHTML='<span class="original-task-plus" aria-hidden="true">＋</span><span>New task</span>';
  add.setAttribute('aria-label','New To-Do task');
  add.disabled=true;
  frame.addEventListener('load',()=>{
    add.disabled=false;
    const panel=frame.contentDocument?.getElementById('addPanel');
    if(panel){
      const observer=new MutationObserver(()=>{add.hidden=panel.classList.contains('show');});
      observer.observe(panel,{attributes:true,attributeFilter:['class']});
      window.addEventListener('hashchange',()=>{if(!host.isConnected)observer.disconnect();},{once:true});
    }
  });
  add.addEventListener('click',()=>{
    try{
      const original=frame.contentWindow as (Window&{openAdd?:()=>void})|null;
      if(typeof original?.openAdd!=='function')throw new Error('To-Do has not loaded');
      original.openAdd();
    }catch{
      add.title='To-Do did not load. Return Home and reopen To-Do.';
      add.setAttribute('aria-label',add.title);
    }
  });
  host.append(add);
}
