import assert from 'node:assert/strict';
import { createPluginBridge } from '../../src/renderer/app/plugin-bridge.js';
import { createLinkedWorkActions } from '../../src/renderer/modules/biology-notebook/results/linked-work-actions.js';

const origin = 'http://127.0.0.1:49152';
const state = { settings: { storagePath: '/tmp/flow-results' }, notebookEntries: [
  { id: 'n1', experimentName: 'Flow page', projectName: 'Project', protocolName: 'Staining',
    result: 'Existing notes\n', resultTable: { columns: [{ field: 'old', title: 'Old' }], rows: [{ old: 'kept' }] } },
  { id: 'n2', experimentName: 'Other page', result: 'Private notes' }
] };
let failPersist = false, failFile = false, refreshes = 0, resolveFile, fileStarted;
const writes = [], opens = [];
const frame = { replies: [], postMessage(message) { this.replies.push(message); } };
const other = { replies: [], postMessage(message) { this.replies.push(message); } };
const bridge = createPluginBridge({ state, windowObject: {},
  persist() { if (failPersist) throw new Error('Save failed'); },
  onNotebookEntriesChanged() { refreshes++; },
  api: { async storeImportedFile(payload) {
    writes.push(payload);
    if (failFile) return { ok: false, error: 'Disk full' };
    if (fileStarted) { fileStarted(); await new Promise(resolve => { resolveFile = resolve; }); }
    return { ok: true, fileName: payload.fileName, filePath: `${payload.targetFolder}/${payload.fileName}` };
  } },
  getModules: () => ({ biologyNotebook: { openEntry: id => opens.push(id) } }),
  showView: id => opens.push(id)
});
const plugin = { id: 'flow-cytometry', enabled: true, permissions: ['storage', 'files'] };
bridge.register(frame, plugin, origin);
bridge.register(other, { id: 'other', permissions: [] }, origin);
let serial = 0;
async function call(source, verb, params = {}) {
  const id = String(++serial);
  bridge.handleMessage({ source, origin, data: { hikari: 1, id, verb, params } });
  for (let attempt = 0; attempt < 100; attempt++) {
    const response = source.replies.find(item => item.id === id);
    if (response) return response;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  throw new Error('No reply: ' + verb);
}
const table = { columns: [{ field: 'events', title: 'Events' }], rows: [{ events: 42 }] };
assert.equal((await call(frame, 'notebook.appendLinkedResult', { token: '1', table })).ok, false);
assert.throws(() => bridge.queueNotebookFlow({ notebookEntryId: 'missing' }), /saved notebook/);
bridge.queueNotebookFlow({ notebookEntryId: 'n1' });
assert.equal(frame.replies.at(-1).event, 'notebook.resultTarget');
const target = (await call(frame, 'notebook.getResultTarget')).result;
assert.deepEqual(Object.keys(target).sort(), ['name', 'token']);
assert.equal((await call(other, 'notebook.getResultTarget')).result, null);
assert.equal((await call(other, 'notebook.appendLinkedResult', { token: target.token, table })).ok, false);
assert.equal((await call(frame, 'notebook.list')).ok, false, 'the handoff does not grant notebook-wide read access');
assert.equal((await call(frame, 'notebook.appendLinkedResult', { table })).ok, false);
assert.equal((await call(frame, 'notebook.appendLinkedResult', { token: target.token, text: 'Gate results', table })).ok, true);
assert.equal(state.notebookEntries[0].result, 'Existing notes\n\n\nGate results');
assert.equal(state.notebookEntries[0].resultTables.length, 2);
assert.equal(state.notebookEntries[0].resultTables[1].rows[0].events, '42');
assert.equal(state.notebookEntries[1].result, 'Private notes');
const image = { name: '../Gate.png', dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY2kAAAAASUVORK5CYII=' };
assert.equal((await call(frame, 'notebook.appendLinkedResult', { token: target.token, image })).ok, true);
assert.equal(writes.length, 1);
assert.ok(!writes[0].fileName.includes('/'));
assert.match(writes[0].targetFolder, /ResultFiles$/);
assert.equal(state.notebookEntries[0].resultFileRecords[0].mimeType, 'image/png');
assert.equal(state.notebookEntries[0].resultFileRecords[0].size, Buffer.from(image.dataBase64, 'base64').length);
assert.equal((await call(frame, 'notebook.openResultTarget', { token: target.token })).ok, true);
assert.deepEqual(opens, ['n1', 'biology-notebook-view']);
const previous = state.notebookEntries;
failFile = true;
assert.match((await call(frame, 'notebook.appendLinkedResult', { token: target.token, image })).error, /Disk full/);
assert.equal(state.notebookEntries, previous);
failFile = false;
failPersist = true;
assert.equal((await call(frame, 'notebook.appendLinkedResult', { token: target.token, text: 'lost' })).ok, false);
assert.equal(state.notebookEntries, previous);
assert.equal(refreshes, 2);
failPersist = false;

// A destination change during image I/O cannot redirect or commit the old result.
const started = new Promise(resolve => { fileStarted = resolve; });
const pending = call(frame, 'notebook.appendLinkedResult', { token: target.token, image });
await started;
bridge.queueNotebookFlow({ notebookEntryId: 'n2' });
resolveFile();
assert.equal((await pending).ok, false);
assert.equal(state.notebookEntries, previous);
fileStarted = null;
assert.equal((await call(frame, 'notebook.appendLinkedResult', { token: target.token, table })).ok, false);
const second = (await call(frame, 'notebook.getResultTarget')).result;
await Promise.all(['first', 'second'].map(text => call(frame, 'notebook.appendLinkedResult', { token: second.token, text })));
assert.equal(state.notebookEntries[1].result, 'Private notes\n\nfirst\n\nsecond');
state.notebookEntries = state.notebookEntries.filter(entry => entry.id !== 'n2');
assert.equal((await call(frame, 'notebook.appendLinkedResult', { token: second.token, table })).ok, false);
bridge.register(frame, plugin, origin);
assert.equal((await call(frame, 'notebook.appendLinkedResult', { token: second.token, table })).ok, false);

let saved = false, launched = false;
const actions = createLinkedWorkActions({ ensureEntry: async options => {
  assert.equal(options.save, true); saved = true; return { id: 'n1' };
}, onCreateLinkedFlow: payload => { assert.ok(saved); assert.equal(payload.notebookEntryId, 'n1'); launched = true; } });
await actions.onAddFlowClick();
assert.ok(launched);
bridge.disconnectLocale();
console.log('Notebook Flow results: selected-page isolation, tables/images, preservation, concurrent appends, rollback, retargeting, revocation, and save-before-launch passed.');
