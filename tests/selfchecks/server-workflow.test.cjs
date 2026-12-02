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

async function fixture(t, collaborative = true) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-workflow-'))), root = path.join(temp, 'server');
  const store = createClientStore(root); await store.init();
  const credentials = {};
  for (const id of ['owner', 'editor', 'reader', 'stranger']) credentials[id] = await store.add(id, id);
  await store.permission('reader', 'projects:read-all', true);
  const server = createSyncServer({ root }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(temp, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${server.address().port}/`, remote = {};
  for (const [id, credential] of Object.entries(credentials)) remote[id] = createRemote({ url, clientId: id, token: credential.token });
  const workflow = { id: 'flow', name: 'Experiment', projectId: 'project', blocks: [
    { id: 'a', type: 'protocol', protocolId: 'method', x: 0, y: 0 },
    { id: 'b', type: 'text', text: 'Analyze', x: 200, y: 0 },
    { id: 'c', type: 'text', text: 'Control', x: 200, y: 160 },
    { id: 'd', type: 'text', text: 'Independent control', x: 0, y: 300 }],
  links: [{ fromBlockId: 'a', toBlockId: 'b' }, { fromBlockId: 'a', toBlockId: 'c' }], entries: [], notebookEntryIds: [] };
  const publication = { protocol: 1, workspaceId: hash('workspace'), project: { id: 'project', name: 'Project' },
    collections: { workflows: [workflow], protocols: [{ id: 'method', name: 'Prepare sample', steps: [{ text: 'Mix sample', placeholders: [{ id: 'volume', name: 'Volume' }] }] }], notebookEntries: [] },
    files: [], unavailable: [] };
  const { project } = await remote.owner.publishProject(publication);
  const invite = async members => remote.owner.shareProject({ key: project.key, revision: (await remote.owner.projectSharing(project.key)).revision, members });
  if (collaborative) await invite(['editor']);
  const view = actor => remote[actor || 'owner'].workflow(project.key, 'flow');
  const change = (actor, action, input) => remote[actor].workflowChange({ projectKey: project.key, workflowId: 'flow', action, ...input });
  const start = async (actor = 'owner', name = 'Batch', activeBranchRootIds = ['c', 'd']) => change(actor, 'startRun', { name, activeBranchRootIds, structureRevision: (await view(actor)).structureRevision });
  const step = (view, id, runId = view.changedRunId || view.runs[0].id) => view.runs.find(run => run.id === runId).steps.find(step => step.id === id);
  const mutate = (actor, view, id, action, input = {}, runId = view.changedRunId || view.runs[0].id) => change(actor, action, { runId, blockId: id, revision: step(view, id, runId).revision, ...input });
  return { temp, root, store, credentials, url, remote, publication, key: project.key, invite, view, change, start, step, mutate };
}

test('workflow APIs use project permissions and expose only enabled project participants', async t => {
  const f = await fixture(t);
  assert.equal((await f.remote.owner.status()).capabilities.workflowCollaboration, 1);
  assert.equal((await f.remote.editor.workflows(f.key)).workflows[0].id, 'flow');
  await assert.rejects(f.view('stranger'), error => error.statusCode === 403);
  const read = await f.view('reader'); assert.equal(read.canEdit, false);
  assert.deepEqual(read.participants.map(member => Object.keys(member)), [['id', 'name'], ['id', 'name']]);
  assert.deepEqual(read.participants.map(member => member.id), ['owner', 'editor']);
  await assert.rejects(f.start('reader'), error => error.statusCode === 403);
  const v = await f.start('editor');
  await assert.rejects(f.mutate('editor', v, 'a', 'assign', { assigneeId: 'stranger' }), error => error.statusCode === 400);
  await f.store.permission('reader', 'projects:share', true);
  await assert.rejects(f.start('reader'), error => error.statusCode === 403);
  await f.store.revoke('editor');
  await assert.rejects(f.view('editor'), error => error.statusCode === 401);
  assert.deepEqual((await f.view()).participants.map(member => member.id), ['owner']);
});

test('sharing must be enabled before run changes; forged identities and unsupported fields are rejected', async t => {
  const f = await fixture(t, false);
  await assert.rejects(f.start(), error => error.statusCode === 409);
  await f.invite(['editor']);
  await assert.rejects(f.change('owner', 'startRun', { name: 'Forged', structureRevision: (await f.view()).structureRevision, createdBy: 'editor' }), error => error.statusCode === 400);
  await assert.rejects(f.remote.owner.workflow(f.key, 'missing'), error => error.statusCode === 404);
  const v = await f.start(); assert.equal(v.runs[0].createdBy, 'owner');
  assert.equal(v.blocks[0].fields[0].name, 'Volume');
});

test('two people can update different steps concurrently without overwriting each other', async t => {
  const f = await fixture(t), v = await f.start();
  const results = await Promise.all([
    f.mutate('owner', v, 'a', 'updateStep', { status: 'completed', result: 'Owner result', values: { volume: '20 uL' } }),
    f.mutate('editor', v, 'd', 'updateStep', { status: 'completed', result: 'Editor result' })]);
  assert.equal(results.length, 2);
  const saved = await f.view();
  assert.equal(f.step(saved, 'a').result, 'Owner result'); assert.equal(f.step(saved, 'd').result, 'Editor result');
  assert.equal(f.step(saved, 'a').completedBy, 'owner'); assert.equal(f.step(saved, 'd').completedBy, 'editor');
  const project = await f.remote.editor.project(f.key), pages = project.collections.notebookEntries;
  assert.equal(pages.length, 2); assert.equal(pages.find(page => page.workflowContext.workflowBlockId === 'a').values.volume, '20 uL');
  assert.equal(pages[0].notebookState, 'executed');
});

test('concurrent claims and stale result saves reject one writer and keep the accepted data', async t => {
  const f = await fixture(t), v = await f.start();
  const claims = await Promise.allSettled([f.mutate('owner', v, 'a', 'claim'), f.mutate('editor', v, 'a', 'claim')]);
  assert.equal(claims.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(claims.find(result => result.status === 'rejected').reason.statusCode, 409);
  const current = await f.view();
  await assert.rejects(f.mutate('editor', v, 'a', 'updateStep', { status: 'completed', result: 'Stale' }), error => error.statusCode === 409);
  const assigned = await f.mutate('editor', current, 'a', 'assign', { assigneeId: 'editor' });
  const finished = await f.mutate('owner', assigned, 'a', 'updateStep', { status: 'completed', result: 'Team update' });
  assert.equal(f.step(finished, 'a').assigneeId, 'editor'); // Assignment coordinates; project editors may help each other.
  await assert.rejects(f.mutate('owner', current, 'a', 'assign', { assigneeId: '' }), error => error.statusCode === 409);
});

test('upstream completion, resets and optional branches follow native execution dependencies', async t => {
  const f = await fixture(t), v = await f.start();
  await assert.rejects(f.mutate('editor', v, 'b', 'updateStep', { status: 'pending' }), error => error.statusCode === 409);
  let next = await f.mutate('owner', v, 'a', 'updateStep', { status: 'completed' });
  assert.equal(f.step(next, 'b').actionable, true);
  next = await f.mutate('editor', next, 'c', 'updateStep', { status: 'failed', result: 'Repeat control' });
  await assert.rejects(f.mutate('owner', next, 'a', 'updateStep', { status: 'not_done' }), error => error.statusCode === 409);
  await assert.rejects(f.change('owner', 'branches', { runId: next.changedRunId, revision: next.runs[0].revision, activeBranchRootIds: ['d'] }), error => error.statusCode === 409);
  next = await f.mutate('editor', next, 'c', 'updateStep', { status: 'not_done' });
  next = await f.change('owner', 'branches', { runId: next.changedRunId, revision: next.runs[0].revision, activeBranchRootIds: ['d'] });
  assert.equal(f.step(next, 'c').active, false);
  await assert.rejects(f.mutate('editor', next, 'c', 'updateStep', { status: 'pending' }), error => error.statusCode === 409);
  next = await f.mutate('owner', next, 'a', 'updateStep', { status: 'not_done' });
  assert.equal(f.step(next, 'a').completedAt, ''); assert.equal(f.step(next, 'a').completedBy, '');
});

test('assignments belong to runs and native normalization plus disk storage preserve collaboration metadata', async t => {
  const f = await fixture(t); let v = await f.start(); const firstId = v.changedRunId;
  v = await f.mutate('editor', v, 'a', 'updateStep', { status: 'completed', assigneeId: 'editor', result: 'Done', values: { volume: '25 uL' } });
  v = await f.start('editor', 'Second batch'); assert.equal(f.step(v, 'a').assigneeId, '');
  assert.equal(f.step(v, 'a', firstId).assigneeId, 'editor');
  const project = await f.remote.owner.project(f.key);
  const { createWorkflowModel, normalizeWorkflowStepState } = await import(pathToFileURL(path.resolve(__dirname, '../../src/renderer/modules/workflow/model.js')));
  const reset = normalizeWorkflowStepState({ status: 'pending', assigneeId: '', updatedBy: 'owner', completedBy: '' });
  assert.equal(Object.hasOwn(reset, 'completedBy'), true, 'Empty reset metadata survives native normalization and does not become a local deletion');
  assert.equal(reset.completedBy, ''); assert.equal(reset.assigneeId, '');
  const normalized = createWorkflowModel({ createId: () => 'new-id', resolveDefaultAssigneeId: () => '' }).normalizeWorkflow(project.collections.workflows[0]);
  assert.equal(normalized.entries[0].stepStates.a.assigneeId, 'editor'); assert.equal(normalized.entries[0].createdBy, 'owner');
  assert.equal(normalized.entries[0].stepStates.a.completedBy, 'editor');
  const disk = path.join(f.temp, 'workspace'); await fs.mkdir(disk);
  await syncBundleFromSnapshot({ snapshot: { settings: { storagePath: disk }, projects: [project.project], ...project.collections, workflows: [normalized] } });
  const imported = await importStorageRoot({ storagePath: disk });
  assert.equal(imported.statePatch.workflows[0].entries[0].stepStates.a.assigneeId, 'editor');
  assert.equal(imported.statePatch.notebookEntries[0].result, 'Done');
  const pages = (await f.remote.owner.project(f.key)).collections.notebookEntries;
  assert.equal(pages.length, 1); assert.equal(pages[0].workflowContext.workflowEntryId, firstId);
});

test('revoked project collaborators cannot use old step revisions; disabled recipients cannot be assigned', async t => {
  const f = await fixture(t), v = await f.start();
  await f.invite([]);
  await assert.rejects(f.mutate('editor', v, 'a', 'claim'), error => error.statusCode === 403);
  await assert.rejects(f.mutate('owner', v, 'a', 'assign', { assigneeId: 'editor' }), error => error.statusCode === 400);
  await f.invite(['editor']); await f.store.revoke('editor');
  await assert.rejects(f.mutate('owner', v, 'a', 'assign', { assigneeId: 'editor' }), error => error.statusCode === 400);
});

test('workflow edits validate size, statuses, graph revisions and protect other Notebook pages', async t => {
  const f = await fixture(t), v = await f.start();
  for (const fields of [{ status: 'unknown' }, { status: 'completed', result: 'x'.repeat(100001) }, { status: 'completed', values: { volume: 5 } }])
    await assert.rejects(f.mutate('owner', v, 'a', 'updateStep', fields), error => error.statusCode === 400);
  let project = await f.remote.owner.project(f.key);
  project.collections.notebookEntries.push({ id: 'other-page', projectId: 'project', result: 'Keep me' });
  project.collections.workflows[0].entries[0].stepStates.a = { status: 'not_done', notebookEntryId: 'other-page' };
  project.collections.workflows[0].blocks[0].text = 'Changed structure';
  await f.remote.owner.editProject(f.key, project, project.revision);
  await assert.rejects(f.mutate('owner', v, 'a', 'claim'), error => error.statusCode === 409);
  const latest = await f.view();
  await assert.rejects(f.mutate('owner', latest, 'a', 'updateStep', { status: 'completed' }), error => error.statusCode === 409);
  project = await f.remote.owner.project(f.key); assert.equal(project.collections.notebookEntries[0].result, 'Keep me');
  project.collections.workflows[0].links.push({ fromBlockId: 'b', toBlockId: 'a' });
  await f.remote.owner.editProject(f.key, project, project.revision);
  await assert.rejects(f.view(), error => error.statusCode === 400);
});

test('trusted host service exposes workflow verbs only to Server Sync and handles connection changes', async t => {
  const f = await fixture(t), local = path.join(f.temp, 'local'); await fs.mkdir(local);
  const service = createServerSyncService({ directory: path.join(f.temp, 'profile'), pickFolder: async () => local,
    safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value), decryptString: value => value.toString() }, platform: 'test', setTimer: () => null });
  t.after(() => service.stop());
  await service.call('server-sync', 'chooseFolder');
  await service.call('server-sync', 'configure', { url: f.url, clientId: 'editor', token: f.credentials.editor.token, intervalSeconds: 30, localFolder: local });
  await assert.rejects(service.call('other-plugin', 'workflows', { projectKey: f.key }), /only/);
  const list = await service.call('server-sync', 'workflows', { projectKey: f.key }); assert.equal(list.workflows.length, 1);
  const v = await service.call('server-sync', 'workflow', { projectKey: f.key, workflowId: 'flow' });
  const run = await service.call('server-sync', 'workflowChange', { projectKey: f.key, workflowId: 'flow', action: 'startRun', name: 'Host run', structureRevision: v.structureRevision });
  assert.equal(run.runs[0].createdBy, 'editor');
  await service.call('server-sync', 'disconnect');
  await assert.rejects(service.call('server-sync', 'workflow', { projectKey: f.key, workflowId: 'flow' }), /Connect/);
});
