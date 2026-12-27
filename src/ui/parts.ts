/** Shared markup used by more than one module. */

import { esc } from './dom';

export const sectionHead = (dev: string, en: string, extra = ''): string => `
  <div class="row between" style="align-items:baseline">
    <div>
      <div class="sheet-title hi">${esc(dev)}</div>
      <div class="eyebrow">${esc(en)}</div>
    </div>
    ${extra}
  </div>`;

export const statCard = (value: string | number, label: string): string =>
  `<div class="stat"><b>${esc(String(value))}</b><span>${esc(label)}</span></div>`;

export const meter = (rate: number): string =>
  `<div class="meter" role="img" aria-label="${Math.round(rate * 100)}%"><i style="width:${Math.max(0, Math.min(1, rate)) * 100}%"></i></div>`;

export const empty = (message: string): string => `<div class="empty">${esc(message)}</div>`;

export const stars = (value: number, attrs = ''): string =>
  `<div class="stars" ${attrs}>${[1, 2, 3, 4, 5]
    .map((n) => `<button type="button" data-star="${n}" class="${n <= value ? 'on' : ''}" aria-label="${n} star">★</button>`)
    .join('')}</div>`;

/* The five shlokas the diary opened with. */
export const SHLOKAS: [string, string][] = [
  ['कर्मण्येवाधिकारस्ते मा फलेषु कदाचन', 'You have a right to your actions alone, never to their fruits. — Gita 2.47'],
  ['योगः कर्मसु कौशलम्', 'Yoga is excellence in action. — Gita 2.50'],
  ['उद्धरेदात्मनात्मानम्', 'Lift yourself by your own self. — Gita 6.5'],
  ['समत्वं योग उच्यते', 'Equanimity is called yoga. — Gita 2.48'],
  ['श्रद्धावान् लभते ज्ञानम्', 'The one with faith attains knowledge. — Gita 4.39'],
];

/** Deterministic pick for a date, so the same day always shows the same shloka. */
export function shlokaFor(date: string): [string, string] {
  const t = Date.parse(date + 'T00:00:00Z');
  const n = Number.isNaN(t) ? 0 : Math.floor(t / 86_400_000);
  return SHLOKAS[((n % SHLOKAS.length) + SHLOKAS.length) % SHLOKAS.length]!;
}
