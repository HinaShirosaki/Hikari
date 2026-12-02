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
const { publishProjects, prepareProject } = require('../../src/main/server-sync/project-sync');

async function fixture(t) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-project-view-')));
  const root = path.join(temp, 'server'), store = createClientStore(root); await store.init();
  const a = await store.add('owner-a', 'Alice'), b = await store.add('owner-b', 'Bob'), viewer = await store.add('viewer', 'Authorized viewer');
  const server = createSyncServer({ root });
  t.after(async () => { server.closeAllConnections(); if (server.listening) await new Promise(resolve => server.close(resolve)); await fs.rm(temp, { recursive: true, force: true }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  const remote = client => createRemote({ url, token: client.token, clientId: client.id });
  return { temp, root, store, a, b, viewer, url, first: remote(a), second: remote(b), reader: remote(viewer) };
}
function publication(name = 'Complete project', id = 'p1') {
  return { protocol: 1, workspaceId: hash('workspace'), project: { id, name, description: 'Full project description' },
    collections: { notebookEntries: [{ id: 'page', projectId: id, result: 'Full saved notebook result', references: { paperIds: ['paper'] } }],
      protocols: [{ id: 'protocol', steps: [{ text: 'All protocol steps' }] }],
      papers: [{ id: 'paper', title: 'Paper', highlights: [{ text: 'Preserved annotation' }] }], assays: [{ id: 'assay', values: [[1, 2], [3, 4]] }],
      samples: [{ id: 'sample', chemicalLinks: ['chemical'] }], gelAnalyses: [{ id: 'gel', bands: [1, 2] }],
      workflows: [{ id: 'workflow', entries: [{ notebookEntryId: 'page' }] }], sequences: [{ id: 'dna', sequenceLength: 4 }] },
    files: [], unavailable: [] };
}
async function publish(remote, value, blobs = {}) {
  const prepared = await remote.prepareProject(value);
  for (const digest of prepared.missing) await remote.uploadProjectFile(digest, blobs[digest]);
  return (await remote.publishProject(value)).project;
}

test('an administrator grants all-project viewing; default users see only their own projects', async t => {
  const f = await fixture(t);
  const a = await publish(f.first, publication('Alice project'));
  const b = await publish(f.second, publication('Bob project'));
  assert.deepEqual((await f.reader.projects()).projects, []);
  assert.equal((await f.first.projects()).projects.length, 1);
  await assert.rejects(f.reader.project(a.key), /not authorized/);
  await f.store.permission(f.viewer.id, 'projects:read-all', true);
  const all = await f.reader.projects(); assert.equal(all.canViewAll, true); assert.equal(all.projects.length, 2);
  assert.equal((await f.reader.project(a.key)).collections.notebookEntries[0].result, 'Full saved notebook result');
  assert.equal((await f.reader.project(b.key)).project.name, 'Bob project');
  await f.store.permission(f.viewer.id, 'projects:read-all', false);
  await assert.rejects(f.reader.project(a.key), /not authorized/);
  assert.deepEqual((await f.reader.projects()).projects, []);
  await assert.rejects(f.store.permission(f.viewer.id, 'administrator', true), /Unknown permission/);
});

test('authorized users read complete records and project files without accessing other client files', async t => {
  const f = await fixture(t), bytes = Buffer.from('LOCUS DNA\nORIGIN\n        1 acgt\n//');
  const value = publication(); value.files = [{ path: 'DNA/entries/seq/sequence.gbk', hash: hash(bytes), size: bytes.length }];
  const item = await publish(f.first, value, { [hash(bytes)]: bytes });
  await f.store.permission(f.viewer.id, 'projects:read-all', true);
  const read = await f.reader.project(item.key);
  assert.deepEqual(read.collections, value.collections);
  assert.deepEqual(await f.reader.projectFile(item.key, value.files[0]), bytes);
  await f.first.upload('private.txt', Buffer.from('Private non-project data'), null);
  await assert.rejects(f.reader.projectFile(item.key, { path: 'private.txt', hash: hash('Private non-project data'), size: 24 }), /404/);
  await assert.rejects(f.reader.projectFile(item.key, { path: '../clients.json' }), /400/);
  await f.store.revoke(f.viewer.id);
  await assert.rejects(f.reader.project(item.key), /invalid or revoked/);
});

test('publication is atomic and rejects missing or corrupted assets and unauthorized fields', async t => {
  const f = await fixture(t), original = publication('Original');
  const item = await publish(f.first, original);
  const bytes = Buffer.from('new file'), next = publication('New version');
  next.files = [{ path: 'Project/New/data.txt', hash: hash(bytes), size: bytes.length }];
  assert.deepEqual((await f.first.prepareProject(next)).missing, [hash(bytes)]);
  await assert.rejects(f.first.publishProject(next), /changed during sync/);
  assert.equal((await f.first.project(item.key)).project.name, 'Original');
  await assert.rejects(f.first.uploadProjectFile(hash(bytes), Buffer.from('wrong')), /400/);
  await f.first.uploadProjectFile(hash(bytes), bytes); await f.first.publishProject(next);
  assert.equal((await f.first.project(item.key)).project.name, 'New version');
  const forbidden = publication(); forbidden.collections.settings = [{ token: 'not project data' }];
  await assert.rejects(f.first.prepareProject(forbidden), /400/);
  const forged = { ...publication('Forged owner'), ownerId: f.a.id };
  const own = await publish(f.second, forged);
  assert.equal(own.ownerId, f.b.id); assert.notEqual(own.key, item.key);
});

test('Hikari publishes full project membership, referenced assets and all project-folder contents', async t => {
  const f = await fixture(t);
  const { buildProjectSnapshots } = await import(pathToFileURL(path.resolve(__dirname, '../../src/renderer/app/project-server-sync.js')));
  const source = path.join(f.temp, 'workspace'); await fs.mkdir(source);
  const write = async (relative, text) => { await fs.mkdir(path.dirname(path.join(source, relative)), { recursive: true }); await fs.writeFile(path.join(source, relative), text); };
  await write('Project/Lab/Notebook/page/result.txt', 'Full attachment');
  await write('Project/Lab/DNA/map.gbk', 'Full DNA');
  await write('Protocol/Protocol__protocol/protocol.md', '# Full protocol');
  await write('Plugins/gel/Gels/g1/source.png', Buffer.from([0, 1, 2]));
  await write('private.txt', 'must stay private');
  const state = { settings: { storagePath: source }, projects: [{ id: 'project', name: 'Lab' }],
    notebookEntries: [{ id: 'page', projectId: 'project', projectName: 'Lab', protocolId: 'protocol', references: { sampleIds: ['sample'], paperIds: ['paper'] } }],
    protocols: [{ id: 'protocol', name: 'Protocol', steps: ['Every step'] }], samples: [{ id: 'sample', chemicalLinks: ['chemical'] }],
    labInventory: { chemicals: [{ id: 'chemical', name: 'Ethanol' }] }, papers: [{ id: 'paper', title: 'Linked PDF' }],
    assays: [{ id: 'assay', notebookEntryId: 'page', values: [1, 2] }],
    gelAnalyses: [{ id: 'gel', notebookEntryId: 'page', sourceImagePath: path.join(source, 'Plugins/gel/Gels/g1/source.png') }],
    messages: [{ body: 'private message' }] };
  const captured = buildProjectSnapshots(state);
  const bridge = { request: async () => ({ ready: true, storagePath: source, projects: captured }) };
  const result = await publishProjects({ remote: f.first, bridge }); assert.equal(result.count, 1);
  const item = (await f.first.projects()).projects[0], project = await f.first.project(item.key);
  assert.equal(project.collections.protocols[0].steps[0], 'Every step');
  assert.equal(project.collections.chemicals[0].id, 'chemical');
  assert.equal(project.collections.samples[0].id, 'sample');
  assert.ok(project.files.some(file => file.path.endsWith('map.gbk')));
  assert.ok(project.files.some(file => file.path.endsWith('protocol.md')));
  assert.ok(project.files.some(file => file.path.endsWith('source.png')));
  assert.ok(!project.files.some(file => file.path === 'private.txt'));
  assert.ok(!JSON.stringify(project).includes(source));
  assert.ok(!JSON.stringify(project).includes('private message'));
});

test('project preparation marks skipped files and rejects paths outside the saved workspace', () => {
  const captured = { project: { id: 'p', name: 'Project' }, collections: { notebookEntries: [{ id: 'page', attachmentPath: '/elsewhere/secret.txt' }] }, folders: ['Project/Project'] };
  const prepared = prepareProject(captured, ['/workspace'], hash('workspace'), { files: [], skipped: ['Project/Project/large.bin'] });
  assert.deepEqual(prepared.unavailable, ['Project/Project/large.bin']);
  assert.equal(prepared.collections.notebookEntries[0].attachmentPath, 'external:secret.txt');
});

test('project DNA stored in the global sequence library is included with GenBank and alignment artifacts', async t => {
  const f = await fixture(t), source = path.join(f.temp, 'sequence-workspace'); await fs.mkdir(source);
  const library = require('../../src/renderer/modules/sequence-viewer/main-process/sequence-library');
  const { buildProjectSnapshots } = await import(pathToFileURL(path.resolve(__dirname, '../../src/renderer/app/project-server-sync.js')));
  const project = { id: 'dna-project', name: 'DNA project' };
  await library.listSequenceEntries({ storagePath: source, projects: [project] });
  const gbk = 'LOCUS       Test                       4 bp    DNA     linear\nFEATURES             Location/Qualifiers\nORIGIN\n        1 acgt\n//\n';
  const saved = await library.upsertSequenceEntry({ storagePath: source, name: 'Project DNA', gbkText: gbk, sequenceLength: 4 });
  await library.moveSequenceEntryToFolder({ storagePath: source, id: saved.entry.id, folderId: `project:${project.id}` });
  const alignmentPath = path.join(source, 'DNA', path.dirname(saved.entry.gbkRelPath), 'alignments', 'read.txt');
  await fs.mkdir(path.dirname(alignmentPath), { recursive: true }); await fs.writeFile(alignmentPath, 'alignment read');
  const snapshots = buildProjectSnapshots({ settings: { storagePath: source }, projects: [project] });
  await publishProjects({ remote: f.first, bridge: { request: async () => ({ ready: true, storagePath: source, projects: snapshots }) } });
  const item = (await f.first.projects()).projects[0], read = await f.first.project(item.key);
  assert.equal(read.collections.sequences[0].sequenceLength, 4);
  const file = read.files.find(file => file.path.endsWith('.gbk')); assert.ok(file);
  assert.equal((await f.first.projectFile(item.key, file)).toString(), gbk);
  assert.ok(read.files.some(file => file.path.endsWith('alignments/read.txt')));
});

test('project folder boundaries exclude dotted sibling projects and unrelated file siblings', () => {
  const file = path => ({ path, hash: hash(path), size: 1 });
  const captured = { project: { id: 'a', name: 'A' }, folders: ['Project/A'],
    collections: { papers: [{ id: 'paper', filePath: '/workspace/Papers/paper.pdf' }] } };
  const prepared = prepareProject(captured, ['/workspace'], hash('workspace'), {
    files: ['Project/A/page.md', 'Project/A.v2/private.txt', 'Project/A.old/private.txt',
      'Papers/paper.pdf', 'Papers/paper.pdf.json', 'Papers/paper.pdf.private', 'Papers/paper.pdf.v2/private.txt'].map(file),
    skipped: ['Project/A/large.bin', 'Project/A.v2/secret.bin']
  });
  assert.deepEqual(prepared.files.map(file => file.path), ['Project/A/page.md', 'Papers/paper.pdf', 'Papers/paper.pdf.json']);
  assert.deepEqual(prepared.unavailable, ['Project/A/large.bin']);
});

test('folder references found inside records also exclude dotted siblings', () => {
  const prepared = prepareProject({ project: { id: 'a', name: 'A', storageFolder: '/workspace/Project/A' },
    collections: {}, folders: [] }, ['/workspace'], hash('workspace'), {
    files: ['Project/A/page.md', 'Project/A.v2/private.txt'].map(path => ({ path, hash: hash(path), size: 1 })), skipped: []
  });
  assert.deepEqual(prepared.files.map(file => file.path), ['Project/A/page.md']);
});

test('republishing removes leaked dotted-sibling files from authorized readers', async t => {
  const f = await fixture(t), source = path.join(f.temp, 'workspace');
  await fs.mkdir(path.join(source, 'Project/A'), { recursive: true });
  await fs.mkdir(path.join(source, 'Project/A.v2'), { recursive: true });
  await fs.writeFile(path.join(source, 'Project/A/page.txt'), 'A contents');
  const secret = Buffer.from('A.v2 contents');
  await fs.writeFile(path.join(source, 'Project/A.v2/private.txt'), secret);
  // Model a manifest published by the old host. The fixed host must replace it.
  const old = publication('A', 'a');
  const leaked = { path: 'Project/A.v2/private.txt', hash: hash(secret), size: secret.length };
  old.workspaceId = hash(source); old.files = [leaked];
  const item = await publish(f.first, old, { [hash(secret)]: secret });
  await f.store.permission(f.viewer.id, 'projects:read-all', true);
  assert.deepEqual(await f.reader.projectFile(item.key, leaked), secret);
  await publishProjects({ remote: f.first, bridge: { request: async () => ({ ready: true, storagePath: source,
    projects: [{ project: { id: 'a', name: 'A' }, collections: {}, folders: ['Project/A'] }] }) } });
  const corrected = await f.reader.project(item.key);
  assert.deepEqual(corrected.files.map(file => file.path), ['Project/A/page.txt']);
  await assert.rejects(f.reader.projectFile(item.key, leaked), /404/);
});

test('republishing keeps one record file per project: unchanged runs write nothing, edits replace the old revision', async t => {
  const f = await fixture(t), records = path.join(f.root, 'projects', f.a.id, 'records');
  const first = await publish(f.first, publication());
  // A leftover from servers that kept every revision is swept even when nothing changed.
  await fs.writeFile(path.join(records, `${first.key}-${'0'.repeat(64)}.json`), '{}');
  const before = (await fs.stat(path.join(records, `${first.key}-${first.revision}.json`))).mtimeMs;
  assert.equal((await publish(f.first, publication())).revision, first.revision);
  assert.equal((await fs.stat(path.join(records, `${first.key}-${first.revision}.json`))).mtimeMs, before);
  assert.deepEqual(await fs.readdir(records), [`${first.key}-${first.revision}.json`]);
  const edited = await publish(f.first, publication('Renamed project'));
  assert.notEqual(edited.revision, first.revision);
  assert.deepEqual(await fs.readdir(records), [`${edited.key}-${edited.revision}.json`]);
  assert.equal((await f.first.project(edited.key)).project.name, 'Renamed project');
});
