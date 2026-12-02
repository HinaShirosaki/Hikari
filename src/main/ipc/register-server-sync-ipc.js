'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { PLUGINS } = require('../../shared/ipc/channels');
const { createServerSyncService } = require('../server-sync/service');
const { createChemicalRendererBridge } = require('../server-sync/chemical-renderer-bridge');

function registerServerSyncIpc({ app, ipcMain, dialog, safeStorage, projectRoot, getMainWindow }) {
  let service;
  let closing = false;
  const mainUrl = pathToFileURL(path.join(projectRoot, 'index.html')).href;
  const isTrusted = event => !!event.senderFrame && event.senderFrame === event.sender?.mainFrame
    && event.senderFrame.url.split(/[?#]/)[0] === mainUrl;
  const chemicalBridge = typeof getMainWindow === 'function'
    ? createChemicalRendererBridge({ ipcMain, getMainWindow, isTrusted }) : null;
  const projectBridge = typeof getMainWindow === 'function' ? createChemicalRendererBridge({ ipcMain, getMainWindow, isTrusted,
    requestChannel: PLUGINS.PROJECT_SYNC_REQUEST, responseChannel: PLUGINS.PROJECT_SYNC_RESPONSE, label: 'project publishing' }) : null;
  const ready = app.whenReady().then(() => {
    service = createServerSyncService({ directory: path.join(app.getPath('userData'), 'server-sync'), safeStorage, chemicalBridge, projectBridge, templateBridge: projectBridge,
      isMockKeychain: () => app.commandLine?.hasSwitch('use-mock-keychain') === true,
      pickFolder: async () => {
        const result = await dialog.showOpenDialog({ properties: ['openDirectory'] });
        return result.canceled ? '' : result.filePaths[0] || '';
      } });
    if (closing) service.stop();
    return service.ready;
  });
  // Only the trusted main document has preload access. Plugin frames use the
  // permission-gated bridge and cannot provide a filesystem grant themselves.
  ipcMain.handle(PLUGINS.SERVER_SYNC, async (event, payload) => {
    try {
      if (!isTrusted(event)) throw new Error('Server sync requires the main Hikari window.');
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid server sync request.');
      await ready;
      return { ok: true, result: await service.call(payload.pluginId, payload.action, payload.params) };
    } catch (error) { return { ok: false, error: String(error.message || error) }; }
  });
  const stop = () => { closing = true; service?.stop(); chemicalBridge?.stop(); projectBridge?.stop(); };
  app.once('will-quit', stop);
  return { stop };
}

module.exports = { registerServerSyncIpc };
