// Serial dilution drawn as the bench sees it: the stock, the first well made
// from it, then each following well, with the volume carried along every
// arrow, the buffer added to each well, and what the last well discards.
// Shared by Plate's serial dilution dialog and the notebook's linked-assay
// preview; each caller passes its own translated labels (HTML strings).
//
// The Table / Illustration choice is a per-viewer preference kept in
// localStorage, so both places open in the view the user last picked.

const VIEW_STORAGE_KEY = 'hikari.serialDilutionView';
const VIEWS = ['table', 'illustration'];

export function getSerialDilutionView() {
  try {
    const stored = globalThis.localStorage?.getItem(VIEW_STORAGE_KEY);
    return VIEWS.includes(stored) ? stored : 'table';
  } catch {
    return 'table';
  }
}

function storeSerialDilutionView(view) {
  try {
    globalThis.localStorage?.setItem(VIEW_STORAGE_KEY, view);
  } catch {
    // Private windows and blocked storage: the switch still works for this page.
  }
}

export function buildSerialDilutionViewSwitchHtml(view, labels) {
  const button = (id, label) => `<button type="button" data-serial-dilution-view="${id}" aria-pressed="${view === id}">${label}</button>`;
  return `<div class="serial-dilution-view-switch" role="group">${button('table', labels.table)}${button('illustration', labels.illustration)}</div>`;
}

function applyView(section, view) {
  section.dataset.serialDilutionViews = view;
  section.querySelectorAll?.('[data-serial-dilution-view]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.serialDilutionView === view));
  });
}

// One listener on a container that re-renders its content: every section in
// it carries data-serial-dilution-views and switches together.
export function bindSerialDilutionViewSwitch(root) {
  if (!root?.addEventListener) return;
  root.addEventListener('click', (event) => {
    const button = event.target?.closest?.('[data-serial-dilution-view]');
    if (!button || !root.contains(button)) return;
    const view = VIEWS.includes(button.dataset.serialDilutionView) ? button.dataset.serialDilutionView : 'table';
    storeSerialDilutionView(view);
    [root, ...root.querySelectorAll('[data-serial-dilution-views]')]
      .filter((section) => section.dataset?.serialDilutionViews !== undefined)
      .forEach((section) => applyView(section, view));
    // A switch may sit outside the section it controls (Plate's dialog header).
    root.querySelectorAll('[data-serial-dilution-view]').forEach((other) => {
      other.setAttribute('aria-pressed', String(other.dataset.serialDilutionView === view));
    });
  });
}

function discardVolumeOf(row) {
  if (row?.transferMessage?.id === 'dilution.discardVolume') return String(row.transferMessage.params?.volume || '');
  return /^Discard\s+(.+)$/.exec(String(row?.transferOrDiscard || ''))?.[1] || '';
}

// A 1.5 mL microcentrifuge tube in side view: the cap sits on a collar at the
// top of the body, a hinge strap joins the cap to that collar on the left, the
// thumb tab is a flat ledge off the cap's lower edge on the right; below the collar is a straight barrel
// with graduations, then the cone to a rounded tip. The liquid (with a
// meniscus) follows the tube's own outline, so no clip path is needed.
const microTubeSvg = (level) => `
        <svg class="serial-dilution-tube" viewBox="0 0 40 64" aria-hidden="true" focusable="false" style="--serial-dilution-level: ${level}">
          <path class="serial-dilution-tube-cap" d="M10 6.2H8.4a1.4 1.4 0 0 0-1.4 1.4v2.6a1.4 1.4 0 0 0 1.4 1.4H10"></path>
          <path class="serial-dilution-tube-glass" d="M10 9h20v3.2h-1.8l-.7 21.3-5.6 21.6c-.7 2.6-3.1 2.6-3.8 0L12.5 33.5l-.7-21.3H10z"></path>
          <path class="serial-dilution-tube-liquid" d="M12.2 26.2q7.8 2.4 15.6 0l-.3 7.3-5.6 21.6c-.7 2.6-3.1 2.6-3.8 0L12.5 33.5z"></path>
          <path class="serial-dilution-tube-marks" d="M24.5 16.5h2.6M24.5 21h2.6"></path>
          <path class="serial-dilution-tube-cap" d="M10 9V6.4c0-.9.7-1.6 1.6-1.6h16.8c.9 0 1.6.7 1.6 1.6v.8h2.9c.6 0 1 .5.9 1.1v.1c-.1.4-.4.6-.8.6H10z"></path>
        </svg>`;

const arrowSvg = '<svg viewBox="0 0 64 10" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="M1 5h60M55 1l6 4-6 4"></path></svg>';

export function buildSerialDilutionIllustrationHtml({
  initialRows = [],
  followingRows = [],
  safeText = (value) => String(value ?? ''),
  labels
} = {}) {
  if (!Array.isArray(initialRows) || !initialRows.length) return '';
  const following = Array.isArray(followingRows) ? followingRows : [];
  const first = initialRows[0];
  const sharedInitial = initialRows.every((row) => row.stockVolume === first.stockVolume && row.bufferVolume === first.bufferVolume);
  const sharedTarget = initialRows.every((row) => row.targetConcentration === first.targetConcentration) ? first.targetConcentration : '';
  // Tube fill: the stock is full strength, each well a step lighter.
  const wellCount = following.length + 1;
  const level = (index) => (0.9 - (index / Math.max(wellCount, 1)) * 0.75).toFixed(3);
  const node = (title, note, fill, className = '') => `
      <li class="serial-dilution-node ${className}">
        ${microTubeSvg(fill)}
        <strong>${title}</strong>
        ${note ? `<small>${note}</small>` : ''}
      </li>`;
  const arrow = (text, className = '') => `
      <li class="serial-dilution-arrow ${className}">
        <span>${text}</span>
        ${arrowSvg}
      </li>`;

  const parts = [
    node(labels.stock, '', '1', 'is-stock'),
    arrow(sharedInitial ? labels.stockVolume(safeText(first.stockVolume)) : labels.perSample),
    node(sharedTarget ? safeText(sharedTarget) : labels.firstWell, sharedInitial ? labels.plusBuffer(safeText(first.bufferVolume)) : '', level(0))
  ];
  following.forEach((row, index) => {
    parts.push(arrow(safeText(row.fromPreviousWell)));
    parts.push(node(safeText(row.targetConcentration), labels.plusBuffer(safeText(row.bufferVolume)), level(index + 1)));
  });
  const discard = discardVolumeOf(following[following.length - 1]);
  if (discard) parts.push(arrow(labels.discard(safeText(discard)), 'is-discard'));

  const perSample = sharedInitial ? '' : `
    <ul class="serial-dilution-initial-list">
      ${initialRows.map((row) => `<li><strong>${safeText(row.sample)}</strong> ${labels.stockAndBuffer(safeText(row.stockVolume), safeText(row.bufferVolume))}</li>`).join('')}
    </ul>`;

  return `
    <div class="serial-dilution-illustration">
      <ol class="serial-dilution-chain">${parts.join('')}</ol>
      ${perSample}
    </div>`;
}
