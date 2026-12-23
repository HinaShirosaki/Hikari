import { createPresentation } from "../lib/i18n/presentation.js";
import "../lib/i18n/shell.js";
const i18nUi = createPresentation("shell");
const APP_READY_EVENT = 'hikari:app-ready';
const MAX_LOADING_COVER_MS = 8000;

// Self-contained on purpose: this file is its own <script type="module">, so it
// still runs when the renderer.js graph is the thing that broke. Importing the
// app's toast helper would couple the failure reporter to the graph that failed
// -- and that helper fades out, which is wrong for a state that does not heal.
function showBootFailure() {
  if (document.querySelector('[data-hikari-boot-failure]')) {
    return;
  }
  const banner = document.createElement('div');
  banner.setAttribute('data-hikari-boot-failure', 'true');
  banner.setAttribute('role', 'alert');
  Object.assign(banner.style, {
    position: 'fixed',
    top: '22px',
    right: '22px',
    zIndex: '1300',
    display: 'flex',
    alignItems: 'flex-start',
    gap: '12px',
    maxWidth: 'min(420px, calc(100vw - 32px))',
    padding: '12px 16px',
    borderRadius: '12px',
    boxShadow: '0 16px 32px rgba(27, 20, 14, 0.18)',
    background: 'rgba(167, 75, 58, 0.96)',
    color: '#ffffff',
    fontSize: '0.94rem',
    lineHeight: '1.35'
  });

  const text = document.createElement('span');
  i18nUi.setText(text, i18nUi.message("Hikari did not finish loading. Parts of the app may be missing or unresponsive — reload to try again."));
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  i18nUi.setText(dismiss, i18nUi.message("Dismiss"));
  Object.assign(dismiss.style, {
    flex: '0 0 auto',
    padding: '4px 10px',
    borderRadius: '8px',
    border: '1px solid rgba(255, 255, 255, 0.5)',
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    cursor: 'pointer'
  });
  dismiss.addEventListener('click', () => banner.remove());

  banner.append(text, dismiss);
  document.body.appendChild(banner);
}

function clearBootFailure() {
  document.querySelector('[data-hikari-boot-failure]')?.remove();
}

function initLoadingCover() {
  const root = document.documentElement;
  const body = document.body;
  const cover = document.getElementById('app-loading-cover');

  root.classList.add('app-booting');
  body.classList.add('app-booting');

  function finishLoadingCover() {
    root.classList.remove('app-booting');
    root.classList.add('app-ready');
    body.classList.remove('app-booting');
    if (!cover) return;

    // The icon finishes and the cover fades on one CSS timeline. Ignore the
    // icon's own transitionend bubbling up before the workspace is visible.
    cover.classList.add('is-hidden');
    function removeCover() {
      cover.remove();
      globalThis.dispatchEvent(new Event('hikari:loading-cover-removed'));
    }
    if (globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      removeCover();
      return;
    }
    const fallback = globalThis.setTimeout(removeCover, 500);
    cover.addEventListener('transitionend', (event) => {
      if (event.target !== cover || event.propertyName !== 'opacity') return;
      globalThis.clearTimeout(fallback);
      removeCover();
    });
  }

  // A broken renderer must still reveal the error. A late, successful boot
  // clears the warning without replaying the handoff.
  const timeout = globalThis.setTimeout(() => {
    showBootFailure();
    finishLoadingCover();
  }, MAX_LOADING_COVER_MS);

  globalThis.addEventListener(APP_READY_EVENT, (event) => {
    globalThis.clearTimeout(timeout);
    // initApp caught something and finished partially: the app is usable but
    // incomplete, so lift the cover and say so rather than pretending.
    if (event?.detail?.error) {
      showBootFailure();
    } else {
      // A slow-but-healthy boot may land after the cap already warned. Take it back.
      clearBootFailure();
    }
    if (root.classList.contains('app-booting')) finishLoadingCover();
  }, { once: true });
}

// Only the native macOS window overlays its controls on the app header.
// Browser previews and other desktop platforms keep their normal chrome.
document.documentElement.dataset.windowChrome = globalThis.hikariApi?.platform === 'darwin' ? 'mac' : 'native';
initLoadingCover();
