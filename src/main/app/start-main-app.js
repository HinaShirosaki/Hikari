'use strict';

const { nativeText } = require('../lib/i18n.js');
const { app, BrowserWindow, crashReporter, dialog, ipcMain, Menu, protocol, safeStorage, session, shell } = require('electron');
const path = require('path');
const fs = require('node:fs/promises');

const { createMainWindow } = require('../windows/create-main-window');
const { createMainServices } = require('../core/main-services');
const { STORAGE, SYSTEM } = require('../../shared/ipc/channels');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..', '..');

function startMainApp() {
  // Squirrel runs the app with --squirrel-install/-updated/-uninstall/-obsolete
  // during a Windows install, update, or removal. Requiring this handles the
  // shortcut work and calls app.quit() itself; without the early return we would
  // build every service and flash a window open on each of those runs. No-op off
  // win32.
  if (require('electron-squirrel-startup')) {
    return;
  }

  let mainWindow = null;
  let allowWindowClose = false;
  let closeRequestPending = false;
  let appQuitPending = false;
  let closeResponseTimer = null;
  const mainServices = createMainServices({
    app,
    BrowserWindow,
    crashReporter,
    dialog,
    ipcMain,
    session,
    safeStorage,
    shell,
    fs,
    path,
    processObject: process,
    projectRoot: PROJECT_ROOT,
    protocol,
    getMainWindow: () => mainWindow
  });

  function showMainWindow() {
    if (mainWindow && !mainWindow.isVisible() && !mainWindow.isMinimized()) {
      mainWindow.show();
      return true;
    }
    return false;
  }

  function hideMainWindow(window) {
    if (!window.isFullScreen()) {
      window.hide();
      return;
    }
    // Hiding a full-screen window leaves its empty black Space behind.
    window.once('leave-full-screen', () => window.hide());
    window.setFullScreen(false);
  }

  function createWindow() {
    allowWindowClose = false;
    closeRequestPending = false;
    appQuitPending = false;
    closeResponseTimer = null;
    mainWindow = createMainWindow({
      BrowserWindow,
      shell,
      path,
      projectRoot: PROJECT_ROOT,
      appIconPath: mainServices.appIconPath,
      preloadPath: path.join(__dirname, '..', 'preload.js'),
      onCloseRequested: (event, window) => {
        // A crashed or killed renderer holds nothing it could still save, and
        // cannot answer the close handshake.
        if (allowWindowClose || window.webContents?.isDestroyed?.() || window.webContents?.isCrashed?.()) {
          allowWindowClose = true;
          return;
        }
        event.preventDefault();
        if (closeRequestPending) {
          return;
        }
        // On macOS the close button leaves the app running, so keep the loaded
        // workspace and any drafts for an instant reopen from the Dock.
        // Quitting still goes through the save handshake below.
        if (process.platform === 'darwin' && !appQuitPending) {
          hideMainWindow(window);
          return;
        }
        closeRequestPending = true;
        try {
          window.webContents.send(SYSTEM.APP_CLOSE_REQUESTED);
        } catch (error) {
          // A frame disposed mid-navigation must not skip the fallback below.
          console.error('Failed to ask the window about unsaved changes:', error);
        }
        closeResponseTimer = setTimeout(async () => {
          if (!closeRequestPending || !mainWindow) {
            return;
          }
          closeRequestPending = false;
          closeResponseTimer = null;
          let result = null;
          try {
            result = await dialog.showMessageBox(mainWindow, {
              type: 'warning',
              title: nativeText("Hikari"),
              message: nativeText("Hikari could not check for unsaved changes."),
              detail: nativeText("The window is not responding. You can cancel and try again, or quit without saving."),
              buttons: [nativeText("Cancel"), nativeText("Quit Without Saving")],
              defaultId: 0,
              cancelId: 0,
              noLink: true
            });
          } catch (error) {
            console.error('Failed to show the close fallback dialog:', error);
          }
          if (result?.response !== 1) {
            appQuitPending = false;
            return;
          }
          allowWindowClose = true;
          // ponytail: destroy, not close — this path exists because the window
          // stopped answering, so a beforeunload handler in it (or in a plugin
          // frame) must not get another chance to veto the quit.
          mainWindow?.destroy();
          if (appQuitPending) {
            app.quit();
          }
        }, 3000);
      },
      onClosed: () => {
        if (closeResponseTimer) {
          clearTimeout(closeResponseTimer);
          closeResponseTimer = null;
        }
        mainWindow = null;
      }
    });
    mainServices.guardHtmlPreviewNavigation(mainWindow.webContents);
  }

  ipcMain.on(SYSTEM.APP_CLOSE_RESPONSE, (event, payload = {}) => {
    if (!mainWindow || !closeRequestPending || event.sender !== mainWindow.webContents) {
      return;
    }
    if (closeResponseTimer) {
      clearTimeout(closeResponseTimer);
      closeResponseTimer = null;
    }
    const action = String(payload?.action || '').trim().toLowerCase();
    if (action === 'pending') {
      // Renderer is showing its own unsaved-changes dialog; keep waiting for
      // the user's answer without the hung-window fallback.
      return;
    }
    if (action === 'prompt') {
      // Quitting with the window hidden: the question must be on screen.
      showMainWindow();
      return;
    }
    closeRequestPending = false;
    if (action !== 'quit') {
      appQuitPending = false;
      showMainWindow();
      return;
    }
    allowWindowClose = true;
    if (appQuitPending) {
      app.quit();
    } else {
      mainWindow.close();
    }
  });

  app.whenReady()
    .then(async () => {
      // Packaged builds keep the bundle's .icns, which macOS masks and sizes like
      // every other Dock icon; only `electron .` needs Hikari's icon pushed in.
      if (process.platform === 'darwin' && app.dock && !app.isPackaged) {
        // A missing icon asset is cosmetic; it must not abort startup.
        try {
          app.dock.setIcon(mainServices.appIconPath);
        } catch (error) {
          console.warn('Failed to set dock icon:', error);
        }
      }
      // Windows draws Electron's default File/Edit/View/Window menu inside
      // every window; Hikari has its own header and shortcuts. macOS keeps it in the
      // system menu bar, where Cmd+C/V depend on its Edit roles.
      if (process.platform !== 'darwin') Menu.setApplicationMenu(null);

      createWindow();
      await mainServices.start();

      app.on('activate', () => {
        if (mainWindow) {
          if (showMainWindow()) {
            // Show the existing window first. No disk read or reload blocks it.
            mainWindow.webContents.send(STORAGE.WORKSPACE_REOPENED);
          }
        } else {
          createWindow();
        }
      });
    })
    .catch((error) => {
      console.error('Failed to start Hikari main services:', error);
      app.quit();
    });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', (event) => {
    if (mainWindow && !allowWindowClose) {
      event.preventDefault();
      appQuitPending = true;
      mainWindow.close();
      return;
    }
    void mainServices.shutdown().catch((error) => {
      console.error('Failed to stop Hikari main services:', error);
    });
  });
}

module.exports = {
  startMainApp
};

// Electron entry point: boot only when launched directly, so requiring this
// module (tests, tooling) stays side-effect free.
if (require.main === module) {
  startMainApp();
}
