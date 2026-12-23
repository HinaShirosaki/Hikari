// Keep this a blocking classic script, before the loading cover's markup.
// A deferred module can let the default cover paint before the saved theme
// is restored. Accepted modes match modules/app-state/appearance.js.
(() => {
  'use strict';

  let appearance = {};
  try {
    const saved = JSON.parse(localStorage.getItem('hikari_state_v1') || 'null');
    appearance = saved?.settings?.appearance || {};
  } catch {}

  const requestedMode = String(appearance.mode || '').trim().toLowerCase();
  const mode = requestedMode === 'night' ? 'night' : 'day';
  const fontSize = Number(appearance.fontSize) || 16;
  const root = document.documentElement;
  const body = document.body;

  root.style.setProperty('--app-font-size', `${fontSize}px`);
  root.style.setProperty('font-size', `${fontSize}px`);
  body.classList.toggle('theme-night', mode === 'night');
  body.classList.add('ui-neutral-compact');
  body.dataset.appearanceMode = mode;
})();
