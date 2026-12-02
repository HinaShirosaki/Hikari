const attachedCards = new WeakMap();
const activeCards = new WeakMap();
let nextCardId = 0;

// One controller per list, even when local and remote renderers share it.
// Return hide() so either renderer can dismiss the card before replacing rows.
export function attachRailHoverCard(listEl, options = {}) {
  const doc = listEl?.ownerDocument;
  if (!doc?.defaultView || !options.rowSelector) return () => {};
  const existing = attachedCards.get(listEl);
  if (existing) {
    existing.configure(options);
    return existing.hide;
  }
  const controller = createRailHoverCard(listEl, doc, options);
  attachedCards.set(listEl, controller);
  return controller.hide;
}

function createRailHoverCard(listEl, doc, initialOptions) {
  const view = doc.defaultView;
  let options = initialOptions;
  let card = null, anchor = null, hideTimer = null, observer = null;
  let pointerRow = null, focusRow = null, dismissedRow = null, overCard = false;
  const cancelHide = () => { view.clearTimeout(hideTimer); hideTimer = null; };
  const containsCard = target => !!target && !!card?.contains(target);
  function findRow(target) {
    const row = target?.closest?.(options.rowSelector);
    return row && listEl.contains(row) ? row : null;
  }

  function unlinkDescription() {
    if (!anchor || !card) return;
    const ids = (anchor.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== card.id);
    if (ids.length) anchor.setAttribute('aria-describedby', ids.join(' '));
    else anchor.removeAttribute('aria-describedby');
  }

  function stopWatching() {
    doc.removeEventListener('scroll', onScroll, true);
    doc.removeEventListener('keydown', onKeyDown);
    doc.removeEventListener('pointerdown', onOutsidePress, true);
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    view.removeEventListener('resize', hide);
    view.removeEventListener('blur', hide);
    observer?.disconnect();
  }

  function hide() {
    cancelHide();
    unlinkDescription();
    anchor = null;
    overCard = false;
    if (card) card.hidden = true;
    if (activeCards.get(doc) === hide) activeCards.delete(doc);
    stopWatching();
  }

  function scheduleHide() {
    cancelHide();
    hideTimer = view.setTimeout(hide, 150);
  }

  function onScroll(event) {
    // Ancestor scrolling does not bubble; capture it, while allowing the
    // pointer to scroll and select a long brief inside the card itself.
    if (!containsCard(event.target)) hide();
  }
  function onKeyDown(event) {
    if (event.key !== 'Escape') return;
    dismissedRow = anchor;
    hide();
  }
  function onOutsidePress(event) {
    if (!anchor?.contains(event.target) && !containsCard(event.target)) hide();
  }
  function onVisibilityChange() { if (doc.hidden) hide(); }

  function watch() {
    doc.addEventListener('scroll', onScroll, true);
    doc.addEventListener('keydown', onKeyDown);
    doc.addEventListener('pointerdown', onOutsidePress, true);
    doc.addEventListener('visibilitychange', onVisibilityChange);
    view.addEventListener('resize', hide);
    view.addEventListener('blur', hide);
    if (!view.MutationObserver) return;
    observer ||= new view.MutationObserver(() => {
      if (!anchor?.isConnected || !listEl.contains(anchor) || !anchor.getClientRects().length) hide();
    });
    observer.observe(listEl, { childList: true, subtree: true });
    for (let parent = listEl.parentElement; parent; parent = parent.parentElement) {
      observer.observe(parent, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
    }
  }

  function ensureCard() {
    if (card) return;
    card = doc.createElement('div');
    do { card.id = `rail-hover-card-${++nextCardId}`; } while (doc.getElementById(card.id));
    card.className = 'folder-tree-template__hover-card';
    card.setAttribute('role', 'tooltip');
    card.hidden = true;
    card.addEventListener('mouseenter', () => { overCard = true; cancelHide(); });
    card.addEventListener('mouseleave', event => {
      overCard = false;
      if (!anchor?.contains(event.relatedTarget) && focusRow !== anchor) scheduleHide();
    });
    doc.body.append(card);
  }

  function positionCard() {
    // Measure from the viewport origin so a previous position cannot squeeze
    // a wider replacement brief into the remaining inline space.
    card.style.left = '0px';
    card.style.top = '0px';
    const bounds = anchor.getBoundingClientRect(), box = card.getBoundingClientRect();
    const gap = 8;
    const preferred = bounds.right + gap + box.width <= view.innerWidth - gap
      ? bounds.right + gap : bounds.left - gap - box.width;
    card.style.left = `${Math.max(gap, Math.min(preferred, view.innerWidth - box.width - gap))}px`;
    card.style.top = `${Math.max(gap, Math.min(bounds.top, view.innerHeight - box.height - gap))}px`;
  }

  function show(row) {
    cancelHide();
    if (!row || row === dismissedRow) { hide(); return; }
    const label = row.querySelector(options.labelSelector || '.folder-tree-template__leaf-label, .folder-tree-template__label');
    const clippedLabel = label && label.scrollWidth > label.clientWidth ? label.textContent : '';
    const text = String((options.getText || ((_row, clipped) => clipped))(row, clippedLabel) || '').trim();
    if (row === anchor && !card?.hidden && card.textContent === text) return;
    // Empty rows must clear the previous brief immediately, rather than leave
    // stale text visible until a mouseout timer happens to run.
    hide();
    activeCards.get(doc)?.();
    if (!text) return;
    ensureCard();
    anchor = row;
    card.textContent = text;
    card.hidden = false;
    activeCards.set(doc, hide);
    const ids = new Set((row.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    ids.add(card.id);
    row.setAttribute('aria-describedby', [...ids].join(' '));
    positionCard();
    watch();
  }

  listEl.addEventListener('mouseover', event => {
    const row = findRow(event.target);
    if (row !== pointerRow) dismissedRow = null;
    pointerRow = row;
    show(row);
  });
  listEl.addEventListener('mouseout', event => {
    const row = findRow(event.target), next = findRow(event.relatedTarget);
    if (row === next) return;
    pointerRow = next;
    if (dismissedRow === row) dismissedRow = null;
    if (containsCard(event.relatedTarget)) { overCard = true; cancelHide(); }
    else if (next) show(next);
    else if (focusRow !== anchor) scheduleHide();
  });
  listEl.addEventListener('focusin', event => {
    const row = findRow(event.target);
    if (row !== focusRow) dismissedRow = null;
    focusRow = row;
    show(row);
  });
  listEl.addEventListener('focusout', event => {
    const row = findRow(event.target), next = findRow(event.relatedTarget);
    if (row === next) return;
    focusRow = next;
    if (dismissedRow === row) dismissedRow = null;
    if (!overCard && !containsCard(event.relatedTarget) && pointerRow !== anchor) hide();
  });
  listEl.addEventListener('dragstart', hide);

  return { hide, configure(nextOptions) { options = nextOptions; hide(); } };
}
