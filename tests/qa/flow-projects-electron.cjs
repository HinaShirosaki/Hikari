// Run with: node node_modules/electron/cli.js tests/qa/flow-projects-electron.cjs
// Launches a disposable profile and the real plugin loader, without user data.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, dialog, session } = require('electron');
const { registerPluginIpc } = require('../../src/main/ipc/register-plugin-ipc');
const { inspectPluginFolder } = require('../../src/main/lib/inspect-plugin-folder');

const root = path.resolve(__dirname, '../..');
const folderPath = path.join(root, 'plugins/flow-cytometry');
const temporary = require('node:fs').mkdtempSync(path.join(os.tmpdir(), 'hikari-flow-qa-'));
app.setPath('userData', path.join(temporary, 'profile'));
app.setPath('sessionData', path.join(temporary, 'session'));
let win, registry;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, label) {
  for (let attempt = 0; attempt < 140; attempt++) {
    const value = await predicate();
    if (value) return value;
    await wait(50);
  }
  throw new Error('Timed out: ' + label);
}

async function run() {
  await app.whenReady();
  registry = registerPluginIpc({ app, ipcMain, session, dialog, fs });
  const plugin = await inspectPluginFolder({ fs, folderPath });
  assert.ok(plugin.ok, plugin.error);
  const appModule = file => pathToFileURL(path.join(root, 'src/renderer/app', file)).href;
  const csp = (await fs.readFile(path.join(root, 'index.html'), 'utf8')).match(/<meta http-equiv="Content-Security-Policy"[\s\S]*?>/)[0];
  await fs.mkdir(path.join(temporary, 'storage'));
  const hostPath = path.join(temporary, 'index.html');
  await fs.writeFile(hostPath, `<!doctype html><head>${csp}<link rel="stylesheet" href="host.css"></head><body>
    <header><button id="topbar-left-rail-toggle">Toggle rail</button>
      <div class="topbar-history-controls" role="group" aria-label="Undo and redo">
        <button id="global-undo-btn" aria-label="Undo" disabled>Undo</button>
        <button id="global-redo-btn" aria-label="Redo" disabled>Redo</button>
      </div>
    </header><main class="workspace-main"></main>
    <script type="module" src="host.mjs"></script></body>`);
  await fs.writeFile(path.join(temporary, 'host.css'), 'body{margin:0}.plugin-frame{width:100%;height:93vh;border:0}');
  await fs.writeFile(path.join(temporary, 'host.mjs'), `
    import { installPlugins } from '${appModule('plugin-loader.js')}';
    import { createPluginBridge } from '${appModule('plugin-bridge.js')}';
    import { getActivePluginLeftRailHeader } from '${appModule('plugin-left-rail-header.js')}';
    import { createPluginHistoryDelegate } from '${appModule('plugin-history.js')}';
    import { createUndoService } from '${pathToFileURL(path.join(root, 'src/renderer/services/undoService.js')).href}';
    import { SHARED_LEFT_RAIL_CHANGED_EVENT } from '${appModule('shared-left-rail.js')}';
    const state = { settings: { plugins: [${JSON.stringify({ ...plugin, path: folderPath, enabled: true })}] } };
    state.settings.storagePath = ${JSON.stringify(path.join(temporary, 'storage'))};
    state.settings.pluginStorage = JSON.parse(localStorage.getItem('flow-projects') || '{}');
    let historyService;
    const bridge = createPluginBridge({ state, windowObject: window,
      onFrameHistoryChanged: () => historyService?.syncButtons(), api: { ...hikariApi,
      writePluginFile(payload) {
        if (window.failProjectSave) return Promise.reject(new Error('Simulated disk failure'));
        return hikariApi.writePluginFile(payload);
      } },
      persist() { localStorage.setItem('flow-projects', JSON.stringify(state.settings.pluginStorage)); } });
    window.setAppearance = (mode, fontSize = 16) => {
      state.settings.appearance = { mode, fontSize };
      bridge.broadcastAppContext('appearance');
    };
    window.addEventListener(SHARED_LEFT_RAIL_CHANGED_EVENT, () => bridge.broadcastAppContext('layout'));
    const delegate = createPluginHistoryDelegate({ documentObject: document, windowObject: window, bridge,
      onChange: () => historyService?.syncButtons() });
    historyService = createUndoService({ state: {}, documentObject: document, windowObject: window, delegate });
    const [viewId] = installPlugins({ state, documentObject: document, appRegistry: [], bridge, api: hikariApi });
    document.body.dataset.activeView = viewId;
    document.getElementById('topbar-left-rail-toggle').addEventListener('click', () => {
      const rail = getActivePluginLeftRailHeader(window, document.querySelector('[data-plugin-id]'));
      rail?.setFolded(!rail.folded);
    });
  `);
  win = new BrowserWindow({ show: false, width: 1320, height: 920, webPreferences: {
    preload: path.join(root, 'src/main/preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false
  } });
  win.webContents.on('console-message', ({ level, message, sourceId }) => {
    if (level === 'error') console.error(sourceId, message);
  });
  await win.loadFile(hostPath);
  let frame = await until(() => win.webContents.mainFrame.frames.find(child => child.url.startsWith('http://127.0.0.1:')), 'plugin frame');
  const evaluate = source => frame.executeJavaScript(source, true);
  const host = source => win.webContents.executeJavaScript(source, true);
  const click = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
  const historyAvailable = direction => host(`!document.getElementById('global-${direction}-btn').disabled`);
  async function history(direction) {
    await until(() => historyAvailable(direction), 'header ' + direction + ' enabled');
    await host(`{
      const button = document.getElementById('global-${direction}-btn');
      button.focus();
      button.click();
    }`);
  }
  await until(() => evaluate("document.querySelectorAll('.axis-form').length === 3"), 'axis editors ready');
  assert.equal(await evaluate("document.querySelectorAll('#project-undo, #project-redo').length"), 0);
  await until(() => evaluate("document.querySelector('#toggle-rail').hidden"), 'Hikari header owns the rail toggle');
  for (const hidden of [true, false]) {
    await host("document.querySelector('#topbar-left-rail-toggle').click()");
    await until(() => evaluate(`document.querySelector('#file-rail').hidden === ${hidden}`), 'host controls the file rail');
  }
  for (const [theme, color] of [['night', 'rgb(19, 20, 23)'], ['miku', 'rgb(242, 250, 250)']]) {
    await host(`setAppearance('${theme}', 18)`);
    await until(() => evaluate(`getComputedStyle(document.body).backgroundColor === '${color}'`), theme + ' appearance synchronized');
  }
  assert.equal(await evaluate('getComputedStyle(document.documentElement).fontSize'), '18px');
  await host("setAppearance('day')");
  await until(() => evaluate('!document.body.classList.contains("theme-miku")'), 'day appearance restored');
  assert.ok(await evaluate("document.fonts.load('13px Inter').then(fonts => fonts.length > 0 && fonts[0].status === 'loaded')"));


  await until(() => evaluate("!document.getElementById('new-project').disabled"), 'project storage ready');
  const change = (selector, value) => evaluate(`{
    const input = document.querySelector(${JSON.stringify(selector)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }`);
  const saved = () => until(() => evaluate("document.getElementById('project-status').textContent === 'Saved'"), 'autosave committed');
  const ready = () => until(() => evaluate("!document.querySelector('[data-gate-tool=vertical]').disabled"), 'plot ready');
  await evaluate(`{
    const transfer = new DataTransfer();
    const csv = 'FSC-A,SSC-A,CD19\\n10,10,1\\n20,20,2\\n30,30,3\\n70,70,7\\n80,80,8\\n90,90,9';
    transfer.items.add(new File([csv], 'First.csv'));
    transfer.items.add(new File([csv], 'Second.csv'));
    Object.defineProperty(transfer.files[0], 'webkitRelativePath', { value: 'Panel/First.csv' });
    const input = document.getElementById('folder-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
  }`);
  await until(() => evaluate("document.querySelectorAll('.file-select').length === 2"), 'two sources imported');
  await ready();
  win.webContents.debugger.attach('1.3');
  async function gate(kind, x, y) {
    await evaluate(`document.querySelector('[data-gate-tool=${kind}]').click()`);
    const coordinates = await evaluate(`(() => {
      const box = document.getElementById('gate-overlay').getBoundingClientRect();
      return { x: box.x + box.width * ${x}, y: box.y + box.height * ${y} };
    })()`);
    const offset = await host("(() => { const box = document.querySelector('.plugin-frame').getBoundingClientRect(); return { x: box.x, y: box.y }; })()");
    for (const type of ['mousePressed', 'mouseReleased']) {
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type, x: offset.x + coordinates.x, y: offset.y + coordinates.y, button: 'left', clickCount: 1
      });
    }
  }
  await gate('vertical', .5, .5);
  await until(() => evaluate("document.querySelectorAll('.group-select:not(:disabled)').length === 4"), 'shared parent gate counted');
  const sampleRow = "document.querySelector('[aria-label=\"View First.csv\"]').closest('li')";
  await evaluate(`${sampleRow}.querySelector('[aria-label="View Gate 1 · Left"]').click()`);
  await ready();
  await gate('horizontal', .5, .86);
  await until(() => evaluate("document.querySelectorAll('.group-select:not(:disabled)').length === 8"), 'shared nested gates counted');
  win.webContents.debugger.detach();
  await click('edit-channel-names');
  await change('#channel-alias-list input[name=CD19]', 'B cells');
  await click('save-channel-aliases');
  await change('[data-axis=x] [name=min]', '0');
  await change('[data-axis=x] [name=max]', '100');
  await evaluate("document.querySelector('[data-axis=x]').requestSubmit()");
  await ready();
  await change('[data-axis=y] [name=scale]', 'asinh');
  await ready();
  await click('add-to-layout');
  await change('#layout-name', 'Review');
  await click('save-layout');
  assert.equal(await evaluate("document.querySelectorAll('.layout-card').length"), 1);
  const figureBefore = await evaluate("document.querySelector('.layout-card canvas').toDataURL()");
  await saved();
  console.log('Project autosave committed with layout snapshot');
  await host('window.failProjectSave = true');
  await change('#layout-columns', '3');
  await until(() => evaluate("document.getElementById('project-status').textContent.includes('Save failed.')"), 'failed save reported');
  assert.equal(await evaluate("document.getElementById('save-project').disabled"), false);
  await host('window.failProjectSave = false');
  await click('save-project');
  await saved();
  await history('undo');
  await until(() => evaluate("document.getElementById('layout-columns').value === '2'"), 'layout edit undone');
  await history('redo');
  await until(() => evaluate("document.getElementById('layout-columns').value === '3'"), 'layout edit redone');
  await until(() => historyAvailable('undo'), 'header undo restored');
  await click('layout-back');
  await ready();
  await evaluate(`${sampleRow}.querySelector('[aria-label="Manage gate for Gate 2 · Bottom"]').click()`);
  await click('remove-gate');
  await until(() => evaluate("document.querySelectorAll('.group-select:not(:disabled)').length === 4"), 'nested gate deleted');
  await evaluate("document.getElementById('file-title').focus()");
  await history('undo');
  await until(() => evaluate("document.querySelectorAll('.group-select:not(:disabled)').length === 8"), 'gate deletion undone');
  await until(() => historyAvailable('redo'), 'header redo restored');
  await saved();
  console.log('Gate and layout undo/redo passed through Hikari header');
  await click('show-statistics');
  await until(() => evaluate("document.querySelectorAll('#statistics-body tr').length === 10"), 'folder statistics ready');
  await change('#statistics-channel', '*');
  await until(() => evaluate("document.querySelectorAll('#statistics-body tr').length === 30"), 'all-channel statistics ready');
  await change('#statistics-channel', 'CD19');
  await until(() => evaluate("document.querySelectorAll('#statistics-body tr').length === 10"), 'marker statistics ready');
  const table = () => evaluate("[...document.querySelectorAll('#statistics-body tr')].map(row => [...row.cells].map(cell => cell.textContent))");
  const before = await table();
  const all = before.find(row => row[0] === 'First.csv' && row[1] === 'All events');
  assert.deepEqual(all.slice(2, 10), ['B cells · CD19', '6', '100', '100', '6', '0', '5', '5']);
  const nested = before.find(row => row[0] === 'First.csv' && row[1].endsWith('Gate 2 · Bottom'));
  assert.equal(nested[3], '1');
  assert.ok(Math.abs(Number(nested[4]) - 100 / 3) < .001);
  assert.ok(Math.abs(Number(nested[5]) - 100 / 6) < .001);
  win.setSize(1024, 760);
  await until(() => evaluate('innerWidth <= 1030'), 'statistics at narrower desktop width');
  assert.ok(await evaluate(`(() => {
    const dialog = document.getElementById('statistics-dialog').getBoundingClientRect();
    const toolbar = document.getElementById('project-toolbar');
    return dialog.left >= 0 && dialog.right <= innerWidth && toolbar.scrollWidth <= toolbar.clientWidth;
  })()`), 'statistics dialog and project toolbar fit the desktop');
  if (process.env.HIKARI_FLOW_PROJECTS_SCREENSHOT) {
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    await fs.writeFile(process.env.HIKARI_FLOW_PROJECTS_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
  }
  const exportPath = path.join(temporary, 'statistics.csv');
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: exportPath });
  await click('export-statistics');
  await until(async () => (await fs.readFile(exportPath, 'utf8').catch(() => '')).includes('Median intensity'), 'statistics CSV saved through Hikari');
  const csv = await fs.readFile(exportPath, 'utf8');
  assert.ok(csv.includes('33.333333333333336,16.666666666666668'));
  await click('close-statistics');
  console.log('Nested population statistics and CSV export passed');
  await click('save-project');
  await saved();
  const firstId = await evaluate("document.getElementById('project-select').value");
  await click('new-project');
  await change('#project-name', 'Second analysis');
  await evaluate("document.getElementById('project-form').requestSubmit()");
  await until(() => evaluate("document.querySelector('#project-select option:checked').textContent === 'Second analysis'"), 'second project created');
  await saved();
  assert.equal(await evaluate("document.querySelectorAll('.file-select').length"), 0);
  await change('#project-select', firstId);
  await until(() => evaluate("document.querySelectorAll('.group-select:not(:disabled)').length === 8"), 'original project reopened');
  await saved();
  assert.equal(await evaluate("document.querySelectorAll('.layout-select').length"), 1);
  await evaluate("document.querySelector('[aria-label=\"View layout Review\"]').click()");
  assert.equal(await evaluate("document.querySelector('.layout-card canvas').toDataURL()"), figureBefore);
  assert.equal(await evaluate("document.getElementById('layout-columns').value"), '3');
  assert.equal(await evaluate("document.querySelector('[data-axis=x] [name=min]').value"), '0');
  assert.equal(await evaluate("document.querySelector('[data-axis=x] [name=max]').value"), '100');
  assert.equal(await evaluate("document.querySelector('[data-axis=y] [name=scale]').value"), 'asinh');
  await click('save-project');
  await saved();
  await win.loadFile(hostPath);
  frame = await until(() => win.webContents.mainFrame.frames.find(child => child.url.startsWith('http://127.0.0.1:')), 'reloaded plugin frame');
  await until(() => evaluate("document.querySelectorAll('.group-select:not(:disabled)').length === 8 && document.getElementById('project-status').textContent === 'Saved'").catch(() => false), 'project restored after full reload');
  assert.equal(await evaluate("document.querySelectorAll('.file-select').length"), 2);
  assert.equal(await evaluate("document.getElementById('project-select').value"), firstId);
  await evaluate("document.querySelector('[aria-label=\"View layout Review\"]').click()");
  assert.equal(await evaluate("document.querySelector('.layout-card canvas').toDataURL()"), figureBefore);
  await click('layout-back');
  await ready();
  await click('show-statistics');
  await change('#statistics-channel', 'CD19');
  await until(() => evaluate("document.querySelectorAll('#statistics-body tr').length === 10"), 'restored statistics ready');
  assert.deepEqual(await table(), before);
  console.log('flow-projects-electron: ok (autosave, reopen, nested gates, layout images, undo/redo, exact statistics and CSV export)');
}

app.on('window-all-closed', () => {});
const timeout = setTimeout(() => { console.error('Project QA timed out'); app.exit(1); }, 90000);
run().then(() => 0, error => { console.error(error); return 1; }).then(async code => {
  clearTimeout(timeout);
  win?.destroy();
  await registry?.closeAll();
  await fs.rm(temporary, { recursive: true, force: true });
  app.exit(code);
});
