// Run after build:ui: node node_modules/electron/cli.js tests/qa/storage-setup-electron.cjs
// Real renderer, preload, storage IPC, import and save; only the native picker
// and unrelated services are replaced. All data lives in a temporary profile.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const root = process.env.HIKARI_TEST_APP_ROOT || path.resolve(__dirname, '../..');
const fromApp = (file) => require(path.join(root, file));
const { PLUGINS, STORAGE, SYSTEM } = fromApp('src/shared/ipc/channels.js');
const { registerDataIpc } = fromApp('src/main/ipc/register-data-ipc.js');
const { createMainDataHelpers } = fromApp('src/main/data/data-helpers.js');
const storage = fromApp('src/main/storage/index.js');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-storage-setup-'));
const workspace = path.join(scratch, 'workspace');
const pointer = path.join(scratch, 'profile', 'Config', 'last-storage-root.json');
app.setPath('userData', path.join(scratch, 'profile'));
app.setPath('sessionData', path.join(scratch, 'session'));
app.disableHardwareAcceleration();
let pickerMode = 'cancel';
let pickerPath = workspace;
let failureChannel = '';
let heldSave;
let pickerCalls = 0;
const realHandlers = new Map();
const calls = [];
registerDataIpc({
  ipcMain: { handle: (channel, handler) => realHandlers.set(channel, handler) },
  fs: fs.promises,
  dialog: { showOpenDialog: async () => {
    pickerCalls++;
    if (pickerMode === 'throw') throw new Error('Picker fixture failure');
    return { canceled: pickerMode === 'cancel', filePaths: pickerMode === 'cancel' ? [] : [pickerPath] };
  } },
  getStorageRootPointerPath: () => pointer,
  getDefaultDataFilePath: () => path.join(scratch, 'profile', 'hikari-data.json'),
  mainDataHelpers: createMainDataHelpers({ fs: fs.promises, path, ...storage }),
  ...storage
});
const exercised = new Set([STORAGE.LAST_ROOT, STORAGE.PICK_DIRECTORY, STORAGE.ENSURE_DIRECTORY, STORAGE.IMPORT_ROOT, STORAGE.AUTO_SAVE]);
const registered = new Set();
function registerChannels(value) {
  if (typeof value !== 'string') {
    Object.values(value || {}).forEach(registerChannels);
    return;
  }
  if (registered.has(value)) return;
  registered.add(value);
  ipcMain.handle(value, async (event, payload) => {
    if (!exercised.has(value)) return { ok: true };
    calls.push(value);
    if (value === STORAGE.AUTO_SAVE && heldSave) {
      const gate = heldSave;
      heldSave = null;
      gate.started.resolve(await event.sender.executeJavaScript(`({
        covered: !!document.getElementById('app-loading-cover'),
        view: document.body.dataset.activeView
      })`));
      await gate.release.promise;
    }
    if (value === STORAGE.IMPORT_ROOT && (failureChannel === value || heldSave)) {
      // A broadcast racing startup must survive a successful reopen without
      // triggering a write of cached records on a failed one.
      event.sender.send(STORAGE.PROTOCOL_RECORD_SAVED, {
        storagePath: workspace,
        protocol: { id: heldSave ? 'during-startup' : 'failed-import', name: 'External update', steps: [{ text: 'Fixture' }] }
      });
    }
    if (failureChannel === value) return { ok: false, error: 'Storage fixture failure' };
    return realHandlers.get(value)(event, payload);
  });
}
registerChannels(fromApp('src/shared/ipc/channels.js'));
const reported = [];
ipcMain.on(SYSTEM.REPORT_ERROR, (_event, payload) => reported.push(payload));

let win;
const run = (script) => win.webContents.executeJavaScript(script);
async function waitFor(script) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await run(script)) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${script}`);
}
async function clickChoose() {
  const before = pickerCalls;
  await run(`document.getElementById('storage-setup-choose').click()`);
  await waitFor(`!document.getElementById('storage-setup-choose').disabled`);
  assert.equal(pickerCalls, before + 1);
}
async function assertSetup() {
  assert.equal(await run(`!document.getElementById('storage-setup-page').hidden && document.querySelector('.app-shell').hidden && document.querySelector('.app-shell').inert`), true);
  assert.notEqual(await run(`localStorage.getItem('hikari_last_active_view_v1')`), 'setting-view');
}
// At launch the page is a clean start: no remembered path, no raw error from a failed reopen.
async function assertLaunchSetup() {
  await assertSetup();
  assert.equal(await run(`document.getElementById('storage-setup-path').hidden`), true);
  assert.equal(await run(`document.getElementById('storage-setup-status').textContent`), '');
  assert.equal(await run(`Boolean(document.querySelector('[data-hikari-transient-toast]:not([hidden])'))`), false);
}
async function reload() {
  await win.loadFile(path.join(root, 'index.html'));
  await waitFor(`document.documentElement.classList.contains('app-ready') && !document.getElementById('app-loading-cover')`);
}

async function checkProjectSwitch() {
  const context = { providerId: 'server-sync', projectId: 'shared', storagePath: workspace, readOnly: true };
  win.webContents.send(PLUGINS.PROJECT_SYNC_REQUEST, { id: 'restore', stage: 'setContext', context });
  const locked = "document.body.hasAttribute('data-server-readonly')";
  await waitFor(locked);
  await run(`document.querySelector('.app-nav-btn[data-view="setting-view"]').click();
    document.querySelector('[data-settings-target="storage"]').click()`);
  const cache = await run("localStorage.getItem('hikari_state_v1')");
  pickerPath = path.join(scratch, 'second');
  async function pick() {
    await run(`window.switchDone = false;
      window.addEventListener('hikari:storage-changed', () => { window.switchDone = true; }, { once: true });
      document.getElementById('select-storage-path-btn').click()`);
    await waitFor('window.switchDone');
  }
  failureChannel = STORAGE.IMPORT_ROOT;
  await pick();
  assert.equal(await run(locked), true, 'a failed switch must keep read-only protection');
  assert.equal(await run("document.getElementById('setting-storage-path').value"), workspace);
  assert.equal(await run("localStorage.getItem('hikari_state_v1')"), cache);
  assert.match(await run("document.querySelector('[data-hikari-transient-toast]')?.textContent"), /Storage fixture failure/);
  failureChannel = '';
  await pick();
  assert.equal(await run(locked), false, 'a successful change to a local folder releases the old context');
  assert.equal(await run("JSON.parse(localStorage.getItem('hikari_state_v1')).settings.storagePath"), pickerPath);
  await waitFor("import('./src/renderer/services/markdown-record-storage.js').then(m => !m.hasPendingMarkdownSaves())");
  assert.equal(JSON.parse(fs.readFileSync(pointer, 'utf8')).storagePath, pickerPath);
}

async function main() {
  await app.whenReady();
  win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: {
    contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false,
    preload: path.join(root, 'src/main/preload.js')
  } });
  const moduleErrors = [];
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error' && /Module .*failed|Failed to initialize Hikari/.test(event.message)) moduleErrors.push(event.message);
  });
  await reload();
  await assertLaunchSetup();
  const artifacts = path.join(__dirname, '../..', 'artifacts', 'storage-setup');
  fs.mkdirSync(artifacts, { recursive: true });
  fs.writeFileSync(path.join(artifacts, 'first-launch.png'), (await win.webContents.capturePage()).toPNG());
  await run(`document.body.classList.add('theme-night')`);
  fs.writeFileSync(path.join(artifacts, 'first-launch-night.png'), (await win.webContents.capturePage()).toPNG());
  await run(`document.body.classList.remove('theme-night')`);
  await clickChoose();
  await assertSetup();
  assert.equal(fs.existsSync(pointer), false, 'cancel must not save a root');
  pickerMode = 'throw';
  await clickChoose();
  await assertSetup();
  assert.match(await run(`document.getElementById('storage-setup-status').textContent`), /Picker fixture failure/);
  pickerMode = 'select';
  for (const channel of [STORAGE.ENSURE_DIRECTORY, STORAGE.IMPORT_ROOT, STORAGE.AUTO_SAVE]) {
    failureChannel = channel;
    await clickChoose();
    await assertSetup();
    assert.match(await run(`document.getElementById('storage-setup-status').textContent`), /Storage fixture failure/);
    assert.equal(fs.existsSync(pointer), false, 'failed setup must not save a root pointer');
  }
  failureChannel = '';
  await clickChoose();
  assert.equal(await run(`document.getElementById('storage-setup-page').hidden && !document.querySelector('.app-shell').hidden && !document.querySelector('.app-shell').inert`), true);
  assert.equal(await run(`document.body.dataset.activeView`), 'home-view');
  assert.equal(JSON.parse(fs.readFileSync(pointer, 'utf8')).storagePath, workspace);
  assert.ok(fs.readdirSync(workspace).length, 'workspace sidecars must be written');
  for (const channel of exercised) assert.ok(calls.includes(channel), `Missing IPC ${channel}`);
  // Recover solely from the durable pointer, including after renderer cache loss.
  const pending = `import('./src/renderer/services/markdown-record-storage.js').then(m => m.hasPendingMarkdownSaves())`;
  await waitFor(`(${pending}).then(active => !active)`);
  await run(`localStorage.clear()`);
  const gate = { started: Promise.withResolvers(), release: Promise.withResolvers() };
  heldSave = gate;
  calls.length = 0;
  await reload();
  assert.deepEqual(await gate.started.promise, { covered: false, view: 'home-view' });
  assert.deepEqual(await run(`JSON.parse(localStorage.getItem('hikari_state_v1')).protocols.map(item => item.id)`),
    ['during-startup'], 'apply only events from the successful reopen');
  assert.equal(await run(`document.getElementById('storage-setup-page').hidden`), true);
  assert.equal(await run(`JSON.parse(localStorage.getItem('hikari_state_v1')).settings.storagePath`), workspace);
  assert.equal(await run(`(() => {
    document.getElementById('topbar-search-toggle').click();
    return document.getElementById('topbar-search-toggle').getAttribute('aria-expanded');
  })()`), 'true', 'workspace remains interactive while the startup save is held');
  assert.equal(await run(pending), true);
  gate.release.resolve();
  await waitFor(`(${pending}).then(active => !active)`);
  assert.equal(calls.filter(channel => channel === STORAGE.AUTO_SAVE).length, 1, 'initial rendering shares the startup save');
  failureChannel = STORAGE.IMPORT_ROOT;
  calls.length = 0;
  reported.length = 0;
  await reload();
  await assertLaunchSetup();
  assert.ok(!calls.includes(STORAGE.AUTO_SAVE), 'a failed import must never write cached state to the folder');
  // No toast at launch, but the reopen failure still reaches errors.log.
  assert.ok(reported.some((entry) => entry?.source === 'renderer:notice' && /Storage fixture failure/.test(entry.message)));
  failureChannel = '';
  await clickChoose();
  assert.equal(await run(`document.getElementById('storage-setup-page').hidden`), true);
  await waitFor(`(${pending}).then(active => !active)`);
  // A late save failure must not replace an open editor with the setup page.
  failureChannel = STORAGE.AUTO_SAVE;
  reported.length = 0;
  await reload();
  await waitFor(`document.querySelector('[data-hikari-transient-toast][data-notice-type="error"]')?.textContent.includes('Storage fixture failure')`);
  assert.equal(await run(`document.getElementById('storage-setup-page').hidden && !document.querySelector('.app-shell').inert`), true);
  assert.ok(reported.some(entry => entry.source === 'renderer:notice' && /Storage fixture failure/.test(entry.message)));
  failureChannel = '';
  await waitFor(`(${pending}).then(active => !active)`);
  await checkProjectSwitch();
  assert.deepEqual(moduleErrors, []);
  console.log('PASS: setup, pointer recovery, held and failed saves, read-only protection on failed and successful switches');
  win.destroy();
  await fs.promises.rm(scratch, { recursive: true, force: true });
  app.quit();
}
main().catch(error => { console.error(error); app.exit(1); });
setTimeout(() => { console.error('Storage setup test timed out'); app.exit(1); }, 60000).unref();
