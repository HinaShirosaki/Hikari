import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createStorageImportController } from '../../src/renderer/app/storage-import.js';
import { syncMarkdownRecordState } from '../../src/renderer/services/markdown-record-storage.js';

const require = createRequire(import.meta.url);
const storage = require('../../src/main/storage/index.js');
const { createMainDataHelpers } = require('../../src/main/data/data-helpers.js');
const { registerDataIpc } = require('../../src/main/ipc/register-data-ipc.js');
const { createStorageApi } = require('../../src/main/preload/api/storage-api.js');
const { snapshotDocumentInputs } = require('../../src/main/storage/record-markdown/record-paths.js');
const { writeRecordDocument } = require('../../src/main/storage/record-markdown/document-storage.js');

const protocol = id => ({ id, name: id, steps: [{ id: 'step', text: 'Example' }] });

function setup(root, api) {
  const state = { settings: { storagePath: root }, protocols: [] };
  const controller = createStorageImportController({
    state, windowObject: { hikariApi: api },
    persist() { assert.fail('A read should not trigger a full workspace write'); },
    normalizeStateStoragePaths() {}, persistState() {}
  });
  return { controller, state, save: () => syncMarkdownRecordState(api, state) };
}

test('only delete observed protocols, including after Dock refresh and an intentional deletion in the same save', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-dock-protocols-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const handlers = new Map();
  registerDataIpc({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    fs, mainDataHelpers: createMainDataHelpers({ fs, path, ...storage }), ...storage
  });
  const api = createStorageApi({ invoke: (channel, payload) => handlers.get(channel)(null, payload) });
  const { state, controller, save } = setup(root, api);
  async function addOnDisk(id) {
    const [input] = await snapshotDocumentInputs(root, { protocols: [protocol(id)] });
    await writeRecordDocument({ ...input, storageRoot: root });
  }
  const onDisk = async () => (await storage.importStorageRoot({ storagePath: root })).statePatch.protocols.map(p => p.id).sort();
  await addOnDisk('original');
  assert.equal((await controller.hydrateStateFromStorageRoot()).ok, true);
  await addOnDisk('external');
  state.protocols = [];
  assert.equal((await save()).ok, true);
  assert.deepEqual(await onDisk(), ['external']);
  assert.equal(await controller.refreshNewProtocols(), true);
  assert.deepEqual(state.protocols.map(p => p.id), ['external']);
  assert.equal(await controller.refreshNewProtocols(), false);
  state.protocols = [];
  assert.equal(await controller.refreshNewProtocols(), false, 'do not resurrect a pending local deletion');
  assert.equal((await save()).ok, true);
  assert.deepEqual(await onDisk(), []);
});

test('a queued save cannot delete later additions, and failed deletions retry only in the same root', async () => {
  const gate = Promise.withResolvers();
  const deletes = [];
  const { state, controller, save } = setup('/one', {
    importStorageRoot: async () => ({ ok: true, statePatch: { protocols: [protocol('added')] } }),
    autoSaveDataFile: async (_data, _file, ids) => {
      deletes.push(ids);
      return deletes.length === 1 ? gate.promise : { ok: deletes.length !== 2 };
    }
  });
  const older = save();
  assert.equal(await controller.refreshNewProtocols(), true);
  state.protocols = [];
  const deletion = save();
  gate.resolve({ ok: true });
  await older;
  assert.equal((await deletion).ok, false);
  state.settings.storagePath = '/two';
  await save();
  state.settings.storagePath = '/one';
  await save();
  await save();
  assert.deepEqual(deletes, [[], ['added'], [], ['added'], []]);
});

test('refresh preserves current edits and rejects a late read from the previous folder', async () => {
  const gate = Promise.withResolvers();
  const { state, controller } = setup('/one', { importStorageRoot: () => gate.promise });
  const draft = protocol('existing');
  state.protocols.push(draft);
  const pending = controller.refreshNewProtocols();
  draft.name = 'Local draft';
  state.protocols.push(protocol('received-during-read'));
  gate.resolve({ ok: true, statePatch: { protocols: ['existing', 'received-during-read', 'new'].map(protocol) } });
  assert.equal(await pending, true);
  assert.equal(state.protocols[0], draft);
  assert.deepEqual(state.protocols.map(p => p.name), ['Local draft', 'received-during-read', 'new']);
  const late = controller.refreshNewProtocols();
  controller.refreshWorkspaceForStorageRoot('/two');
  assert.equal(await late, false);
  assert.deepEqual(state.protocols, []);
});
