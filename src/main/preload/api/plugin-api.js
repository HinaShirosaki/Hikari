'use strict';

const { PLUGINS } = require('../../../shared/ipc/channels');

function createPluginApi(ipcRenderer) {
  return {
    serverSync: (payload) => ipcRenderer.invoke(PLUGINS.SERVER_SYNC, payload),
    onServerChemicalSync: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on(PLUGINS.CHEMICAL_SYNC_REQUEST, listener);
      return () => ipcRenderer.removeListener(PLUGINS.CHEMICAL_SYNC_REQUEST, listener);
    },
    respondToServerChemicalSync: (payload) => ipcRenderer.invoke(PLUGINS.CHEMICAL_SYNC_RESPONSE, payload),
    onServerProjectSync: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on(PLUGINS.PROJECT_SYNC_REQUEST, listener);
      return () => ipcRenderer.removeListener(PLUGINS.PROJECT_SYNC_REQUEST, listener);
    },
    respondToServerProjectSync: (payload) => ipcRenderer.invoke(PLUGINS.PROJECT_SYNC_RESPONSE, payload),
    inspectPluginFolder: (path) => ipcRenderer.invoke(PLUGINS.INSPECT_FOLDER, { path }),
    installPluginFromGitHub: (url, installedPluginIds) => ipcRenderer.invoke(PLUGINS.INSTALL_GITHUB, { url, installedPluginIds }),
    servePluginFolder: (id, path) => ipcRenderer.invoke(PLUGINS.SERVE_FOLDER, { id, path }),
    readPluginFile: (payload) => ipcRenderer.invoke(PLUGINS.READ_FILE, payload),
    discoverGelRecords: (payload) => ipcRenderer.invoke(PLUGINS.DISCOVER_GELS, payload),
    writePluginFile: (payload) => ipcRenderer.invoke(PLUGINS.WRITE_FILE, payload),
    exportPluginFile: (payload) => ipcRenderer.invoke(PLUGINS.EXPORT_FILE, payload),
    onPluginCanvasRequest: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on(PLUGINS.CANVAS_REQUEST, listener);
      return () => ipcRenderer.removeListener(PLUGINS.CANVAS_REQUEST, listener);
    },
    respondToPluginCanvasRequest: (payload) => ipcRenderer.send(PLUGINS.CANVAS_RESPONSE, payload),
    onPluginCreationRequest: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on(PLUGINS.CREATION_REQUEST, listener);
      return () => ipcRenderer.removeListener(PLUGINS.CREATION_REQUEST, listener);
    },
    respondToPluginCreationRequest: (payload) => ipcRenderer.send(PLUGINS.CREATION_RESPONSE, payload)
  };
}

module.exports = { createPluginApi };
