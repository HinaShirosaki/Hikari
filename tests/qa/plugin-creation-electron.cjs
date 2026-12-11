// Run: node node_modules/electron/cli.js tests/qa/plugin-creation-electron.cjs
// MCP SDK -> authenticated app host -> real IPC -> Settings persistence ->
// app reload -> sandboxed generated plugin and canonical host client.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, session, dialog } = require('electron');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
const { createMainMcpService } = require('../../src/main/core/services/create-mcp-service.js');
const { createAgentMcpStdioServer } = require('../../src/main/agent/mcp-contract/stdio-server.js');
const { createAgentMcpGateway } = require('../../src/main/agent/mcp-contract/gateway.js');
const { createAgentMcpHostToolRunner } = require('../../src/main/agent/mcp-contract/host-client.js');
const { registerPluginIpc } = require('../../src/main/ipc/register-plugin-ipc.js');

const root = path.resolve(__dirname, '../..');
const temp = fsSync.mkdtempSync(path.join(os.tmpdir(), 'hikari-plugin-creation-electron-'));
app.setPath('userData', path.join(temp, 'profile'));
app.setPath('sessionData', path.join(temp, 'session'));
app.disableHardwareAcceleration();
let win, mcp, servers, server, client;
let checks = 0;
const check = (value, message) => { assert.ok(value, message); checks++; };
const url = file => pathToFileURL(path.join(root, file)).href;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function run() {
  await app.whenReady();
  servers = registerPluginIpc({ app, ipcMain, session, dialog, fs });
  const designatedRoot = path.join(temp, 'TestData3');
  mcp = createMainMcpService({ ipcMain, getMainWindow: () => win,
    getStorageRoot: () => designatedRoot, isReservedPluginId: id => id === 'gel', processObject: { env: {} } });
  await fs.writeFile(path.join(temp, 'preload.cjs'), `
    const { contextBridge, ipcRenderer } = require('electron');
    const { createPluginApi } = require(${JSON.stringify(path.join(root, 'src/main/preload/api/plugin-api.js'))});
    contextBridge.exposeInMainWorld('hikariApi', createPluginApi(ipcRenderer));
  `);
  const settings = await fs.readFile(path.join(root, 'ui/html/views/setting-view.html'), 'utf8');
  await fs.writeFile(path.join(temp, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${url('styles.css')}"></head><body>
    <div class="workspace-main">${settings.replace('class="view"', 'class="view is-active"')}</div>
    <script type="module" src="host.mjs"></script></body></html>`);
  await fs.writeFile(path.join(temp, 'host.mjs'), `
    import { normalizeState } from ${JSON.stringify(url('src/renderer/modules/app-state/state-normalizer.js'))};
    import { settingsManifest } from ${JSON.stringify(url('src/renderer/module-manifests/settings.js'))};
    import { installPluginCreation } from ${JSON.stringify(url('src/renderer/app/plugin-creation.js'))};
    import { installPlugins } from ${JSON.stringify(url('src/renderer/app/plugin-loader.js'))};
    import { createPluginBridge } from ${JSON.stringify(url('src/renderer/app/plugin-bridge.js'))};
    window.qaState = normalizeState(JSON.parse(localStorage.getItem('state') || '{}'));
    qaState.settings.plugins = qaState.settings.plugins.filter(p => !p.bundled);
    const persist = () => localStorage.setItem('state', JSON.stringify(qaState));
    window.qaSettings = settingsManifest.init(settingsManifest.createOptions({ state:qaState, persist,
      onReloadRequested:()=>location.reload(), rendererServices:{inventory:{}}, rootDocument:document, windowObject:window }));
    qaSettings.renderForms(); document.querySelector('[data-settings-target="plugins"]').click();
    installPluginCreation({api:hikariApi,state:qaState,persist,onChanged:()=>qaSettings.renderForms()});
    const bridge = createPluginBridge({state:qaState,windowObject:window,persist});
    installPlugins({state:qaState,documentObject:document,appRegistry:[],bridge,api:hikariApi});
    window.qaReady = true;
  `);
  win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: {
    contextIsolation: true, nodeIntegration: false, sandbox: false, preload: path.join(temp, 'preload.cjs')
  } });
  const errors = [];
  win.webContents.on('console-message', (_event, details) => { if (details.level === 'error') errors.push(details.message); });
  const evaluate = code => win.webContents.executeJavaScript(code, true);
  const waitFor = async code => {
    for (let i = 0; i < 150; i++) { if (await evaluate(code)) return; await pause(20); }
    throw new Error(`Timed out: ${code}\n${errors.join('\n')}`);
  };
  await win.loadFile(path.join(temp, 'index.html'));
  await waitFor('window.qaReady');
  check(await evaluate(`document.querySelector('[data-i18n="settings.plugins.description"]')?.textContent.includes('agent')`), 'Settings explains agent creation');
  await mcp.initialize();
  const runTool = createAgentMcpHostToolRunner({ hostUrl: mcp.mcpHost.getHostUrl(), token: mcp.mcpHost.getToken() });
  server = createAgentMcpStdioServer({ env: {}, gateway: createAgentMcpGateway({ runTool }) });
  client = new Client({ name: 'plugin-creation-qa', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  check((await client.listTools()).tools.some(tool => tool.name === 'plugin_create'), 'MCP advertises plugin creation');
  const call = async input => {
    const response = await client.callTool({ name: 'plugin_create', arguments: input });
    assert.equal(response.isError, false, JSON.stringify(response.structuredContent));
    return response.structuredContent.output;
  };
  const guide = await call({ action: 'guide' });
  check(guide.status === 'guide' && guide.host_api['storage.get'], 'MCP returns the authoring contract');
  const input = { action: 'create', request_id: 'calculator-qa', ...guide.example,
    manifest: { ...guide.example.manifest, tool: false } };
  const created = await call(input);
  check(created.installed && created.enabled && created.reload_required && created.source_created, 'Source and Settings registration complete before success');
  check(created.source_path === path.join(designatedRoot, 'Generated Plugin', input.manifest.id), 'Plugin source lives in its named folder under the designated root');
  check(await evaluate(`qaState.settings.plugins[0].path === ${JSON.stringify(path.join(designatedRoot, 'Generated Plugin', input.manifest.id))}`), 'Settings stores the designated-root plugin path');
  check(created.functionally_tested === false, 'Creation does not claim functional testing');
  check(await evaluate('qaState.settings.plugins.length === 1 && document.querySelectorAll("[data-plugin-toggle]").length === 1'), 'Created plugin appears immediately in Settings');
  check(await evaluate('document.querySelectorAll(".plugin-frame").length === 0'), 'Creation leaves the active app unchanged until reload');
  const repeated = await call(input);
  check(repeated.source_path === created.source_path && await evaluate('qaState.settings.plugins.length === 1'), 'An identical MCP retry does not duplicate the plugin');

  const storageInput = { ...input, request_id: 'storage-qa', manifest: { ...input.manifest, id: 'generated-remembering-calculator', name: 'Remembering Calculator', permissions: ['storage'] } };
  const storageCreated = await call(storageInput);
  check(storageCreated.installed && !storageCreated.enabled && storageCreated.host_access_review_required, 'Host access waits for user review');
  await evaluate('document.getElementById("setting-plugins-reload-btn").click()');
  await waitFor('window.qaReady && document.querySelectorAll(".plugin-frame").length === 1');
  check(await evaluate('qaState.settings.plugins.length === 2'), 'Plugin registration survives reload');
  await waitFor('document.querySelector(".plugin-frame")?.src.startsWith("http://127.0.0.1:")');
  let calculatorFrame;
  for (let i = 0; i < 100; i++) {
    calculatorFrame = win.webContents.mainFrame.frames.find(frame => frame.url.startsWith('http://127.0.0.1:'));
    if (calculatorFrame && await calculatorFrame.executeJavaScript('Boolean(document.getElementById("calculate"))')) break;
    await pause(20);
  }
  check(await calculatorFrame.executeJavaScript(`document.getElementById('value').value='7'; document.getElementById('calculate').click(); document.getElementById('result').textContent==='49'`), 'Generated calculator runs its requested interaction');
  check(await calculatorFrame.executeJavaScript(`document.getElementById('value').value=''; document.getElementById('calculate').click(); document.getElementById('result').textContent==='Enter a finite number.'`), 'Generated calculator validates empty input');
  check(await calculatorFrame.executeJavaScript(`window.HikariPlugin.hikari.call('app.info').then(info => info.pluginId==='generated-custom-calculator')`), 'Supplied client talks to the real plugin bridge');
  check(await calculatorFrame.executeJavaScript(`window.HikariPlugin.hikari.call('storage.set',{value:5}).then(()=>false,()=>true)`), 'Permission-free plugin cannot write host storage');
  await evaluate(`{ const toggle=document.querySelector('[data-plugin-id="generated-remembering-calculator"][data-plugin-toggle]'); toggle.click(); document.getElementById('setting-plugins-reload-btn').click(); }`);
  await waitFor('window.qaReady && document.querySelectorAll(".plugin-frame").length === 2');
  await waitFor('Array.from(document.querySelectorAll(".plugin-frame")).every(frame => frame.src.startsWith("http://127.0.0.1:"))');
  let storageFrame;
  for (let i = 0; i < 100; i++) {
    for (const frame of win.webContents.mainFrame.frames.filter(frame => frame.url.startsWith('http://127.0.0.1:'))) {
      if (await frame.executeJavaScript('Boolean(window.HikariPlugin)')) {
        const id = await frame.executeJavaScript("window.HikariPlugin.hikari.call('app.info').then(info=>info.pluginId)");
        if (id === 'generated-remembering-calculator') storageFrame = frame;
      }
    }
    if (storageFrame) break;
    await pause(20);
  }
  check(Boolean(storageFrame), 'User-enabled plugin boots after reload');
  check(await storageFrame.executeJavaScript(`(async()=>{ const h=window.HikariPlugin.hikari; await h.call('storage.set',{value:{lastInput:7}}); const {value}=await h.call('storage.get'); return value.lastInput===7; })()`), 'Reviewed storage permission supports real persisted host data');
  const artifactDir = path.join(root, 'artifacts', 'plugin-creation');
  await fs.mkdir(artifactDir, { recursive: true });
  await fs.writeFile(path.join(artifactDir, 'settings.png'), (await win.webContents.capturePage()).toPNG());
  check(errors.length === 0, errors.join('\n'));
  await fs.writeFile(path.join(artifactDir, 'electron-report.json'), JSON.stringify({ checks, mcp: 'SDK plus authenticated HTTP app host', renderer: 'Electron IPC, Settings, reload, plugin sandbox', generated_code: 'calculator interaction and input validation', host_permissions: 'reviewed storage plus denial without grant', errors }, null, 2));
  console.log(`Plugin creation Electron QA passed: ${checks} checks.`);
}

run().then(() => finish(0), error => { console.error(error); return finish(1); });
async function finish(code) {
  await client?.close();
  await server?.close();
  await mcp?.stop();
  servers?.closeAll();
  win?.destroy();
  await fs.rm(temp, { recursive: true, force: true });
  app.exit(code);
}
