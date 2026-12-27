import type { Ctx, Update } from '../shell/router';
import { mountOriginalSwitch, confirmLeaveOriginal, type OriginalId } from '../shell/original-switch';
import diary from '../originals/diary.html?raw';
import todo from '../originals/todo.html?raw';
import planner from '../originals/planner.html?raw';
import kathaa from '../originals/kathaa.html?raw';

/** Four owner-supplied apps (reviewed phone Diary/Notes layouts), mounted only after sign-in. */
const documents = { diary, todo, planner, kathaa } as const;

/**
 * srcdoc retains a same-origin iframe and the originals' localStorage links,
 * but there are no directly navigable /originals/*.html URLs after deployment.
 * Vite loads the full owner app HTML; only reviewed Diary/Notes layouts changed.
 */
export function mountOriginal(filename: keyof typeof documents, title: string, route: OriginalId) {
  return ({ host }: Ctx): Update => {
    host.classList.add('module-original');

    const frame = document.createElement('iframe');
    frame.className = 'original-frame';
    frame.srcdoc = documents[filename];
    frame.title = title;

    host.append(frame);
    mountOriginalSwitch(host, route, frame);
    // The same single back-to-Sabha arrow is available on web AND Android.
    // This is not the old navigation dock; horizontal app switching is a swipe.
    const back = document.createElement('a');
    back.className = 'original-back';
    back.href = '#/home';
    back.setAttribute('aria-label', 'Back to Sabha');
    back.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M14.5 5 7.5 12l7 7M8 12h12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    back.addEventListener('click', event => { if (!confirmLeaveOriginal(frame)) event.preventDefault(); });
    host.append(back);
    return () => { /* Do not remount an original when shell state updates. */ };
  };
}
