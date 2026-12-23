'use strict';
// The macOS close button hides the loaded window so the Dock can bring it
// straight back. Every quit, and every close on Windows, still asks the
// renderer to save first. Electron and the services are stubbed.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const path = require('node:path');

const entry = path.resolve(__dirname, '../../src/main/app/start-main-app.js');
const tick = () => new Promise(resolve => setImmediate(resolve));

async function launch(platform) {
  const app = new EventEmitter(), ipcMain = new EventEmitter(), windows = [];
  let quits = 0;
  Object.assign(app, { whenReady: async () => {}, isPackaged: true, quit() {
    let prevented = false;
    app.emit('before-quit', { preventDefault() { prevented = true; } });
    if (!prevented) quits++;
  } });
  function createMainWindow({ onCloseRequested, onClosed }) {
    const win = new EventEmitter();
    const sent = [];
    let visible = true, fullScreen = false;
    Object.assign(win, {
      sent, closed: false, webContents: { send: channel => sent.push(channel) },
      isVisible: () => visible, isMinimized: () => false, isFullScreen: () => fullScreen,
      show() { visible = true; }, hide() { visible = false; }, setFullScreen(value) { fullScreen = value; },
      close() {
        let prevented = false;
        onCloseRequested({ preventDefault() { prevented = true; } }, win);
        if (!prevented) { win.closed = true; onClosed(); }
      }
    });
    windows.push(win);
    return win;
  }
  const stubs = {
    electron: { app, ipcMain, BrowserWindow: {}, Menu: { setApplicationMenu() {} } },
    'electron-squirrel-startup': false,
    '../lib/i18n.js': { nativeText: text => text },
    '../windows/create-main-window': { createMainWindow },
    '../core/main-services': { createMainServices: () => ({
      guardHtmlPreviewNavigation() {}, start: async () => {}, shutdown: async () => {}
    }) }
  };
  const load = Module._load;
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Module._load = function (request, ...rest) {
    return Object.hasOwn(stubs, request) ? stubs[request] : load.call(this, request, ...rest);
  };
  Object.defineProperty(process, 'platform', { ...original, value: platform });
  const { SYSTEM } = require('../../src/shared/ipc/channels.js');
  try {
    delete require.cache[entry];
    require(entry).startMainApp();
    await tick();
  } finally {
    Module._load = load;
  }
  return {
    app, windows, win: windows[0], quits: () => quits,
    answer: action => ipcMain.emit(SYSTEM.APP_CLOSE_RESPONSE, { sender: windows.at(-1).webContents }, { action }),
    restore: () => Object.defineProperty(process, 'platform', original)
  };
}

(async () => {
  let h = await launch('darwin');
  try {
    h.win.close();
    assert.equal(h.win.isVisible(), false, 'the close button hides the window');
    assert.equal(h.win.closed, false);
    assert.deepEqual(h.win.sent, [], 'hiding asks nothing: drafts stay in the window');
    h.app.emit('activate');
    assert.equal(h.win.isVisible(), true);
    assert.equal(h.windows.length, 1, 'the Dock reuses the loaded window');
    h.app.emit('activate');
    assert.deepEqual(h.win.sent.splice(0), [require('../../src/shared/ipc/channels.js').STORAGE.WORKSPACE_REOPENED],
      'only a hidden-to-visible transition requests a background refresh');

    h.win.setFullScreen(true);
    h.win.close();
    assert.equal(h.win.isVisible(), true, 'a full-screen window leaves its Space first');
    h.win.emit('leave-full-screen');
    assert.equal(h.win.isVisible(), false);

    h.app.quit();
    assert.equal(h.win.sent.length, 1, 'quitting a hidden window still checks for unsaved work');
    h.answer('pending');
    assert.equal(h.win.isVisible(), false, 'a clean quit does not flash the window');
    h.answer('prompt');
    assert.equal(h.win.isVisible(), true, 'the unsaved-changes question is on screen');
    h.win.close();
    assert.equal(h.win.isVisible(), true, 'the close button cannot hide an open quit question');
    h.answer('cancel');
    assert.equal(h.quits(), 0);

    h.win.close();
    assert.equal(h.win.isVisible(), false, 'after a cancelled quit the close button hides again');
    h.app.quit();
    h.answer('cancel');
    assert.equal(h.win.isVisible(), true, 'a refused quit shows why');
    h.win.close();
    h.app.quit();
    h.answer('pending');
    h.answer('quit');
    assert.equal(h.quits(), 1);
    assert.equal(h.win.isVisible(), false);
  } finally { h.restore(); }

  h = await launch('win32');
  try {
    h.win.close();
    assert.equal(h.win.isVisible(), true);
    assert.equal(h.win.sent.length, 1, 'closing on Windows still saves and quits');
    h.answer('quit');
    assert.equal(h.win.closed, true);
  } finally { h.restore(); }
  console.log('PASS window-reopen: hide, reopen, and quit');
})().catch(error => { console.error(error); process.exitCode = 1; });
