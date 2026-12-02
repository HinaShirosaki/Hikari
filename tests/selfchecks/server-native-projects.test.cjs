'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const { createClientStore } = require('../../src/server-terminal/clients');
const { createSyncServer } = require('../../src/server-terminal/server');
const { createRemote } = require('../../src/main/server-sync/remote');
const { createServerSyncService } = require('../../src/main/server-sync/service');
const { hash } = require('../../src/server-terminal/files');
const { syncBundleFromSnapshot, importStorageRoot } = require('../../src/main/storage');
const esm = file => import(pathToFileURL(path.resolve(__dirname, '../../src/renderer', file)));
async function fixture(t) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-native-project-'))), root = path.join(temp, 'server'), local = path.join(temp, 'local');
  await fs.mkdir(local); const store = createClientStore(root); await store.init();
  const actor = await store.add('viewer', 'Viewing member'), owner = await store.add('owner', 'Project owner'); await store.permission(actor.id, 'projects:read-all', true);
  const server = createSyncServer({ root }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  let service;
  t.after(async () => { service?.stop(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(temp, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${server.address().port}/`, remote = createRemote({ url, clientId: owner.id, token: owner.token });
  const bytes = Buffer.from('Other project attachment'); await remote.uploadProjectFile(hash(bytes), bytes);
  const project = { protocol: 1, workspaceId: hash('different-workspace'), project: { id: 'same-project', name: 'Other member project' },
    collections: { protocols: [{ id: 'same-method', name: 'Other method', steps: [] }],
      notebookEntries: [{ id: 'same-page', notebookType: 'biology', projectId: 'same-project', projectName: 'Other member project', protocolId: 'same-method', protocolName: 'Other method', result: 'Other member result' }],
      workflows: [], papers: [], assays: [], gelAnalyses: [], samples: [], workflowTemplates: [], primerLibrary: [], paperExperimentLinks: [] },
    files: [{ path: 'Project/Other_member_project/result.txt', hash: hash(bytes), size: bytes.length }], unavailable: [] };
  const key = (await remote.publishProject(project)).project.key;
  const state = { settings: { storagePath: local }, projects: [{ id: 'same-project', name: 'My project' }],
    protocols: [{ id: 'same-method', name: 'My method', steps: [] }], notebookEntries: [{ id: 'same-page', notebookType: 'biology', projectId: 'same-project', projectName: 'My project', protocolId: 'same-method', protocolName: 'My method', result: 'Keep my result' }],
    workflows: [], workflowTemplates: [], papers: [], assays: [], gelAnalyses: [], samples: [], primerLibrary: [], paperExperimentLinks: [], labInventory: { chemicals: [], blocks: [], locationCodeMap: {}, locationCodeNextByLocation: {} } };
  const context = await esm('lib/server-project-context.js'); const profilePaths = []; let editing = false, listener, nextId = 0;
  let source = null;
  const { registerNotebookSource } = await esm('lib/notebook-source.js');
  registerNotebookSource(state, { getContext: () => source?.context || null, open: value => { source = value; return { applied: true }; }, close: () => { source = null; } });
  const pending = new Map();
  const persist = async () => {
    if (!context.maySaveServerProject(state)) return { ok: false, error: 'This server project is read only.' };
    if (!context.isServerProjectTemporary(state)) profilePaths.push(state.settings.storagePath);
    return { ok: true, ...await syncBundleFromSnapshot({ snapshot: structuredClone(state) }) };
  };
  await persist();
  const api = { onServerProjectSync: callback => { listener = callback; }, respondToServerProjectSync: async reply => {
    const waiting = pending.get(reply.id); pending.delete(reply.id); if (reply.error) waiting.reject(new Error(reply.error)); else waiting.resolve(reply.result);
  } };
  const { installProjectServerSync } = await esm('app/project-server-sync.js');
  installProjectServerSync({ state, api, isReady: () => true, persist, flushPendingSaves: persist, isEditing: () => editing,
    windowObject: null, documentObject: null, openWorkspace: async (root, initialize) => {
      for (const key of ['projects', 'protocols', 'notebookEntries', 'workflows', 'workflowTemplates', 'papers', 'assays', 'gelAnalyses', 'samples', 'primerLibrary', 'paperExperimentLinks']) state[key] = [];
      state.settings.storagePath = root;
      if (initialize) await initialize();
      else { const result = await importStorageRoot({ storagePath: root }); Object.assign(state, result.statePatch); state.settings.storagePath = root; }
    } });
  const bridge = { request: (stage, input = {}) => new Promise((resolve, reject) => { const id = String(++nextId); pending.set(id, { resolve, reject }); void listener({ id, stage, ...input }); }) };
  service = createServerSyncService({ directory: path.join(temp, 'profile'), pickFolder: async () => local, projectBridge: bridge,
    safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value), decryptString: value => value.toString() }, platform: 'test', setTimer: () => null });
  api.serverSync = async value => { try { return { ok: true, result: await service.call(value.pluginId, value.action, value.params) }; } catch (error) { return { ok: false, error: error.message }; } };
  await service.call('server-sync', 'chooseFolder'); await service.call('server-sync', 'configure', { url, clientId: actor.id, token: actor.token, localFolder: local, intervalSeconds: 30 });
  async function settle() { for (let i = 0; i < 500; i++) { if (!(await service.call('server-sync', 'status')).running) return; await new Promise(resolve => setTimeout(resolve, 5)); } throw new Error('Test sync did not settle.'); }
  await settle();
  return { temp, local, store, service, remote, key, project, state, persist, context, bridge, settle, profilePaths, source: () => source, setEditing: value => { editing = value; } };
}
test('native project catalogs carry authenticated owner identity and keep different owners with identical record ids separate', async t => {
  const f = await fixture(t), catalog = await f.service.call('server-sync', 'projectCatalog');
  assert.equal(catalog.currentClientId, 'viewer'); assert.equal(catalog.localWorkspaceId, hash(f.local));
  const other = catalog.projects.find(project => project.key === f.key);
  assert.deepEqual(other.owner, { id: 'owner', name: 'Project owner', avatar: '' });
  assert.equal(JSON.stringify(catalog).includes('tokenHash'), false);
  const before = f.profilePaths.length;
  const opened = await f.service.call('server-sync', 'projectOpen', { key: f.key });
  assert.equal(opened.context.readOnly, true); assert.equal(opened.mode, 'stream'); assert.equal(f.context.isServerProjectReadOnly(f.state), false);
  assert.equal(f.state.notebookEntries[0].result, 'Keep my result'); assert.equal(f.state.settings.storagePath, f.local);
  assert.ok(f.profilePaths.slice(before).every(root => root === f.local), 'Only flushing the original workspace persists profile state; preview initialization stays temporary');
  assert.equal((await importStorageRoot({ storagePath: f.local })).statePatch.notebookEntries[0].result, 'Keep my result');
  assert.equal((await f.source().provider.readPage('same-page')).entry.result, 'Other member result');
  assert.equal((await f.service.call('server-sync', 'streamCache')).files, 0, 'Opening a project and page downloads no attachment');
  assert.equal(await fs.stat(path.join(f.temp, 'profile/views')).then(() => true, () => false), false);
  assert.equal((await f.persist()).ok, true, 'Own workspace remains writable during remote viewing');
});
test('read-only native views cannot republish another owner’s project or synchronize a partial chemical inventory', async t => {
  const f = await fixture(t); await f.service.call('server-sync', 'projectOpen', { key: f.key });
  const captured = await f.bridge.request('capture'); assert.equal(captured.readOnly, false); assert.equal(captured.projects[0].project.name, 'My project');
  await f.service.call('server-sync', 'sync'); await f.settle();
  assert.equal((await f.remote.projects()).projects.length, 1, 'Owner sees its single project, without a preview clone');
  assert.equal(f.state.notebookEntries[0].result, 'Keep my result');
  const { installChemicalServerSync } = await esm('app/chemical-server-sync.js'); let listener, reply;
  installChemicalServerSync({ state: f.state, api: { onServerChemicalSync: callback => { listener = callback; }, respondToServerChemicalSync: value => { reply = value; } }, isReady: () => true, persist: f.persist });
  await listener({ id: 'chemical', stage: 'capture' }); assert.equal(reply.result.ready, true);
  assert.equal(reply.result.storagePath, f.local, 'Global Chemicals retains its original workspace identity while previewing a project');
});
test('returning from native server projects restores the original workspace, including after disconnect', async t => {
  const f = await fixture(t); await f.service.call('server-sync', 'projectOpen', { key: f.key });
  await f.service.call('server-sync', 'disconnect'); await f.service.call('server-sync', 'projectHome');
  assert.equal(f.state.settings.storagePath, f.local); assert.equal(f.state.notebookEntries[0].result, 'Keep my result');
  assert.equal(f.context.getServerProjectContext(f.state), null); assert.equal((await f.persist()).ok, true);
  assert.equal(f.source(), null);
});
test('opening an updated publication refreshes the native cache and revoked readers cannot reopen it', async t => {
  const f = await fixture(t), first = await f.service.call('server-sync', 'projectOpen', { key: f.key });
  const current = await f.remote.project(f.key); current.collections.notebookEntries[0].result = 'Updated owner result'; await f.remote.publishProject(current);
  const next = await f.service.call('server-sync', 'projectOpen', { key: f.key });
  assert.notEqual(first.context.revision, next.context.revision); assert.equal((await f.source().provider.readPage('same-page')).entry.result, 'Updated owner result');
  assert.equal(f.state.notebookEntries[0].result, 'Keep my result');
  await f.store.permission('viewer', 'projects:read-all', false);
  await assert.rejects(f.service.call('server-sync', 'projectOpen', { key: f.key }), /authorized/);
  assert.equal((await f.service.call('server-sync', 'projectCatalog')).projects.some(project => project.key === f.key), false);
  await f.service.call('server-sync', 'projectHome'); assert.equal(f.state.notebookEntries[0].result, 'Keep my result');
});
test('invited editors use the existing shared checkout while unsaved native drafts block project switches', async t => {
  const f = await fixture(t), access = await f.remote.projectSharing(f.key);
  await f.remote.shareProject({ key: f.key, revision: access.revision, members: ['viewer'] });
  f.setEditing(true); await assert.rejects(f.service.call('server-sync', 'projectOpen', { key: f.key }), /drafts/); f.setEditing(false);
  const opened = await f.service.call('server-sync', 'projectOpen', { key: f.key });
  assert.equal(opened.context.readOnly, false); assert.equal(f.context.isServerProjectReadOnly(f.state), false);
  assert.deepEqual(opened.context.participants.map(member => member.id), ['viewer', 'owner']);
  f.context.setServerProjectContext(f.state, null, null);
  await f.service.call('server-sync', 'projectCatalog');
  assert.equal(f.context.getServerProjectContext(f.state).owner.id, 'owner', 'The native member context recovers from a persistent shared workspace binding');
  assert.equal(f.context.getServerProjectContext(f.state).homePath, f.local);
  f.state.notebookEntries[0].result = 'Editor native result'; await f.persist(); await f.service.call('server-sync', 'sync'); await f.settle();
  assert.equal((await f.remote.project(f.key)).collections.notebookEntries[0].result, 'Editor native result');
});

test('Notebook lists are paginated summaries; page bodies and assets are requested separately', async t => {
  const f = await fixture(t), project = await f.remote.project(f.key);
  project.collections.notebookEntries = Array.from({ length: 205 }, (_, i) => ({ ...project.collections.notebookEntries[0], id: `page-${i}`, experimentName: `Page ${i}`, result: `Body ${i} secret` }));
  await f.remote.publishProject(project);
  await f.service.call('server-sync', 'projectOpen', { key: f.key });
  const source = f.source();
  assert.equal(source.index.items.length, 100); assert.equal(source.index.nextCursor, '100'); assert.equal(source.index.total, 205);
  assert.ok(!JSON.stringify(source.index).includes('secret')); assert.ok(!Object.hasOwn(source.index, 'files'));
  const next = await source.provider.listPages({ cursor: source.index.nextCursor }); assert.equal(next.items.length, 100);
  const search = await source.provider.listPages({ query: 'Body 201 secret' }); assert.equal(search.items[0].id, 'page-201'); assert.equal(search.total, 1);
  assert.equal((await source.provider.readPage('page-201')).entry.result, 'Body 201 secret');
  await assert.rejects(source.provider.readPage('missing'), /not authorized|unavailable|permissions|operation failed/i);
  assert.equal((await source.provider.listAssets({})).items.length, 1);
  assert.equal((await f.service.call('server-sync', 'streamCache')).files, 0);
  assert.equal(f.state.notebookEntries[0].result, 'Keep my result');
});

test('streamed attachments use the bounded cache and cache hits recheck server access', async t => {
  const f = await fixture(t); await f.service.call('server-sync', 'projectOpen', { key: f.key });
  const source = f.source(), relative = 'Project/Other_member_project/result.txt';
  const first = await source.provider.readAsset(relative); assert.equal(first.cached, false);
  assert.equal(Buffer.from(first.dataBase64, 'base64').toString(), 'Other project attachment');
  assert.equal((await source.provider.readAsset(relative)).cached, true);
  assert.equal((await f.service.call('server-sync', 'streamCache')).files, 1);
  await assert.rejects(source.provider.readAsset('../outside'), /path|operation failed/i);
  await f.store.permission('viewer', 'projects:read-all', false);
  await assert.rejects(source.provider.readAsset(relative), /authorized/);
  assert.equal(f.source(), null); assert.equal((await f.service.call('server-sync', 'streamCache')).files, 0);
  assert.equal(f.state.notebookEntries[0].result, 'Keep my result');
});

test('cloud revision changes reject stale page and asset requests without disturbing local edits', async t => {
  const f = await fixture(t); await f.service.call('server-sync', 'projectOpen', { key: f.key });
  const source = f.source(), project = await f.remote.project(f.key);
  project.collections.notebookEntries[0].result = 'New revision'; await f.remote.publishProject(project);
  f.state.notebookEntries[0].result = 'My unsynced local edit';
  await assert.rejects(source.provider.readPage('same-page'), /changed/);
  await assert.rejects(source.provider.readAsset('Project/Other_member_project/result.txt'), /changed/);
  assert.equal(f.state.notebookEntries[0].result, 'My unsynced local edit');
});

test('old streamed sessions cannot read or close a newly opened view; local navigation closes its own session', async t => {
  const f = await fixture(t); await f.service.call('server-sync', 'projectOpen', { key: f.key }); const first = f.source();
  await f.service.call('server-sync', 'projectOpen', { key: f.key }); const second = f.source();
  assert.notEqual(first.context.sessionId, second.context.sessionId);
  await assert.rejects(first.provider.readPage('same-page'), /session expired/);
  assert.equal((await first.provider.close()).closed, false); assert.equal(f.source(), second);
  assert.equal((await second.provider.close()).closed, true); assert.equal(f.source(), null);
  assert.equal(f.state.settings.storagePath, f.local); assert.equal(f.state.notebookEntries[0].result, 'Keep my result');
});
