import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceAutosave } from '../../src/renderer/core/workspace-autosave.js';
import { createStorageImportController } from '../../src/renderer/app/storage-import.js';
import { setServerProjectContext } from '../../src/renderer/lib/server-project-context.js';

function fixture({ covered = true, isReady = () => true } = {}) {
  const state = { settings: { storagePath: '/first' }, notebookEntries: [{ id: 'a', result: 'initial' }] };
  const first = Promise.withResolvers();
  const started = Promise.withResolvers();
  const writes = [];
  const callbacks = {};
  const windowObject = {
    hikariApi: {
      autoSaveDataFile(snapshot) {
        writes.push(snapshot);
        started.resolve();
        return writes.length === 1 ? first.promise : { ok: true };
      }
    },
    addEventListener(name, handler) { callbacks[name] = handler; },
    requestAnimationFrame(handler) { callbacks.frame = handler; },
    requestIdleCallback(handler) { callbacks.idle = handler; }
  };
  const autosave = createWorkspaceAutosave({
    state, windowObject, documentObject: { getElementById: () => covered }, isReady, onSaved() {}
  });
  autosave.deferStartupSave();
  function reveal() {
    callbacks['hikari:app-ready']();
    if (covered) {
      assert.equal(callbacks.frame, undefined);
      callbacks['hikari:loading-cover-removed']();
    }
    assert.equal(callbacks.idle, undefined);
    callbacks.frame();
  }
  return { state, autosave, writes, first, started, callbacks, reveal };
}

test('startup and first-render saves share the latest state, then serialize later edits', async () => {
  const { state, autosave, writes, first, started, callbacks, reveal } = fixture();
  const rendering = autosave.save();
  assert.ok(autosave.hasPendingSaves());
  reveal();
  state.notebookEntries[0].result = 'before idle';
  assert.equal(autosave.save(), rendering);
  assert.equal(writes.length, 0);
  callbacks.idle();
  await started.promise;
  assert.equal(writes[0].notebookEntries[0].result, 'before idle');
  state.notebookEntries[0].result = 'during write';
  const edit = autosave.save();
  first.resolve({ ok: true, markdownRecords: { notebookEntries: [{ id: 'a', result: 'old response' }] } });
  await Promise.all([rendering, edit]);
  assert.deepEqual(writes.map(s => s.notebookEntries[0].result), ['before idle', 'during write']);
  assert.equal(state.notebookEntries[0].result, 'during write');
  assert.equal(autosave.hasPendingSaves(), false);
});

test('an immediate close or reload saves before paint and the idle callback cannot save twice', async () => {
  const { autosave, writes, first, started, callbacks, reveal } = fixture({ covered: false });
  const flush = autosave.flush();
  await started.promise;
  assert.ok(autosave.hasPendingSaves());
  first.resolve({ ok: true });
  await flush;
  reveal();
  await callbacks.idle();
  assert.equal(writes.length, 1);
  assert.equal(autosave.hasPendingSaves(), false);
});

test('a flush checks startup write failures and skipped records, then retries', async () => {
  for (const response of [
    { ok: false, error: 'write failed' },
    { ok: true, sidecarPaths: { skippedRecords: [{ kind: 'notebook', id: 'a', message: 'conflict' }] } }
  ]) {
    const { autosave, first, writes } = fixture();
    first.resolve(response);
    await assert.rejects(autosave.flush(), /write failed|conflict/);
    await autosave.flush();
    assert.equal(writes.length, 2);
  }
});

test('a queued startup write cannot target a new folder or a read-only project', async () => {
  for (const changeFolder of [true, false]) {
    const { state, writes, callbacks, reveal } = fixture();
    reveal();
    if (changeFolder) state.settings.storagePath = '/second';
    else setServerProjectContext(state, { storagePath: '/first', readOnly: true });
    await callbacks.idle();
    assert.equal(writes.length, 0);
  }
});

test('a late startup response cannot update an identical record in a different folder', async () => {
  const { state, autosave, first, started, callbacks, reveal } = fixture();
  reveal();
  callbacks.idle();
  await started.promise;
  const finishing = autosave.finishStartupSave();
  state.settings.storagePath = '/second';
  first.resolve({ ok: true, markdownRecords: { notebookEntries: [{ id: 'a', result: 'from first' }] } });
  await finishing;
  assert.deepEqual(state.notebookEntries, [{ id: 'a', result: 'initial' }]);
});

test('a read-only project cannot flush a workspace snapshot on quit or reload', async () => {
  const { state, autosave, writes, reveal, callbacks } = fixture();
  setServerProjectContext(state, { storagePath: '/first', readOnly: true });
  await autosave.flush();
  reveal();
  await callbacks.idle();
  await autosave.flush();
  assert.equal(writes.length, 0);
});

// A bundle save deletes records missing from its snapshot, so neither last
// session's cache nor a half-opened folder may ever be saved.
test('quitting before the folder has loaded, or after it failed to, saves nothing', async () => {
  let ready = false;
  const { autosave, writes, first } = fixture({ isReady: () => ready });
  await autosave.flush();
  assert.equal(writes.length, 0);
  ready = true;
  first.resolve({ ok: true });
  await autosave.flush();
  assert.equal(writes.length, 1);
});

test('a failed folder switch keeps the open workspace, so quitting saves it to its own folder', async () => {
  for (const failure of [{ ok: false, error: 'read failed' }, new Error('read failed')]) {
    const { state, autosave, writes, first } = fixture();
    first.resolve({ ok: true });
    const controller = createStorageImportController({
      state, persist() {}, persistState() {}, normalizeStateStoragePaths() {},
      windowObject: { hikariApi: { importStorageRoot: async () => {
        if (failure instanceof Error) throw failure;
        return failure;
      } } }
    });
    const result = await controller.runStorageRootImport('/second', { resetWorkspace: true, persistMergedState: true });
    assert.equal(result.ok, false);
    assert.equal(result.refreshed, false);
    await autosave.flush();
    assert.equal(writes[0].settings.storagePath, '/first');
    assert.equal(writes[0].notebookEntries.length, 1);
  }
});
