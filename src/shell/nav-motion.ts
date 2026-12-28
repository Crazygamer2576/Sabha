/* A brief, optional visual handoff from Home to an original app. The real
   route stays unchanged until the 240 ms motion ends. The original app still
   opens full-screen; its document and navigation policy are untouched. */
export function installHomeNavMotion(nav: HTMLElement, root: HTMLElement): void {
  const phone = matchMedia('(max-width: 779px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const highlight = nav.querySelector<HTMLElement>('.nav-selection');
  if (!highlight) return;
  let pending = 0;
  const onHome = () => !!root.querySelector('.module-home') && phone.matches;
  const place = (link: HTMLElement): void => {
    const bar = nav.getBoundingClientRect();
    const item = link.getBoundingClientRect();
    highlight.style.left = `${item.left - bar.left}px`;
    highlight.style.width = `${item.width}px`;
  };
  const sync = (): void => {
    if (!onHome()) { nav.classList.remove('motion-ready'); return; }
    const active = nav.querySelector<HTMLElement>('a[aria-current="page"]');
    if (!active) return;
    highlight.style.transition = 'none';
    place(active);
    nav.classList.add('motion-ready');
  };
  const clear = (): void => {
    clearTimeout(pending);
    nav.removeAttribute('data-animating');
    nav.querySelectorAll('[data-motion-active]').forEach(link => link.removeAttribute('data-motion-active'));
  };
  // Route changes and screen resizing can alter the five slot widths.
  new MutationObserver(() => {
    requestAnimationFrame(sync);
    // Home's active slot grows from the old three-line navigation; measure
    // again after that first layout transition, not only on its first frame.
    window.setTimeout(sync, 280);
  }).observe(root, { childList: true });
  nav.addEventListener('transitionend', () => {
    if (!nav.hasAttribute('data-animating')) requestAnimationFrame(sync);
  });
  void document.fonts.ready.then(() => requestAnimationFrame(sync));
  window.addEventListener('resize', () => requestAnimationFrame(sync));
  window.addEventListener('hashchange', () => { clear(); requestAnimationFrame(sync); });
  nav.addEventListener('click', event => {
    const mouse = event as MouseEvent;
    const target = (event.target as Element).closest<HTMLAnchorElement>('a[data-route]');
    if (!target || !nav.contains(target) || event.defaultPrevented || mouse.button !== 0 ||
        mouse.ctrlKey || mouse.metaKey || mouse.shiftKey || mouse.altKey ||
        !onHome() || reduced.matches || target.getAttribute('aria-current') === 'page') return;
    event.preventDefault();
    clear();
    // Measure the *final* slot with motion disabled. Then restore the old
    // layout and animate the one highlight directly to that final rectangle,
    // instead of jumping between two independently fading active backgrounds.
    nav.classList.add('nav-measuring');
    nav.setAttribute('data-animating', '');
    target.setAttribute('data-motion-active', '');
    const bar = nav.getBoundingClientRect();
    const dest = target.getBoundingClientRect();
    const left = dest.left - bar.left, width = dest.width;
    nav.removeAttribute('data-animating');
    target.removeAttribute('data-motion-active');
    void nav.offsetWidth;
    nav.classList.remove('nav-measuring');
    requestAnimationFrame(() => {
      if (!onHome()) return;
      nav.setAttribute('data-animating', '');
      target.setAttribute('data-motion-active', '');
      highlight.style.transition = 'left .24s cubic-bezier(.2,.85,.3,1), width .24s cubic-bezier(.2,.85,.3,1)';
      highlight.style.left = `${left}px`;
      highlight.style.width = `${width}px`;
    });
    pending = window.setTimeout(() => { location.hash = target.hash; }, 260);
  });
  requestAnimationFrame(sync);
}
