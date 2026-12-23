import assert from 'node:assert/strict';
import test from 'node:test';
import { beginWorkspaceStartup } from '../../src/renderer/core/workspace-startup.js';
import { createStorageImportController } from '../../src/renderer/app/storage-import.js';
import { renderModuleManifests } from '../../src/renderer/core/manifest-runtime.js';

function fixture(api) {
  const state = { settings: { storagePath: '/one' }, projects: [] };
  let cacheWrites = 0;
  const controller = createStorageImportController({
    state, windowObject: { hikariApi: api },
    persist() { assert.fail('A startup read cannot write to the workspace'); },
    normalizeStateStoragePaths() {},
    persistState() { cacheWrites++; }
  });
  return { state, controller, writes: () => cacheWrites };
}

test('the workspace can finish reading before controllers exist without losing external saves', async () => {
  const events = {};
  let imports = 0;
  const api = {
    onProtocolRecordSaved(handler) { events.protocol = handler; },
    onPaperFileSaved(handler) { events.paper = handler; },
    async importStorageRoot(path) {
      imports++;
      assert.equal(path, '/one');
      events.protocol('during');
      events.paper();
      return { ok: true, statePatch: { projects: [{ id: 'project' }] } };
    }
  };
  const startup = beginWorkspaceStartup(api, '/one');
  await startup.read;
  events.protocol('after');
  events.paper();
  const { state, controller, writes } = fixture(api);
  assert.deepEqual(state.projects, []);
  assert.equal((await controller.hydrateStateFromStorageRoot(startup.read)).ok, true);
  assert.equal(state.projects[0].id, 'project');
  assert.equal(imports, 1);
  assert.equal(writes(), 1);
  const received = [];
  const queued = startup.connect({
    protocol: payload => received.push(payload),
    paper: () => received.push('rescan')
  });
  assert.deepEqual(queued, ['during', 'after']);
  assert.deepEqual(received, ['rescan']);
  events.protocol('live');
  events.paper();
  assert.deepEqual(received, ['rescan', 'live', 'rescan']);
});

test('a superseded startup read cannot restore the old folder or update the cache', async () => {
  const gate = Promise.withResolvers();
  const api = { importStorageRoot: () => gate.promise };
  const { state, controller, writes } = fixture(api);
  const startup = beginWorkspaceStartup(api, '/one');
  const pending = controller.hydrateStateFromStorageRoot(startup.read);
  state.settings.storagePath = '/two';
  gate.resolve({ ok: true, statePatch: { projects: [{ id: 'old' }] } });
  assert.ok((await pending).skipped);
  assert.equal(state.settings.storagePath, '/two');
  assert.deepEqual(state.projects, []);
  assert.equal(writes(), 0);
});

test('early directory and import rejections follow the normal quiet reopen error path', async () => {
  for (const operation of ['ensureStorageDirectory', 'importStorageRoot']) {
    const reported = [];
    const api = {
      importStorageRoot: () => assert.fail('failed directory setup must stop the import'),
      [operation]: async () => { throw new Error(operation); },
      reportError: entry => reported.push(entry.message)
    };
    const startup = beginWorkspaceStartup(api, '/one');
    await startup.read;
    const { state, controller } = fixture(api);
    const result = await controller.hydrateStateFromStorageRoot(startup.read);
    assert.equal(result.ok, false);
    assert.equal(state.settings.storageImport.error, operation);
    assert.deepEqual(reported, [operation]);
  }
});

test('startup draws each view once on activation and keeps full workspace refreshes', () => {
  const calls = [];
  const manifests = [
    { bootOrder: 10, viewKey: 'HOME', render: () => calls.push('home') },
    { bootOrder: 20, viewKey: 'LIST', deferInitialRender: true, render: () => calls.push('list') },
    { bootOrder: 30, viewKey: 'SETTINGS', renderAll: () => calls.push('settings') }
  ];
  const context = { views: { HOME: 'home', LIST: 'list', SETTINGS: 'settings' } };
  renderModuleManifests(manifests, context, { startupViewId: 'home' });
  assert.deepEqual(calls.splice(0), ['settings']);
  renderModuleManifests(manifests, context, { startupViewId: 'settings' });
  assert.deepEqual(calls.splice(0), ['home', 'settings']);
  renderModuleManifests(manifests, context);
  assert.deepEqual(calls, ['home', 'list', 'settings']);
});
