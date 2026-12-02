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
const { hash } = require('../../src/server-terminal/files');
const { createRemote } = require('../../src/main/server-sync/remote');
const { createSharedProjectCheckout } = require('../../src/main/server-sync/shared-project-checkout');
const { createServerSyncService } = require('../../src/main/server-sync/service');
const { publishProjects } = require('../../src/main/server-sync/project-sync');
const { syncBundleFromSnapshot, importStorageRoot } = require('../../src/main/storage');
const model = () => import(pathToFileURL(path.resolve(__dirname, '../../src/shared/shared-project-merge.mjs')));
function stateFor(root) {
  return { settings: { storagePath: root }, projects: [], protocols: [], notebookEntries: [], assays: [], gelAnalyses: [], papers: [], samples: [],
    workflows: [], workflowTemplates: [], primerLibrary: [], paperExperimentLinks: [], labInventory: { chemicals: [], blocks: [], locationCodeMap: {}, locationCodeNextByLocation: {} } };
}
async function fixture(t) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-sharing-')));
  const root = path.join(temp, 'server'), store = createClientStore(root); await store.init();
  const owner = await store.add('owner', 'Owner'), editor = await store.add('editor', 'Editor'), other = await store.add('other', 'Other');
  const server = createSyncServer({ root });
  t.after(async () => { server.closeAllConnections(); if (server.listening) await new Promise(resolve => server.close(resolve)); await fs.rm(temp, { recursive: true, force: true }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  const remote = client => createRemote({ url, clientId: client.id, token: client.token });
  return { temp, store, owner, editor, other, url, first: remote(owner), second: remote(editor), third: remote(other) };
}
async function publication(f) {
  const bytes = Buffer.from('initial attachment');
  const value = { protocol: 1, workspaceId: hash('owner-workspace'), project: { id: 'shared-project', name: 'Shared lab', description: 'Original description' },
    collections: { notebookEntries: [{ id: 'page', projectId: 'shared-project', projectName: 'Shared lab', protocolId: 'protocol', protocolName: 'Experiment', result: 'Original result' }],
      protocols: [{ id: 'protocol', name: 'Method', steps: [{ id: 'step', text: 'Original step' }] }],
      papers: [], samples: [], assays: [], gelAnalyses: [], workflows: [], workflowTemplates: [], chemicals: [], primerLibrary: [], paperExperimentLinks: [] },
    files: [{ path: 'Project/Shared_lab/attachment.txt', hash: hash(bytes), size: bytes.length }], unavailable: [] };
  await f.first.uploadProjectFile(hash(bytes), bytes);
  const result = await f.first.publishProject(value);
  return { value, key: result.project.key };
}
async function invite(f, key, members) {
  const access = await f.first.projectSharing(key);
  return f.first.shareProject({ key, revision: access.revision, members });
}
async function clientWorkspace(f, credential) {
  const { installProjectServerSync } = await import(pathToFileURL(path.resolve(__dirname, '../../src/renderer/app/project-server-sync.js')));
  const root = path.join(f.temp, credential.id); await fs.mkdir(root);
  const state = stateFor(root), settings = { url: f.url, clientId: credential.id, localFolder: root };
  let listener, editing = false; const pending = new Map();
  const api = {
    onServerProjectSync: handler => { listener = handler; return () => {}; },
    respondToServerProjectSync: async reply => { const request = pending.get(reply.id); pending.delete(reply.id); if (reply.error) request.reject(new Error(reply.error)); else request.resolve(reply.result); }
  };
  const persist = async () => ({ ok: true, ...await syncBundleFromSnapshot({ snapshot: structuredClone(state) }) });
  installProjectServerSync({ state, api, isReady: () => true, persist, isEditing: () => editing,
    windowObject: { dispatchEvent() {} }, documentObject: null,
    openWorkspace: async (next, initialize) => {
      for (const key of Object.keys(stateFor(next))) if (key !== 'settings') state[key] = stateFor(next)[key];
      state.settings.storagePath = next;
      if (initialize) await initialize();
      else {
        const loaded = await importStorageRoot({ storagePath: next });
        for (const [key, value] of Object.entries(loaded.statePatch || {})) if (key !== 'settings') state[key] = value;
      }
    } });
  let nextId = 0;
  const bridge = { request: (stage, input) => new Promise((resolve, reject) => {
    const id = String(++nextId); pending.set(id, { resolve, reject }); void listener({ id, stage, ...input });
  }) };
  const checkout = createSharedProjectCheckout({ directory: path.join(f.temp, `${credential.id}-profile`), bridge });
  return { state, settings, bridge, checkout, remote: credential.id === 'owner' ? f.first : f.second, persist, setEditing: value => { editing = value; } };
}

test('owners share one project with several users; a separate permission authorizes managers', async t => {
  const f = await fixture(t), { key } = await publication(f);
  await assert.rejects(f.second.projectSharing(key), error => error.statusCode === 403);
  await invite(f, key, ['editor', 'other']);
  assert.equal((await f.second.projects()).projects[0].key, key);
  assert.equal((await f.second.project(key)).canEdit, true);
  await assert.rejects(f.second.projectSharing(key), error => error.statusCode === 403);
  await f.store.permission('other', 'projects:share', true);
  const access = await f.third.projectSharing(key);
  await f.third.shareProject({ key, revision: access.revision, members: ['other'] });
  await assert.rejects(f.second.project(key), error => error.statusCode === 403);
  await f.store.permission('editor', 'projects:read-all', true);
  assert.equal((await f.second.project(key)).canEdit, false);
  await assert.rejects(f.second.shareProject({ key, revision: access.revision, members: ['editor'] }), error => error.statusCode === 403);
});

test('sharing validates recipients, uses a separate revision and survives publication without trusting forged ACLs', async t => {
  const f = await fixture(t), { key, value } = await publication(f), initial = await f.first.projectSharing(key);
  for (const members of [['owner'], ['missing'], ['../escape'], ['editor', 'editor']]) await assert.rejects(f.first.shareProject({ key, revision: initial.revision, members }), error => error.statusCode === 400);
  const shared = await invite(f, key, ['editor']);
  await assert.rejects(f.first.shareProject({ key, revision: initial.revision, members: [] }), error => error.statusCode === 409);
  const project = await f.second.project(key);
  await assert.rejects(f.second.editProject(key, { ...value, workspaceId: hash('forged') }, project.revision), error => error.statusCode === 400);
  await f.second.editProject(key, { ...value, collaborators: ['other'], project: { ...value.project, description: 'Editor change' } }, project.revision);
  assert.deepEqual((await f.first.projectSharing(key)).members.map(member => member.id), ['editor']);
  assert.equal((await f.first.projectSharing(key)).revision, shared.revision);
  await assert.rejects(f.second.editProject(key, value, project.revision), error => error.statusCode === 409);
  await assert.rejects(f.first.publishProject(value), error => error.statusCode === 409);
});

test('two native project workspaces merge edits and attachment changes on the same server project', async t => {
  const f = await fixture(t), { key } = await publication(f); await invite(f, key, ['editor']);
  const a = await clientWorkspace(f, f.owner), b = await clientWorkspace(f, f.editor);
  await a.checkout.open({ ...a, key }); await b.checkout.open({ ...b, key });
  assert.equal(b.state.notebookEntries[0].result, 'Original result');
  a.state.notebookEntries[0].result = 'Owner result';
  b.state.projects[0].description = 'Editor project description';
  await fs.writeFile(path.join(b.state.settings.storagePath, 'Project/Shared_lab/attachment.txt'), 'Editor file');
  const simultaneous = await Promise.all([a.checkout.sync(a), b.checkout.sync(b)]);
  for (const synced of simultaneous) assert.equal(synced.state, 'synced', JSON.stringify(synced));
  await a.checkout.sync(a);
  assert.equal(a.state.projects[0].description, 'Editor project description');
  assert.equal(b.state.notebookEntries[0].result, 'Owner result');
  assert.equal(await fs.readFile(path.join(a.state.settings.storagePath, 'Project/Shared_lab/attachment.txt'), 'utf8'), 'Editor file');
  assert.equal((await f.first.projects()).projects.length, 1);
  const read = await f.first.project(key); assert.equal(read.ownerId, 'owner');
  assert.equal(read.collections.notebookEntries[0].result, 'Owner result');
  const disk = await importStorageRoot({ storagePath: b.state.settings.storagePath });
  assert.equal(disk.statePatch.notebookEntries[0].result, 'Owner result');
});

test('conflicting edits remain local until explicitly resolved, preserving the rejected proposal', async t => {
  const f = await fixture(t), { key } = await publication(f); await invite(f, key, ['editor']);
  const a = await clientWorkspace(f, f.owner), b = await clientWorkspace(f, f.editor);
  await a.checkout.open({ ...a, key }); await b.checkout.open({ ...b, key });
  a.state.notebookEntries[0].result = 'Owner version'; b.state.notebookEntries[0].result = 'Editor version';
  await a.checkout.sync(a);
  const conflict = await b.checkout.sync(b); assert.equal(conflict.state, 'conflict');
  assert.equal(b.state.notebookEntries[0].result, 'Editor version');
  assert.equal((await f.first.project(key)).collections.notebookEntries[0].result, 'Owner version');
  await b.checkout.sync({ ...b, resolution: 'local', projectKey: key });
  await a.checkout.sync(a); assert.equal(a.state.notebookEntries[0].result, 'Editor version');
  const conflicts = [];
  async function scan(root) { for (const entry of await fs.readdir(root, { withFileTypes: true })) { const file = path.join(root, entry.name); if (entry.isDirectory()) await scan(file); else if (entry.name === 'conflict.json') conflicts.push(JSON.parse(await fs.readFile(file, 'utf8'))); } }
  await scan(path.join(f.temp, 'editor-profile'));
  assert.equal(conflicts[0].remote.collections.notebookEntries[0].result, 'Owner version');
});

test('revoked editors retain their files but cannot publish, read or reshare the project', async t => {
  const f = await fixture(t), { key } = await publication(f); await invite(f, key, ['editor']);
  const b = await clientWorkspace(f, f.editor); await b.checkout.open({ ...b, key });
  const old = await f.second.project(key);
  await invite(f, key, []);
  await assert.rejects(b.checkout.sync(b), error => error.statusCode === 403);
  await assert.rejects(f.second.editProject(key, old, old.revision), error => error.statusCode === 403);
  await assert.rejects(f.second.uploadSharedProjectFile(key, hash('new'), Buffer.from('new')), error => error.statusCode === 403);
  assert.equal(await fs.readFile(path.join(b.state.settings.storagePath, 'Project/Shared_lab/attachment.txt'), 'utf8'), 'initial attachment');
});

test('unsaved drafts defer checkout updates and stale workspaces cannot resolve a different project', async t => {
  const f = await fixture(t), { key } = await publication(f); await invite(f, key, ['editor']);
  const b = await clientWorkspace(f, f.editor); b.setEditing(true);
  await assert.rejects(b.checkout.open({ ...b, key }), /drafts/); b.setEditing(false);
  await b.checkout.open({ ...b, key });
  await assert.rejects(b.checkout.sync({ ...b, resolution: 'local', projectKey: hash('another') }), /that shared workspace/);
  b.setEditing(true);
  await assert.rejects(b.checkout.sync(b), /Finish editing/);
});

test('private snapshots of an activated shared project do not overwrite the collaboration', async t => {
  const f = await fixture(t), root = path.join(f.temp, 'private'); await fs.mkdir(root);
  const state = stateFor(root); state.projects = [{ id: 'shared-project', name: 'Shared lab' }];
  const { buildProjectSnapshots } = await import(pathToFileURL(path.resolve(__dirname, '../../src/renderer/app/project-server-sync.js')));
  const bridge = { request: async () => ({ ready: true, storagePath: root, projects: buildProjectSnapshots(state) }) };
  await publishProjects({ remote: f.first, bridge }); const key = (await f.first.projects()).projects[0].key;
  await invite(f, key, ['editor']); state.projects[0].description = 'Stale private copy';
  assert.equal((await publishProjects({ remote: f.first, bridge })).shared, 1);
  assert.equal((await f.first.project(key)).project.description, undefined);
});

test('record merge combines independent fields, handles deletion and reports incompatible ordered edits', async () => {
  const { mergeSharedProject } = await model();
  const base = { records: [{ id: 'a', one: 1, two: 1 }, { id: 'b', one: 1 }] };
  const result = mergeSharedProject(base, { records: [{ id: 'a', one: 2, two: 1 }, { id: 'b', one: 1 }] }, { records: [{ id: 'a', one: 1, two: 2 }] });
  assert.deepEqual(JSON.parse(JSON.stringify(result.value)), { records: [{ id: 'a', one: 2, two: 2 }] });
  assert.deepEqual(result.conflicts, []);
  const ordered = mergeSharedProject({ records: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
    { records: [{ id: 'b' }, { id: 'a' }, { id: 'c' }] }, { records: [{ id: 'c' }, { id: 'a' }, { id: 'b' }] }, 'local');
  assert.deepEqual(ordered.conflicts, ['project.records.order']);
  assert.deepEqual(ordered.value.records.map(record => record.id), ['b', 'a', 'c']);
});

test('an editor cannot attach another private project’s blob by guessing its content hash', async t => {
  const f = await fixture(t), { key, value } = await publication(f); await invite(f, key, ['editor']);
  const secret = Buffer.from('Private project attachment'); await f.first.uploadProjectFile(hash(secret), secret);
  const proposed = { ...value, files: [{ path: 'Project/Shared_lab/stolen.txt', hash: hash(secret), size: secret.length }] };
  const project = await f.second.project(key);
  assert.deepEqual((await f.second.editProject(key, proposed, project.revision, true)).missing, [hash(secret)]);
  await assert.rejects(f.second.editProject(key, proposed, project.revision), error => error.statusCode === 409);
});

test('choosing the server asset keeps the rejected local bytes in a conflict backup', async t => {
  const f = await fixture(t), { key } = await publication(f); await invite(f, key, ['editor']);
  const a = await clientWorkspace(f, f.owner), b = await clientWorkspace(f, f.editor);
  await a.checkout.open({ ...a, key }); await b.checkout.open({ ...b, key });
  const relative = 'Project/Shared_lab/attachment.txt';
  await fs.writeFile(path.join(a.state.settings.storagePath, relative), 'Owner asset');
  await fs.writeFile(path.join(b.state.settings.storagePath, relative), 'Editor asset');
  await a.checkout.sync(a); assert.equal((await b.checkout.sync(b)).state, 'conflict');
  await b.checkout.sync({ ...b, projectKey: key, resolution: 'remote' });
  assert.equal(await fs.readFile(path.join(b.state.settings.storagePath, relative), 'utf8'), 'Owner asset');
  const backup = path.join(b.state.settings.storagePath, '.hikari-sync', 'conflict-assets', `local-${hash(relative)}-${hash('Editor asset')}`);
  assert.equal(await fs.readFile(backup, 'utf8'), 'Editor asset');
});

test('shared DNA imports into the normal sequence library and subsequent GenBank edits reach another user', async t => {
  const f = await fixture(t), { value } = await publication(f);
  const library = require('../../src/renderer/modules/sequence-viewer/main-process/sequence-library');
  const source = path.join(f.temp, 'sequence-source'); await fs.mkdir(source);
  await library.listSequenceEntries({ storagePath: source, projects: [value.project] });
  const gbk = 'LOCUS       Shared                     4 bp    DNA     linear\nFEATURES             Location/Qualifiers\nORIGIN\n        1 acgt\n//\n';
  const sequence = await library.upsertSequenceEntry({ storagePath: source, id: 'shared-dna', name: 'Shared DNA', status: 'saved', gbkText: gbk, sequenceLength: 4 });
  await library.moveSequenceEntryToFolder({ storagePath: source, id: sequence.entry.id, folderId: 'project:shared-project' });
  value.collections.sequences = (await library.listSequenceEntries({ storagePath: source, projects: [value.project] })).entries;
  const file = { path: `DNA/${sequence.entry.gbkRelPath}`, hash: hash(gbk), size: Buffer.byteLength(gbk) }; value.files.push(file);
  await f.first.uploadProjectFile(file.hash, Buffer.from(gbk));
  const { project: { key } } = await f.first.publishProject(value); await invite(f, key, ['editor']);
  const a = await clientWorkspace(f, f.owner), b = await clientWorkspace(f, f.editor);
  await a.checkout.open({ ...a, key }); await b.checkout.open({ ...b, key });
  assert.equal((await library.listSequenceEntries({ storagePath: b.state.settings.storagePath, projects: b.state.projects })).entries[0].folderId, 'project:shared-project');
  const changed = gbk.replace('acgt', 'aaaa');
  await library.upsertSequenceEntry({ ...sequence.entry, storagePath: b.state.settings.storagePath, gbkText: changed });
  assert.equal((await b.checkout.sync(b)).state, 'synced');
  assert.equal((await a.checkout.sync(a)).state, 'synced');
  assert.equal(await fs.readFile(path.join(a.state.settings.storagePath, file.path), 'utf8'), changed);
  assert.equal((await library.listSequenceEntries({ storagePath: a.state.settings.storagePath, projects: a.state.projects })).entries[0].id, 'shared-dna');
});

test('edits made while an asset downloads survive; staged bytes do not overwrite the live workspace', async t => {
  const f = await fixture(t), { key } = await publication(f); await invite(f, key, ['editor']);
  const a = await clientWorkspace(f, f.owner), b = await clientWorkspace(f, f.editor);
  await a.checkout.open({ ...a, key }); await b.checkout.open({ ...b, key });
  const relative = 'Project/Shared_lab/attachment.txt';
  await fs.writeFile(path.join(a.state.settings.storagePath, relative), 'New remote asset'); await a.checkout.sync(a);
  const download = b.remote.projectFile;
  b.remote.projectFile = async (...args) => { const bytes = await download(...args); b.state.notebookEntries[0].result = 'Edit during download'; return bytes; };
  await assert.rejects(b.checkout.sync(b), /changed while syncing/);
  assert.equal(b.state.notebookEntries[0].result, 'Edit during download');
  assert.equal(await fs.readFile(path.join(b.state.settings.storagePath, relative), 'utf8'), 'initial attachment');
  assert.deepEqual(await fs.readdir(path.join(b.state.settings.storagePath, '.hikari-sync', 'incoming')), []);
  assert.equal((await b.checkout.sync(b)).state, 'synced');
  assert.equal(await fs.readFile(path.join(b.state.settings.storagePath, relative), 'utf8'), 'New remote asset');
});

test('missing collaboration checkpoints do not allow reopening over existing local records', async t => {
  const f = await fixture(t), { key } = await publication(f); await invite(f, key, ['editor']);
  const b = await clientWorkspace(f, f.editor); await b.checkout.open({ ...b, key });
  b.state.notebookEntries[0].result = 'Unsynced work';
  await fs.rm(path.join(f.temp, 'editor-profile', 'collaborations'), { recursive: true });
  await assert.rejects(b.checkout.open({ ...b, key }), /no checkpoint/);
  assert.equal(b.state.notebookEntries[0].result, 'Unsynced work');
});

test('pausing cancels an in-flight sharing request and failed project requests restore the normal timer', async t => {
  const f = await fixture(t), { key } = await publication(f), local = path.join(f.temp, 'service-local'); await fs.mkdir(local);
  let block = false, unsupported = false, entered;
  const enteredRequest = new Promise(resolve => { entered = resolve; });
  const service = createServerSyncService({ directory: path.join(f.temp, 'service-profile'), pickFolder: async () => local,
    safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value), decryptString: value => value.toString() },
    fetchImpl: async (url, options) => {
      if (block && url.pathname.endsWith('/sharing')) { entered(); return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })); }
      const result = await fetch(url, options);
      return unsupported && url.pathname.endsWith('/status') ? Response.json({ ...await result.json(), capabilities: {} }) : result;
    } });
  t.after(() => service.stop()); await service.ready; await service.call('server-sync', 'chooseFolder');
  await service.call('server-sync', 'configure', { url: f.url, clientId: f.owner.id, token: f.owner.token, localFolder: local, intervalSeconds: 30 });
  for (let i = 0; i < 100 && (await service.call('server-sync', 'status')).running; i++) await new Promise(resolve => setTimeout(resolve, 5));
  unsupported = true;
  await assert.rejects(service.call('server-sync', 'projectSharing', { key }), /Upgrade Server Terminal/);
  assert.ok((await service.call('server-sync', 'status')).nextSyncAt);
  unsupported = false; block = true;
  const request = service.call('server-sync', 'projectSharing', { key });
  await enteredRequest;
  const paused = service.call('server-sync', 'pause');
  await assert.rejects(request, /cancelled/); await paused;
  assert.equal((await service.call('server-sync', 'status')).settings.enabled, false);
});

test('untrusted shared-record paths cannot leave the checkout or target its private sync metadata', async t => {
  const f = await fixture(t), { key, value } = await publication(f); await invite(f, key, ['editor']);
  const b = await clientWorkspace(f, f.editor);
  for (const storageFolder of ['workspace:../outside', 'workspace:.hikari-sync/private', '../outside']) {
    const current = await f.first.project(key);
    await f.first.editProject(key, { ...value, project: { ...value.project, storageFolder } }, current.revision);
    await assert.rejects(b.checkout.open({ ...b, key }), /Unsafe shared project path/);
    assert.equal(b.state.settings.storagePath, b.settings.localFolder);
  }
});
