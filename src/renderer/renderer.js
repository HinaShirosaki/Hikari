import { setShellAttribute } from './lib/i18n/shell.js';
import { loadState } from './modules/app-state/index.js';
import { beginWorkspaceStartup } from './core/workspace-startup.js';
import { installIconButtonCaptions } from './app/icon-button-captions.js';
import { installDialogLayout } from './app/dialog-layout.js';
import { installSearchFieldLens } from './lib/search-field-lens.js';
import { installRendererErrorReporting } from './app/error-reporting.js';

installRendererErrorReporting();

// This module runs before the deferred vendor scripts. Load the feature graph
// and workspace concurrently, but let the vendors finish before creating any
// controllers that capture their globals (Tabulator, Plotly, etc.).
async function boot() {
  const state = loadState();
  const startup = beginWorkspaceStartup(window.hikariApi, state.settings.storagePath);
  const [{ startHikariCore }] = await Promise.all([
    import('./core/start-hikari-core.js'),
    new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }))
  ]);
  installIconButtonCaptions();
  installSearchFieldLens({ bindLabel: lens => setShellAttribute(lens, 'aria-label', 'search.title') });
  startHikariCore({ state, startup });
  installDialogLayout();
}

void boot();
