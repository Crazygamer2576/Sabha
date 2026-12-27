/** Tiny DOM helpers shared by every module. */

export const esc = (s: string): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

export const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  html = '',
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.innerHTML = html;
  return node;
};

/**
 * Re-render without throwing away the caret.
 *
 * Every module rebuilds its HTML on each store change, so an input being
 * typed into would otherwise lose focus and cursor position on every
 * keystroke that triggers a save.
 */
export function preserveFocus(host: HTMLElement, render: () => void): void {
  const active = document.activeElement;
  const within = active instanceof HTMLElement && host.contains(active) ? active : null;
  const id = within?.id ?? '';
  const start = within && 'selectionStart' in within ? (within as HTMLInputElement).selectionStart : null;
  const end = within && 'selectionEnd' in within ? (within as HTMLInputElement).selectionEnd : null;
  const scrollTop = host.scrollTop;

  render();

  if (id) {
    const next = host.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    if (next) {
      next.focus({ preventScroll: true });
      if (start !== null && 'selectionStart' in next) {
        try {
          (next as HTMLInputElement).setSelectionRange(start, end ?? start);
        } catch {
          /* not a selectable input */
        }
      }
    }
  }
  host.scrollTop = scrollTop;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function toast(message: string, kind: 'ok' | 'bad' = 'ok'): void {
  const host = document.getElementById('toast-host');
  if (!host) return;
  const node = el('div', { class: `toast${kind === 'bad' ? ' bad' : ''}` }, esc(message));
  host.replaceChildren(node);
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.remove(), 2600);
}

export function confirmBox(message: string, detail = ''): Promise<boolean> {
  return new Promise((resolve) => {
    const host = el('div', { class: 'sheet-host open' });
    host.innerHTML = `
      <div class="sheet-bg" data-close></div>
      <div class="sheet" role="dialog" aria-modal="true">
        <div class="sheet-title">${esc(message)}</div>
        ${detail ? `<p class="lede" style="margin-top:8px">${esc(detail)}</p>` : ''}
        <div class="row" style="margin-top:18px;justify-content:flex-end">
          <button class="btn ghost" data-close>Rehne do</button>
          <button class="btn danger" data-yes>Haan, karo</button>
        </div>
      </div>`;
    const done = (v: boolean) => {
      host.remove();
      document.removeEventListener('keydown', onKey);
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') done(false);
    };
    host.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-close]')) done(false);
      if (t.closest('[data-yes]')) done(true);
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(host);
    host.querySelector<HTMLElement>('[data-yes]')?.focus();
  });
}

/** A bottom sheet (or centred dialog on wide screens) built from HTML. */
export function openSheet(html: string, onMount?: (sheet: HTMLElement) => void, onClose?: () => void): { close: () => void } {
  const host = el('div', { class: 'sheet-host open' });
  host.innerHTML = `<div class="sheet-bg" data-close></div><div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  const close = () => {
    if (!host.isConnected) return;
    host.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  host.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-close]')) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(host);
  const sheet = host.querySelector<HTMLElement>('.sheet')!;
  onMount?.(sheet);
  sheet.querySelector<HTMLElement>('input, textarea, select, button')?.focus();
  return { close };
}

/** Read a form's named fields into a plain object. */
export function formValues(scope: HTMLElement | Document): Record<string, string> {
  const out: Record<string, string> = {};
  scope.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('[name]').forEach((n) => {
    out[n.name] = n.value;
  });
  return out;
}

export const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;
