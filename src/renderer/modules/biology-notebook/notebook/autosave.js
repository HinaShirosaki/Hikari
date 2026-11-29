import { setTranslatedText } from '../../../lib/i18n/dom.js';

const AUTOSAVE_DELAY_MS = 1200;

// Saves the open page on its own once the user pauses. Every interaction in the
// notebook restarts a short timer; when it fires and the page differs from its
// saved snapshot, a quiet save runs (no redraw, so typing is never interrupted).
// The status line beside the date says what happened.
function createNotebookAutosave({
  isDirty,
  canSave = () => true,
  save,
  statusEl = null,
  getViewerRevision = () => 0,
  setTimer = (run, ms) => setTimeout(run, ms),
  clearTimer = (id) => clearTimeout(id)
} = {}) {
  let timer = null;
  let pending = null;

  function setStatus(state, revision) {
    if (!statusEl || revision !== getViewerRevision()) return;
    statusEl.hidden = !state;
    if (!state) return;
    statusEl.dataset.state = state;
    setTranslatedText(statusEl, `common.status.${state}`);
  }

  function schedule() {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      void flush();
    }, AUTOSAVE_DELAY_MS);
  }

  // Saves now if there is anything to save; resolves once the write is done.
  // The page is read synchronously inside save(), so callers may change the
  // page right after calling this.
  function flush() {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    if (!canSave() || !isDirty()) return pending || Promise.resolve(null);
    const revision = getViewerRevision();
    setStatus('saving', revision);
    const run = Promise.resolve(save()).then((entry) => {
      if (!entry) setStatus('unsaved', revision);
      else if (isDirty()) schedule();
      else setStatus('saved', revision);
      return entry;
    }, (error) => {
      setStatus('unsaved', revision);
      throw error;
    });
    const tracked = run.catch(() => null).finally(() => {
      if (pending === tracked) pending = null;
    });
    pending = tracked;
    return run;
  }

  // Runs `next` after the open page is saved: for anything that redraws the
  // page from the stored record (opening another page, marking it executed).
  function afterPendingSave(next) {
    if (!canSave() || !isDirty()) return next();
    return flush().then(() => next(), () => next());
  }

  return { schedule, flush, afterPendingSave };
}

export { createNotebookAutosave, AUTOSAVE_DELAY_MS };
