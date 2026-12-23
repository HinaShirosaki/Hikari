// Run after build:ui with node node_modules/electron/cli.js tests/qa/startup-timing-electron.cjs
// Measure navigation through usable Home and cover removal. Use the real preload
// and workspace importer, but no user profile, network services or disk autosave.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const channels = require('../../src/shared/ipc/channels.js');
const { importStorageRoot } = require('../../src/main/storage/storage-import.js');
const { writeRecordDocument } = require('../../src/main/storage/record-markdown/document-storage.js');
const { snapshotDocumentInputs } = require('../../src/main/storage/record-markdown/record-paths.js');

const root = path.resolve(__dirname, '../..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-startup-'));
const workspace = path.join(scratch, 'workspace');
app.setPath('userData', path.join(scratch, 'profile'));
app.setPath('sessionData', path.join(scratch, 'session'));
const pages = 338;
const protocols = 100;
const clock = () => performance.timeOrigin + performance.now();
let reads = [];

async function seed() {
  const snapshot = {
    protocols: Array.from({ length: protocols }, (_, i) => ({
      id: 'p' + i, name: 'Test protocol ' + i, steps: [{ id: 'step', text: 'Test step' }]
    })),
    notebookEntries: Array.from({ length: pages }, (_, i) => ({
      id: 'n' + i, notebookType: 'biology', experimentName: 'Test page ' + i, projectName: 'Example',
      protocolId: 'p' + (i % protocols), result: 'Example notes. '.repeat(35)
    }))
  };
  for (const input of await snapshotDocumentInputs(workspace, snapshot)) {
    await writeRecordDocument({ ...input, storageRoot: workspace });
  }
}

const registered = new Set();
function register(channel) {
  if (typeof channel !== 'string') return Object.values(channel || {}).forEach(register);
  if (registered.has(channel)) return;
  registered.add(channel);
  ipcMain.handle(channel, async (_event, payload) => {
    if (channel === channels.STORAGE.LAST_ROOT) return { storagePath: workspace };
    if (channel === channels.STORAGE.IMPORT_ROOT) {
      assert.equal(payload.storagePath, workspace);
      const start = clock();
      const result = await importStorageRoot({ storagePath: workspace });
      reads.push({ start, duration: clock() - start });
      return { ok: true, ...result };
    }
    return { ok: true };
  });
}

async function main() {
  register(channels);
  await app.whenReady();
  await seed();
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: {
    contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false,
    preload: path.join(root, 'src/main/preload.js')
  } });
  const contents = win.webContents;
  const errors = [];
  contents.on('console-message', event => {
    if (/Module .*failed|Failed to initialize Hikari|Uncaught/.test(event.message)) errors.push(event.message);
  });
  await win.loadURL('about:blank');
  contents.debugger.attach('1.3');
  await contents.debugger.sendCommand('Page.enable');
  await contents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `
    for (const event of ['hikari:app-ready', 'hikari:loading-cover-removed']) {
      addEventListener(event, () => performance.mark(event), { once: true });
    }
  ` });
  const rows = [];
  for (let i = 0; i <= 5; i++) {
    reads = [];
    await win.loadFile(path.join(root, 'index.html'));
    const result = await contents.executeJavaScript(`(async () => {
      const timing = name => performance.getEntriesByName(name)[0]?.startTime;
      if (!timing('hikari:loading-cover-removed')) {
        await new Promise(resolve => addEventListener('hikari:loading-cover-removed', resolve, { once: true }));
      }
      const state = JSON.parse(localStorage.getItem('hikari_state_v1'));
      const search = document.getElementById('topbar-search-toggle');
      search.click();
      return {
        origin: performance.timeOrigin,
        firstPaint: timing('first-contentful-paint'),
        vendorReady: performance.getEntriesByType('navigation')[0].domContentLoadedEventStart,
        vendors: Boolean(window.Tabulator && window.Plotly && window.jspdf && window.Cropper),
        ready: timing('hikari:app-ready'), uncovered: timing('hikari:loading-cover-removed'),
        view: document.body.dataset.activeView, search: search.getAttribute('aria-expanded'),
        pages: state.notebookEntries.length, protocols: state.protocols.length,
        failed: !!document.querySelector('[data-hikari-boot-failure]')
      };
    })()`);
    assert.deepEqual(errors, []);
    assert.equal(reads.length, 1);
    assert.equal(result.view, 'home-view');
    assert.equal(result.search, 'true');
    assert.equal(result.pages, pages);
    assert.equal(result.protocols, protocols);
    assert.equal(result.failed, false);
    assert.equal(result.vendors, true);
    assert.ok(result.ready > 0 && result.uncovered >= result.ready);
    const { firstPaint, vendorReady, ready, uncovered } = result;
    const row = { firstPaint, vendorReady, importStart: reads[0].start - result.origin,
      importMs: reads[0].duration, ready, uncovered };
    const timings = Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Math.round(value)]));
    console.log(i ? 'Reopen' : 'Pointer recovery', JSON.stringify(timings));
    if (i) rows.push(timings);
  }
  console.log('Median reopen (ms)', JSON.stringify(Object.fromEntries(Object.keys(rows[0])
    .map(key => [key, rows.map(row => row[key]).sort((a, b) => a - b)[2]]))));
  // The data is present at app-ready, but Home need not build Notebook's
  // entire list. Test both first navigation and a remembered Notebook launch.
  const pageCount = "document.querySelectorAll('#biology-notebook-entry-list [data-notebook-entry-id]').length";
  assert.equal(await contents.executeJavaScript(pageCount), 0);
  for (const view of ['sample-registry-view', 'papers-view', 'biology-notebook-view']) {
    assert.equal(await contents.executeJavaScript(`
      document.querySelector('.app-nav-btn[data-view="${view}"]').click();
      document.body.dataset.activeView
    `), view);
  }
  assert.equal(await contents.executeJavaScript(pageCount), pages);
  await contents.executeJavaScript(`(() => {
    const state = JSON.parse(localStorage.getItem('hikari_state_v1'));
    state.settings.startup.rememberLastView = true;
    localStorage.setItem('hikari_state_v1', JSON.stringify(state));
  })()`);
  await win.loadFile(path.join(root, 'index.html'));
  const remembered = await contents.executeJavaScript(`(async () => {
    if (!performance.getEntriesByName('hikari:app-ready').length) {
      await new Promise(resolve => addEventListener('hikari:app-ready', resolve, { once: true }));
    }
    return { view: document.body.dataset.activeView, pages: ${pageCount} };
  })()`);
  assert.deepEqual(remembered, { view: 'biology-notebook-view', pages });
  assert.deepEqual(errors, []);
  console.log('PASS: Home, first navigation, and remembered Notebook with all pages');
  win.destroy();
}
function finish(code) {
  for (const win of BrowserWindow.getAllWindows()) win.destroy();
  fs.rmSync(scratch, { force: true, recursive: true, maxRetries: 3 });
  app.exit(code);
}
main().then(() => finish(0), error => { console.error(error); finish(1); });
setTimeout(() => { console.error('Startup QA timed out'); finish(1); }, 60000).unref();
