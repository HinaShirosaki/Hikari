import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { installPluginCreation } from '../../src/renderer/app/plugin-creation.js';
import { HIKARI_MCP_TOOL_CATALOG } from '../../src/renderer/modules/settings/mcp-tools-controller.js';

const require = createRequire(import.meta.url);
const { writeGeneratedPlugin, validatePluginSource } = require('../../src/main/core/services/plugin-creation-files.js');
const { createPluginCreationService } = require('../../src/main/core/services/plugin-creation-service.js');
const { createMainMcpService } = require('../../src/main/core/services/create-mcp-service.js');
const { getPluginAuthoringGuide } = require('../../src/main/lib/plugin-authoring/guide.js');
const { getDirectMcpToolDefinitions, createDirectMcpToolRouter } = require('../../src/main/agent/mcp-contract/direct-tools/index.js');
const { PLUGIN_CREATE_MCP_TOOL } = require('../../src/main/agent/mcp-contract/direct-tools/plugin-create.js');
const { buildHikariToolRoutingInstructionLines } = require('../../src/main/agent/mcp-contract/tool-routing.js');
const { PLUGINS } = require('../../src/shared/ipc/channels.js');
const source = (changes = {}) => ({ action: 'create', request_id: 'create-1', ...structuredClone(getPluginAuthoringGuide().example), ...changes });

test('plugin creation is discoverable, switchable and unavailable to background suggestions', async () => {
  assert.deepEqual(getDirectMcpToolDefinitions().find(x => x.name === 'plugin_create'), PLUGIN_CREATE_MCP_TOOL);
  assert(HIKARI_MCP_TOOL_CATALOG.some(x => x.name === 'plugin_create'));
  assert(buildHikariToolRoutingInstructionLines().some(line => line.includes('`plugin_create`')));
  const disabled = { settings: { agent: { disabledMcpToolNames: ['plugin_create'] } } };
  assert(!getDirectMcpToolDefinitions(disabled).some(x => x.name === 'plugin_create'));
  const background = { projectId: 'p', snapshot: { scheduled_task: { id: 'task', task_type: 'notebook_suggestion', deny_paper_download: true } } };
  assert(!getDirectMcpToolDefinitions(background).some(x => x.name === 'plugin_create'));
  const router = createDirectMcpToolRouter({ runTool: () => { throw new Error('Must not execute'); } });
  assert.equal((await router.callTool('plugin_create', { action: 'guide' }, disabled)).status, 'disabled');
  assert.equal((await router.callTool('plugin_create', { action: 'guide' }, background)).status, 'rejected');
  const contract = require('../../docs/agent/mcp-contract/mcp-contract.json');
  assert.deepEqual(contract.mcp.tools.find(x => x.name === 'plugin_create'), PLUGIN_CREATE_MCP_TOOL);
});

test('generated folders use the ordinary inspector and canonical bridge client', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-plugin-create-'));
  try {
    const input = source();
    const plugin = await writeGeneratedPlugin({ input, root });
    assert.equal(plugin.ok, true);
    assert.equal(path.basename(plugin.path), input.manifest.id);
    assert.equal(plugin.path, path.join(root, input.manifest.id), 'The plugin uses its own named folder');
    assert.equal(await fs.readFile(path.join(plugin.path, 'main.js'), 'utf8'), input.files[1].content);
    assert.equal(await fs.readFile(path.join(plugin.path, 'hikari.js'), 'utf8'), await fs.readFile(new URL('../../examples/plugins/notebook-results/hikari.js', import.meta.url), 'utf8'));
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(plugin.path, 'plugin.json'), 'utf8')), input.manifest);
    await assert.rejects(writeGeneratedPlugin({ input, root }), /already exists/);
    assert.equal(await fs.readFile(path.join(plugin.path, 'main.js'), 'utf8'), input.files[1].content, 'A collision preserves the original plugin');
    const before = await fs.readdir(root);
    await assert.rejects(writeGeneratedPlugin({ input: source({ manifest: { ...input.manifest, id: 'generated-invalid-plugin', permissions: ['unknown'] } }), root }), /Unknown permission/);
    assert.deepEqual(await fs.readdir(root), before, 'invalid creations leave no partial folder');
    for (const id of ['gel', 'scientific-illustration', 'server-sync', 'flow-cytometry', 'generated']) {
      assert.throws(() => validatePluginSource(source({ manifest: { ...input.manifest, id } })), /generated-/, id);
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('source rejects traversal, collisions, nontext files, malformed manifests and byte overflow', () => {
  for (const filePath of ['../escape.js', '/escape.js', 'C:/escape.js', 'sub/../../escape.js', 'sub\\escape.js', 'sub//escape.js', '.hidden.js', 'bad.exe', 'PLUGIN.JSON', 'hikari.js']) {
    assert.throws(() => validatePluginSource(source({ files: [...source().files, { path: filePath, content: 'test' }] })), undefined, filePath);
  }
  for (const input of [
    source({ files: [{ path: 'main.js', content: 'hello' }] }),
    source({ files: [...source().files, { path: 'MAIN.js', content: '' }] }),
    source({ files: [{ path: 'index.html', content: '\0' }] }),
    source({ files: [{ path: 'index.html', content: '💡'.repeat(600000) }] }),
    source({ manifest: { ...source().manifest, embed: 'https://example.org' } }),
    source({ request_id: '../escape' }), source({ manifest: { ...source().manifest, id: 'figura' } }),
    source({ manifest: { ...source().manifest, id: '../../escape' } }),
    { action: 'create' }
  ]) assert.throws(() => validatePluginSource(input));
});

function rendererHarness({ state = { settings: { plugins: [] } }, persist = () => {}, onChanged } = {}) {
  let handler;
  const responses = [];
  installPluginCreation({ state, persist, onChanged, api: {
    onPluginCreationRequest: listener => { handler = listener; },
    respondToPluginCreationRequest: response => responses.push(response)
  } });
  return { state, responses, request: plugin => handler({ id: 'r', deadline: Date.now() + 1000, plugin }), handler };
}
const inspected = { ok: true, id: 'custom-calculator', name: 'Calculator', path: '/managed/custom-calculator', entryUrl: 'file:///managed/custom-calculator/index.html', permissions: [] };

test('registration preserves existing plugins, is idempotent and requires review for host access', async () => {
  let saves = 0;
  const harness = rendererHarness({ persist: () => { saves++; } });
  await harness.request(inspected);
  assert.equal(harness.responses.at(-1).result.enabled, true);
  await harness.request(inspected);
  assert.equal(saves, 1);
  await harness.request({ ...inspected, path: '/other/path' });
  assert.equal(harness.responses.at(-1).result.ok, false);
  assert.equal(harness.state.settings.plugins.length, 1);
  await harness.request({ ...inspected, id: 'remembering-calculator', permissions: ['storage'] });
  const result = harness.responses.at(-1).result;
  assert.equal(result.installed, true);
  assert.equal(result.enabled, false);
  assert.equal(result.host_access_review_required, true);
  assert.equal(result.reload_required, true);
  assert.equal(harness.state.settings.plugins[1].enabled, false);
  await harness.handler({ id: 'expired', deadline: 1, plugin: { ...inspected, id: 'expired' } });
  assert.equal(harness.state.settings.plugins.length, 2);
});

test('registration rolls back both throwing and resolved save failures', async () => {
  for (const failure of [() => { throw new Error('Disk full'); }, () => ({ ok: false, error: 'Disk full' })]) {
    const plugins = [{ id: 'existing', path: '/existing' }];
    const harness = rendererHarness({ state: { settings: { plugins } }, persist: failure });
    await harness.request(inspected);
    assert.equal(harness.responses[0].result.ok, false);
    assert.match(harness.responses[0].result.error, /Disk full/);
    assert.equal(harness.state.settings.plugins, plugins);
  }
});

test('MCP main service routes creation through acknowledged renderer persistence and deduplicates retries', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-plugin-mcp-'));
  const ipcMain = new EventEmitter();
  const sender = { mainFrame: {}, isDestroyed: () => false };
  let handler, runAppTool, saves = 0;
  const state = { settings: { plugins: [] } };
  installPluginCreation({ state, persist: () => { saves++; }, api: {
    onPluginCreationRequest: listener => { handler = listener; },
    respondToPluginCreationRequest: response => ipcMain.emit(PLUGINS.CREATION_RESPONSE, { sender, senderFrame: sender.mainFrame }, response)
  } });
  sender.send = (channel, request) => { assert.equal(channel, PLUGINS.CREATION_REQUEST); void handler(request); };
  const service = createMainMcpService({ ipcMain, getMainWindow: () => ({ webContents: sender }), getStorageRoot: () => root,
    createMcpHost: options => { runAppTool = options.runTool; return { close: async () => {} }; } });
  const router = createDirectMcpToolRouter({ runTool: runAppTool });
  try {
    assert.equal((await router.callTool('plugin_create', { action: 'guide' })).output.status, 'guide');
    const input = source();
    const [a, b] = await Promise.all([router.callTool('plugin_create', input), router.callTool('plugin_create', input)]);
    assert.equal(a.ok, true);
    assert.deepEqual(a, b);
    assert.equal(a.output.source_created, true);
    assert.equal(a.output.source_path, path.join(root, 'Generated Plugin', input.manifest.id));
    assert.equal(a.output.functionally_tested, false);
    assert.equal(a.output.installed, true);
    assert.equal(saves, 1);
    assert.equal(state.settings.plugins.length, 1);
    assert.deepEqual(await router.callTool('plugin_create', input), a);
    assert.equal((await router.callTool('plugin_create', { ...input, files: [{ path: 'index.html', content: '<p>Changed</p>' }] })).output.status, 'conflict');
    await service.stop();
    assert.equal(ipcMain.listenerCount(PLUGINS.CREATION_RESPONSE), 0);
  } finally { await service.stop(); await fs.rm(root, { recursive: true, force: true }); }
});

test('forged acknowledgements cannot install; timeout retains source for an identical retry', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-plugin-ack-'));
  const ipcMain = new EventEmitter();
  let answer;
  const sender = { mainFrame: {}, isDestroyed: () => false, send: (_channel, request) => {
    answer = () => ipcMain.emit(PLUGINS.CREATION_RESPONSE, { sender, senderFrame: sender.mainFrame }, { id: request.id, result: { ok: true, installed: true } });
    ipcMain.emit(PLUGINS.CREATION_RESPONSE, { sender, senderFrame: {} }, { id: request.id, result: { ok: true } });
    ipcMain.emit(PLUGINS.CREATION_RESPONSE, { sender: {}, senderFrame: sender.mainFrame }, { id: request.id, result: { ok: true } });
  } };
  const service = createPluginCreationService({ ipcMain, getMainWindow: () => ({ webContents: sender }), getStorageRoot: () => root, timeoutMs: 20 });
  try {
    const result = await service.run(source());
    assert.equal(result.status, 'acknowledgement_timeout');
    assert.equal(result.source_created, true);
    const retry = service.run(source());
    answer();
    const installed = await retry;
    assert.equal(installed.ok, true);
    assert.equal(installed.source_path, result.source_path);
    assert.deepEqual(await fs.readdir(path.join(root, 'Generated Plugin')), [source().manifest.id]);
  } finally { service.close(); await fs.rm(root, { recursive: true, force: true }); }
});

test('creation follows the current designated root and refuses a missing or relative root', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-plugin-root-'));
  const ipcMain = new EventEmitter();
  let selectedRoot = '';
  const sender = { mainFrame: {}, isDestroyed: () => false,
    send: (_channel, request) => ipcMain.emit(PLUGINS.CREATION_RESPONSE,
      { sender, senderFrame: sender.mainFrame }, { id: request.id, result: { ok: true, installed: true } }) };
  const service = createPluginCreationService({ ipcMain, getMainWindow: () => ({ webContents: sender }), getStorageRoot: () => selectedRoot });
  try {
    assert.equal((await service.run(source())).status, 'storage_root_required');
    selectedRoot = 'relative/root';
    assert.equal((await service.run(source())).status, 'storage_root_required');
    assert.deepEqual(await fs.readdir(temp), []);
    selectedRoot = path.join(temp, 'TestData3');
    const first = await service.run(source());
    assert.equal(first.source_path, path.join(selectedRoot, 'Generated Plugin', source().manifest.id));
    assert.equal(first.ok, true);
    assert.deepEqual(await service.run(source()), first, 'Retries keep the same folder in this root');
    selectedRoot = path.join(temp, 'TestData4');
    const second = await service.run(source());
    assert.equal(second.source_path, path.join(selectedRoot, 'Generated Plugin', source().manifest.id));
    assert.notEqual(second.source_path, first.source_path, 'A changed root never returns an older-root cache entry');
    assert.equal(second.ok, true);
    assert.equal(await fs.readFile(path.join(first.source_path, 'main.js'), 'utf8'), source().files[1].content);
  } finally { service.close(); await fs.rm(temp, { recursive: true, force: true }); }
});
