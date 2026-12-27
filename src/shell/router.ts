/** Hash router. One module mounted at a time, re-rendered on every store change. */

import type { Store } from '../core/store';
import type { ModuleId, SuiteData } from '../core/types';
import { mountHome } from '../modules/home';
import { mountOriginalSettings } from '../modules/original-settings';
import { mountOriginal } from '../modules/original';
import { confirmLeaveOriginal } from './original-switch';

export interface Ctx {
  host: HTMLElement;
  store: Store;
}

export type Update = (data: SuiteData) => void;
export type Mount = (ctx: Ctx) => Update;

export interface Route {
  id: ModuleId | 'home' | 'settings';
  dev: string;
  en: string;
  glyph: string;
  mount: Mount;
  /** Shown in the bottom nav; settings lives in the top bar instead. */
  inNav: boolean;
}

export const ROUTES: Route[] = [
  { id: 'home', dev: 'आज', en: 'Today', glyph: '🪔', mount: mountHome, inNav: true },
  { id: 'kahaani', dev: 'कहानी', en: 'Diary', glyph: '📖', mount: mountOriginal('diary', 'आज की कहानी', 'kahaani'), inNav: true },
  { id: 'karm', dev: 'कर्म', en: 'Karm', glyph: '⚔️', mount: mountOriginal('todo', 'आज के कर्म', 'karm'), inNav: true },
  { id: 'yatra', dev: 'यात्रा', en: 'Week', glyph: '🗺️', mount: mountOriginal('planner', 'साप्ताहिक योजना', 'yatra'), inNav: true },
  { id: 'kathaa', dev: 'कथा', en: 'Notes', glyph: '📜', mount: mountOriginal('kathaa', 'कथा', 'kathaa'), inNav: true },
  { id: 'settings', dev: 'आधार', en: 'Base', glyph: '⚙️', mount: mountOriginalSettings, inNav: false },
];

const byId = (id: string): Route => ROUTES.find((r) => r.id === id) ?? ROUTES[0]!;

export function currentRouteId(): string {
  const h = location.hash.replace(/^#\/?/, '').split('?')[0] ?? '';
  return h || 'home';
}

export function navigate(id: string, extra = ''): void {
  const next = `#/${id}${extra}`;
  if (location.hash === next) return;
  location.hash = next;
}

let androidBack: (()=>void)|null=null;
/** Called only from Android's Capacitor backButton event. Never exit Sabha. */
export function goBackInSabha(): void { androidBack?.(); }

export function startRouter(root: HTMLElement, store: Store): () => void {
  let mountedId: string | null = null;
  let update: Update | null = null;
  const trail=[currentRouteId()];
  let backTarget:string|null=null;
  androidBack=()=>{
    if(!root.isConnected || !root.querySelector('.module') || document.querySelector('.ritual-gate:not([hidden]),.sync-unlock'))return;
    const current=currentRouteId();
    if(current==='home')return; // Back at Home stays inside the app.
    const frame=root.querySelector<HTMLIFrameElement>('.module-original .original-frame');
    if(frame && !confirmLeaveOriginal(frame))return;
    // Honor the actual visited route (e.g. Notes opened directly from Home).
    // A deep link or restored route without history goes safely to Home.
    if(trail[trail.length-1]!==current)trail.push(current);
    trail.pop();
    const previous=trail[trail.length-1]??'home';
    if(previous!==current){backTarget=previous;navigate(previous);}
  };

  const render = () => {
    const id = currentRouteId();
    const route = byId(id);
    const data = store.current;

    // Keep the night-mode class in step with the data on every render.
    document.body.classList.toggle('night', data.settings.night);

    document.querySelectorAll<HTMLElement>('.nav a').forEach((a) => {
      const on = a.dataset.route === id;
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });

    if (mountedId !== id) {
      // Every module attaches delegated event handlers. Mount into a fresh
      // child each time so old handlers leave with their detached host; if we
      // reused `root`, a click on "Delete" could hit all four modules.
      root.replaceChildren();
      const viewHost = document.createElement('div');
      viewHost.className = `module module-${route.id}`;
      root.appendChild(viewHost);
      update = route.mount({ host: viewHost, store });
      mountedId = id;
    }
    root.setAttribute('aria-busy', 'false');
    update?.(data);
  };

  store.subscribe(render);
  window.addEventListener('hashchange', () => {
    const id=currentRouteId();
    if(backTarget===id)backTarget=null;
    else {
      backTarget=null;
      if(trail[trail.length-1]!==id)trail.push(id);
      if(trail.length>40)trail.shift();
    }
    mountedId = null;
    window.scrollTo({ top: 0 });
    render();
  });
  render();
  return render;
}
