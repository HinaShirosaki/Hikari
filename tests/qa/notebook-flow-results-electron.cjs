// Real Notebook toolbox, Flow plugin, worker, image storage, and page reload.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, dialog, session } = require('electron');
const { registerPluginIpc } = require('../../src/main/ipc/register-plugin-ipc');
const { inspectPluginFolder } = require('../../src/main/lib/inspect-plugin-folder');
const { createStorageFileHelpers } = require('../../src/main/ipc/register-data-ipc/storage-files');
const { STORAGE } = require('../../src/shared/ipc/channels');
const root = path.resolve(__dirname, '../..');
const temporary = require('node:fs').mkdtempSync(path.join(os.tmpdir(), 'hikari-notebook-flow-'));
const storagePath = path.join(temporary, 'storage');
const artifacts = path.join(root, 'artifacts/notebook-flow-results');
app.setPath('userData', path.join(temporary, 'profile'));
app.setPath('sessionData', path.join(temporary, 'session'));
let win, registry;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, label) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const value = await predicate();
    if (value) return value;
    await wait(50);
  }
  throw new Error('Timed out: ' + label);
}
async function run() {
  await app.whenReady();
  await fs.mkdir(storagePath);
  await fs.mkdir(artifacts, { recursive: true });
  registry = registerPluginIpc({ app, ipcMain, session, dialog, fs });
  const files = createStorageFileHelpers({ fs, cleanText: value => String(value || '').trim(), getStorageRoot: () => storagePath });
  ipcMain.handle(STORAGE.STORE_IMPORTED_FILE, async (_event, payload) => {
    if (global.failImageSave) return { ok: false, error: 'QA simulated disk failure' };
    try { return { ok: true, ...await files.storeImportedFile(payload) }; }
    catch (error) { return { ok: false, error: error.message }; }
  });
  ipcMain.handle(STORAGE.ENSURE_DIRECTORY, async (_event, { path: folder }) => {
    assert.ok(folder.startsWith(storagePath));
    await fs.mkdir(folder, { recursive: true }); return { ok: true };
  });
  ipcMain.handle(STORAGE.READ_FILE_BASE64, async (_event, { path: file }) => {
    assert.ok(file.startsWith(storagePath));
    return { ok: true, dataBase64: (await fs.readFile(file)).toString('base64') };
  });
  const folderPath = path.join(root, 'plugins/flow-cytometry');
  const plugin = await inspectPluginFolder({ fs, folderPath });
  assert.ok(plugin.ok, plugin.error);
  const url = file => pathToFileURL(path.join(root, file)).href;
  const hostPath = path.join(temporary, 'index.html');
  const markup = await fs.readFile(path.join(root, 'ui/html/views/biology-notebook-view.html'), 'utf8');
  await fs.writeFile(hostPath, `<!doctype html><head><meta charset="utf-8">
    <link rel="stylesheet" href="${url('styles.css')}">
    <link rel="stylesheet" href="${url('vendor/tabulator/tabulator.min.css')}">
    <script src="${url('vendor/tabulator/tabulator.min.js')}"></script>
    <script src="${url('vendor/jspdf.umd.min.js')}"></script>
    <style>body{display:block}.workspace-main{display:block;padding:0}.view{height:100vh}.plugin-frame{width:100%;height:100%;border:0}</style>
    </head><body class="theme-day"><button id="topbar-left-rail-toggle" hidden>Toggle</button>
    <main class="workspace-main">${markup}</main><script type="module" src="host.mjs"></script></body>`);
  await fs.writeFile(path.join(temporary, 'host.mjs'), `
    import { installPlugins } from '${url('src/renderer/app/plugin-loader.js')}';
    import { createPluginBridge } from '${url('src/renderer/app/plugin-bridge.js')}';
    import { initLabNotebook } from '${url('src/renderer/modules/biology-notebook/index.js')}';
    import { createAnalysisService } from '${url('src/renderer/services/analysisService.js')}';
    import { defaultState } from '${url('src/renderer/modules/app-state/index.js')}';
    const protocol = { id: 'protocol', name: 'Flow staining', steps: [{ text: 'Stain cells and collect events.', placeholders: [] }] };
    window.state = JSON.parse(localStorage.getItem('flow-notebook') || 'null') || Object.assign(structuredClone(defaultState), {
      projects: [{ id: 'project', name: 'Flow study' }], protocols: [protocol],
      notebookEntries: [{ id: 'page', notebookType: 'biology', projectId: 'project', projectName: 'Flow study',
        protocolId: 'protocol', protocolName: protocol.name, protocolSnapshot: protocol, experimentName: 'CD19 results',
        experimentNameSource: 'user', result: 'Original notes', values: {}, resultFiles: [], resultFileRecords: [],
        notebookState: 'executed', updatedAt: '2026-11-30T12:00:00Z' }]
    });
    state.settings.storagePath = ${JSON.stringify(storagePath)};
    state.settings.plugins = [${JSON.stringify({ ...plugin, path: folderPath, enabled: true })}];
    const persist = () => localStorage.setItem('flow-notebook', JSON.stringify(state));
    const showView = id => {
      document.querySelectorAll('.view').forEach(view => view.classList.toggle('is-active', view.id === id));
      document.body.dataset.activeView = id;
    };
    window.bridge = createPluginBridge({ state, persist, windowObject: window, api: hikariApi,
      getModules: () => ({ biologyNotebook: window.notebook }), showView,
      onNotebookEntriesChanged: () => window.notebook?.renderEntries() });
    const analysis = createAnalysisService({ get: key => ({ pluginBridge: bridge, showView })[key] });
    window.notebook = initLabNotebook({ state, persist, createId: () => crypto.randomUUID(),
      safeText: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
      onNotebookEntriesChanged() {}, onProjectsChanged() {}, onCreateLinkedFlow: analysis.openFlowForNotebook });
    installPlugins({ state, documentObject: document, appRegistry: [], bridge, api: hikariApi });
    showView('biology-notebook-view');
    notebook.renderProjectOptions();
    notebook.renderProtocolOptions('protocol');
    notebook.openEntry('page');
    window.ready = true;
  `);
  win = new BrowserWindow({ show: false, width: 1320, height: 940, webPreferences: {
    preload: path.join(root, 'src/main/preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false
  } });
  const errors = [];
  win.webContents.on('console-message', ({ level, message }) => { if (level === 'error') errors.push(message); });
  const host = source => win.webContents.executeJavaScript(source, true);
  await win.loadFile(hostPath);
  await until(() => host('window.ready'), 'notebook ready');
  let frame = await until(() => win.webContents.mainFrame.frames.find(child => child.url.startsWith('http://127.0.0.1:')), 'Flow frame');
  const flow = source => frame.executeJavaScript(source, true);
  const click = id => flow(`document.getElementById(${JSON.stringify(id)}).click()`);
  const change = (id, value) => flow(`{const input=document.getElementById(${JSON.stringify(id)});input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('change',{bubbles:true}));}`);
  await until(() => flow("document.querySelectorAll('.axis-form').length === 3"), 'Flow initialized');
  assert.equal(await flow("document.querySelector('#notebook-results').hidden"), true);
  await host(`{
    const notes = document.getElementById('biology-notebook-result');
    notes.value = 'Original notes plus an unsaved edit'; notes.dispatchEvent(new Event('input', {bubbles:true}));
    document.getElementById('biology-notebook-tool-fold-toggle').click();
  }`);
  await host('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  await fs.writeFile(path.join(artifacts, 'notebook-tool.png'), (await win.webContents.capturePage()).toPNG());
  await host("document.getElementById('biology-notebook-add-flow-btn').click()");
  await until(() => host("document.body.dataset.activeView === 'plugin-flow-cytometry-view'"), 'tool opens Flow').catch(async error => {
    console.error(await host("({active:document.body.dataset.activeView,entry:state.notebookEntries[0],text:document.body.innerText.slice(-2500)})")); throw error;
  });
  await until(() => flow("!document.querySelector('#notebook-results').hidden"), 'selected notebook destination received');
  await fs.writeFile(path.join(artifacts, 'flow-destination.png'), (await win.webContents.capturePage()).toPNG());
  assert.equal(await host('state.notebookEntries[0].result'), 'Original notes plus an unsaved edit');
  assert.match(await flow("document.querySelector('#notebook-result-target').textContent"), /CD19 results/);
  assert.equal(await flow("document.querySelector('#add-notebook-plot').disabled"), true);
  await flow(`{
    const transfer = new DataTransfer();
    const csv = 'FSC-A,SSC-A,CD19\\n10,10,1\\n20,20,2\\n30,30,3\\n70,70,7\\n80,80,8\\n90,90,9';
    transfer.items.add(new File([csv], 'Cells.csv'));
    Object.defineProperty(transfer.files[0], 'webkitRelativePath', {value:'Panel/Cells.csv'});
    const input = document.getElementById('folder-input');input.files=transfer.files;input.dispatchEvent(new Event('change'));
  }`);
  await until(() => flow("!document.querySelector('#add-notebook-plot').disabled"), 'plot ready to insert');
  global.failImageSave = true;
  await click('add-notebook-plot');
  await until(() => flow("document.querySelector('#notebook-result-status').textContent.includes('QA simulated disk failure')"), 'failed image write shown');
  assert.equal(await host('state.notebookEntries[0].resultFileRecords.length'), 0);
  global.failImageSave = false;
  await click('add-notebook-plot');
  await until(() => host('state.notebookEntries[0].resultFileRecords.length === 1'), 'density image attached');
  const firstImage = await host('state.notebookEntries[0].resultFileRecords[0]');
  const bytes = await fs.readFile(firstImage.path);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.ok(bytes.length > 10000, 'the captured plot contains rendered pixels');
  await fs.writeFile(path.join(artifacts, 'density.png'), bytes);
  await click('show-histogram');
  await until(() => flow("!document.querySelector('#add-notebook-plot').disabled"), 'histogram ready');
  await click('add-notebook-plot');
  await until(() => host('state.notebookEntries[0].resultFileRecords.length === 2'), 'histogram attached');
  await click('show-scatter-3d');
  await until(() => flow("!document.querySelector('#add-notebook-plot').disabled"), '3D ready');
  await click('add-notebook-plot');
  await until(() => host('state.notebookEntries[0].resultFileRecords.length === 3'), '3D image attached');
  await click('add-to-layout');
  await change('layout-name', 'CD19 layout');
  await click('save-layout');
  await until(() => flow("document.querySelectorAll('.layout-card').length === 1 && !document.querySelector('#add-notebook-plot').disabled"), 'layout ready');
  await click('add-notebook-plot');
  await until(() => host('state.notebookEntries[0].resultFileRecords.length === 4'), 'layout attached');
  await flow("document.querySelector('.file-select').click()");
  await click('show-statistics');
  await change('statistics-scope', 'file');
  await change('statistics-channel', 'CD19');
  await until(() => flow("!document.querySelector('#add-notebook-statistics').disabled && document.querySelectorAll('#statistics-body tr').length === 1"), 'statistics calculated');
  await click('add-notebook-statistics');
  await until(() => host('state.notebookEntries[0].resultTables?.length === 1'), 'editable result table attached');
  const row = await host('state.notebookEntries[0].resultTables[0].rows[0]');
  assert.equal(row.flow_3, '6');
  assert.equal(row.flow_8, '5');
  assert.equal(row.flow_9, '5');
  await click('close-statistics');
  await click('back-to-notebook');
  await until(() => host("document.body.dataset.activeView === 'biology-notebook-view' && document.querySelectorAll('.biology-notebook-attachment-image img').length === 4"), 'notebook renders saved images');
  assert.match(await host("document.getElementById('biology-notebook-result').value"), /Original notes plus an unsaved edit/);
  assert.ok(await host("document.querySelectorAll('.tabulator').length > 0"));
  await fs.writeFile(path.join(artifacts, 'notebook-results.png'), (await win.webContents.capturePage()).toPNG());
  await host("document.getElementById('save-biology-notebook-btn')?.click()");
  await until(() => host('!notebook.hasUnsavedChanges()'), 'notebook save complete');
  // A fresh document must recover both the notebook attachments and its table.
  const reloaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.reload();
  await reloaded;
  await until(() => host('window.ready'), 'reloaded notebook ready');
  frame = await until(() => win.webContents.mainFrame.frames.find(child => child.url.startsWith('http://127.0.0.1:')), 'reloaded Flow frame');
  assert.equal(await host('state.notebookEntries[0].resultFileRecords.length'), 4);
  assert.equal(await host('state.notebookEntries[0].resultTables[0].rows[0].flow_3'), '6');
  assert.deepEqual(await fs.readFile(firstImage.path), bytes, 'attachments remain snapshots after changing plots and reload');
  await host("document.getElementById('biology-notebook-tool-fold-toggle').click()");
  for (const width of [1080, 1440]) {
    win.setSize(width, 940);
    await host('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const geometry = await host(`(() => {const b=document.getElementById('biology-notebook-add-flow-btn').getBoundingClientRect();return {w:b.width,h:b.height,right:b.right,viewport:innerWidth};})()`);
    assert.ok(geometry.w > 20 && geometry.h > 20 && geometry.right <= geometry.viewport, JSON.stringify(geometry));
  }
  assert.deepEqual(errors.filter(message => !message.includes('Unable to load preload') && !message.includes('No handler registered')), []);
  console.log('Notebook Flow Electron passed: real toolbox handoff, unsaved notes, failed-save retry, density/histogram/3D/layout images, editable statistics, return, reload, and desktop geometry.');
  console.log('Artifacts: ' + artifacts);
}
run().then(() => app.quit(), error => { console.error(error); app.exit(1); }).finally(async () => {
  win?.destroy(); await registry?.closeAll(); await fs.rm(temporary, { recursive: true, force: true });
});
