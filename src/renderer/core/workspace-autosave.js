import { shellNotice, shellUi } from '../lib/i18n/shell.js';
import { isServerProjectTemporary, maySaveServerProject } from '../lib/server-project-context.js';
import { flushMarkdownRecordState, hasPendingMarkdownSaves, syncMarkdownRecordState } from '../services/markdown-record-storage.js';

// The initial render can itself request saves. Coalesce them until the cover
// is gone, then take one snapshot of the live workspace in the normal queue.
export function createWorkspaceAutosave({ state, windowObject, documentObject, isReady, onSaved }) {
  const api = windowObject.hikariApi;
  const root = () => String(state.settings?.storagePath || '').trim();
  let queued = null;
  let startup = null;
  let saveError = '';

  async function write() {
    const storagePath = root();
    let result;
    try {
      result = await syncMarkdownRecordState(api, state);
    } catch (error) {
      result = { ok: false, error: String(error?.message || error) };
    }
    if (root() !== storagePath) return result;
    if (result?.ok) {
      saveError = '';
      onSaved();
    } else {
      const message = String(result?.error || 'Unknown error').replace(/^Error:\s*/, '');
      console.warn('Auto-save to the storage folder failed:', message);
      if (saveError !== message) {
        saveError = message;
        shellNotice(shellUi('unsaved.storageError', { error: message }), { type: 'error', durationMs: 15000 });
      }
    }
    return result;
  }

  function deferStartupSave() {
    const storagePath = root();
    if (!api?.autoSaveDataFile || !storagePath || startup) return;
    const { promise, resolve } = Promise.withResolvers();
    function start() {
      if (queued?.start !== start) return promise;
      queued = null;
      if (root() !== storagePath || isServerProjectTemporary(state) || !maySaveServerProject(state)) {
        resolve({ ok: false, skipped: true });
      } else {
        resolve(write());
      }
      return promise;
    }
    queued = { storagePath, promise, start };
    startup = promise;
    const clear = () => { startup = null; };
    promise.then(clear, clear);

    function afterCover() {
      // Allow a paint even when reduced motion removes the cover synchronously.
      windowObject.requestAnimationFrame(() => {
        if (windowObject.requestIdleCallback) windowObject.requestIdleCallback(start, { timeout: 500 });
        else windowObject.setTimeout(start, 0);
      });
    }
    // The cover's safety timeout may have expired before hydration finished.
    windowObject.addEventListener('hikari:app-ready', () => {
      if (documentObject.getElementById('app-loading-cover')) {
        windowObject.addEventListener('hikari:loading-cover-removed', afterCover, { once: true });
      } else afterCover();
    }, { once: true });
  }

  return {
    deferStartupSave,
    save: () => queued?.storagePath === root() ? queued.promise : write(),
    hasPendingSaves: () => Boolean(queued) || hasPendingMarkdownSaves(),
    // Quit, reload and publish cannot wait for a paint in a hidden window.
    // Once the first snapshot is in flight, flush queues a fresh one behind it.
    // Before the folder has loaded, state is only last session's cache. Saving
    // it would delete every record added to the folder since.
    flush: async () => isReady() && !isServerProjectTemporary(state) && maySaveServerProject(state)
      ? flushMarkdownRecordState(api, state, queued?.storagePath === root() ? queued.start() : undefined)
      : undefined,
    finishStartupSave: () => queued ? queued.start() : startup
  };
}
