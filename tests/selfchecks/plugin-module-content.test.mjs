import test from 'node:test';
import assert from 'node:assert/strict';
import { validateModuleContent } from '../../src/renderer/app/plugin-bridge/module-content-model.js';
import { createPluginBridge } from '../../src/renderer/app/plugin-bridge.js';
import { releaseServerWorkspace } from '../../src/renderer/app/plugin-bridge/server-sync-verbs.js';
import { setServerProjectContext } from '../../src/renderer/lib/server-project-context.js';

const origin = 'http://127.0.0.1:41234';
const content = header => ({ module: 'notebook', header });
const button = { type: 'button', id: 'refresh', label: { en: 'Refresh', ja: '更新' }, variant: 'icon', icon: 'refresh', placement: 'toolbar' };
function fixture() {
  const sent = [], frame = { postMessage: (payload, targetOrigin) => sent.push({ ...payload, targetOrigin }) };
  const plugin = { id: 'server-sync', enabled: true, permissions: ['layout', 'server:sync'] };
  const state = { workflows: [{id:'w1',projectId:'p1',entries:[{id:'run1'}]}], settings: { storagePath: '/private/workspace' }, projects: [{ id: 'p1', name: 'Private project' }], notebookEntries: [{ id: 'n1', projectId: 'p1', result: 'secret notes' }] };
  const opened = [];
  const windowObject = { addEventListener() {}, setTimeout, clearTimeout, document: { body: { dataset: { activeView: 'biology-notebook-view' } } } };
  const bridge = createPluginBridge({ state, windowObject, getModules: () => ({ workflowManagement: { getSelection: () => ({workflowId:'w1',entryId:'run1',projectId:'p1',templateId:'t1',mode:'list'}), openProcess: id => opened.push(id) }, biologyNotebook: { getOpenEntryId: () => 'n1', openEntry: id => opened.push(id), openProjectDashboard: id => opened.push(id) } }) });
  bridge.register(frame, plugin, origin);
  function call(verb, params, from = origin) {
    bridge.handleMessage({ source: frame, origin: from, data: { hikari: 1, id: 'test', verb, params } });
    return sent.at(-1);
  }
  return { bridge, state, plugin, frame, sent, opened, call };
}
test('native content accepts localized widgets and snapshots declarations', () => {
  const input = content({ type: 'row', children: [{ type: 'identity', name: '<b>Literal member</b>', detail: 'Shared' }, button] });
  const result = validateModuleContent(input); input.header.children[1].label.en = 'Changed';
  assert.equal(result.header.children[1].label.en, 'Refresh');
  assert.equal(result.header.children[0].name, '<b>Literal member</b>');
});
test('native content rejects executable content, selectors and external images', () => {
  for (const header of [{ ...button, html: '<img onerror=alert(1)>' }, { ...button, style: 'position:fixed' }, { ...button, selector: 'body' },
    { ...button, icon: '<svg>' }, { ...button, icon: undefined }, { type: 'iframe', src: 'https://example.test' },
    { type: 'identity', name: 'Member', avatar: 'https://example.test/avatar.png' }, { type: 'identity', name: 'Member', avatar: 'data:image/svg+xml;base64,PHN2Zz4=' }]) {
    assert.throws(() => validateModuleContent(content(header)), /Invalid/);
  }
});
test('native content enforces limits and unique action IDs across all slots', () => {
  assert.throws(() => validateModuleContent({ ...content(button), rail: button }), /Invalid/);
  assert.throws(() => validateModuleContent(content({ type: 'row', children: [{ type: 'nativeTree' }, { type: 'nativeTree' }] })), /Invalid/);
  assert.throws(() => validateModuleContent(content({ type: 'text', text: 'a'.repeat(4001) })), /Invalid/);
  let deep = { type: 'text', text: 'Too deep' }; for (let i = 0; i < 10; i++) deep = { type: 'stack', children: [deep] };
  assert.throws(() => validateModuleContent(content(deep)), /Invalid/);
  const form = { type: 'form', id: 'f', instance: 'new', fields: [{ id: 'recipient', label: 'Recipient', value: '', maxLength: 100 }], submit: { id: 'save', label: 'Save' } };
  assert.doesNotThrow(() => validateModuleContent(content(form)));
  assert.throws(() => validateModuleContent(content({ ...form, fields: [...form.fields, ...form.fields] })), /Invalid/);
  assert.throws(() => validateModuleContent(content({ ...form, submit: { id: 'f', label: 'Save' } })), /Invalid/);
});
test('native module APIs require layout permission, a live enabled frame and its pinned origin', () => {
  const { call, plugin, bridge, frame, sent } = fixture();
  plugin.permissions = [];
  for (const verb of ['app.setModuleContent', 'app.readModuleContext', 'app.openModuleRecord']) assert.match(call(verb, { module: 'notebook' }).error, /layout/);
  plugin.permissions = ['layout']; plugin.enabled = false;
  assert.equal(call('app.readModuleContext', { module: 'notebook' }).ok, false);
  plugin.enabled = true; const before = sent.length;
  call('app.readModuleContext', { module: 'notebook' }, 'https://other.example');
  assert.equal(sent.length, before); // Navigation revokes the old document.
  call('app.readModuleContext', { module: 'notebook' }); assert.equal(sent.length, before);
  bridge.register(frame, plugin, origin);
  assert.equal(call('app.readModuleContext', { module: 'notebook' }).ok, true);
  bridge.unregister(frame); const unregistered = sent.length;
  call('app.readModuleContext', { module: 'notebook' }); assert.equal(sent.length, unregistered);
});
test('native context exposes selection without private paths or record contents', () => {
  const { call } = fixture(), result = call('app.readModuleContext', { module: 'notebook' }).result;
  assert.deepEqual(result.selection, { entryId: 'n1', projectId: 'p1' });
  assert.equal(JSON.stringify(result).includes('/private'), false);
  assert.equal(JSON.stringify(result).includes('secret notes'), false);
  assert.equal(call('app.readModuleContext', { module: 'unsupported' }).ok, false);
  assert.equal(call('app.readModuleContext', {module:'workflow'}).result.selection.workflowId,'w1');
});
test('native navigation opens only existing records in the current workspace', () => {
  const { call, opened } = fixture();
  assert.equal(call('app.openModuleRecord', { module: 'notebook', entryId: 'n1' }).ok, true);
  assert.equal(call('app.openModuleRecord', { module: 'notebook', projectId: 'p1' }).ok, true);
  assert.equal(call('app.openModuleRecord', { module: 'notebook', entryId: 'unknown' }).ok, false);
  assert.equal(call('app.openModuleRecord', { module: 'workflow', entryId: 'n1' }).ok, false);
  assert.equal(call('app.openModuleRecord', {module:'workflow',workflowId:'w1'}).ok,true);
  assert.equal(call('app.openModuleRecord', {module:'workflow',workflowId:'missing'}).ok,false);
  assert.deepEqual(opened, ['n1', 'p1','w1']);
});
test('server workspace metadata stays restricted to Server Sync and redacts paths', () => {
  const { call, state, plugin } = fixture();
  setServerProjectContext(state, { storagePath: state.settings.storagePath, homePath: '/secret/original', providerId: 'server-sync', key: 'server-project', projectId: 'p1', owner: { id: 'owner', name: 'Member' }, readOnly: true });
  const result = call('serverSync.workspaceContext', {}).result;
  assert.equal(result.context.key, 'server-project'); assert.equal(JSON.stringify(result).includes('/secret'), false);
  assert.equal(JSON.stringify(result).includes('/private'), false);
  plugin.id = 'another-plugin'; assert.equal(call('serverSync.workspaceContext', {}).ok, false);
});
test('provider cleanup restores only its own workspace', async () => {
  const { state } = fixture(), calls = [];
  const api = { serverSync: async value => { calls.push(value); return { ok: true }; } };
  setServerProjectContext(state, { storagePath: state.settings.storagePath, providerId: 'server-sync' });
  await releaseServerWorkspace(state, api, 'another-plugin'); assert.equal(calls.length, 0);
  await releaseServerWorkspace(state, api, 'server-sync'); assert.deepEqual(calls, [{ pluginId: 'server-sync', action: 'projectHome' }]);
});
