'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { hash } = require('../../server-terminal/files');
const { createNotebookStreamService } = require('./notebook-stream-service');

function createProjectViewer({ directory, bridge, collaboration }) {
  let home = '';
  const stream = createNotebookStreamService({ directory, bridge });
  async function restore(signal) {
    const closed = await stream.close(signal);
    if (!home) return closed;
    const current = await bridge.request('context', {}, signal);
    if (!current.ready) throw new Error('Wait for Hikari to finish opening its workspace.');
    const opened = await bridge.request('open', { sourceStoragePath: current.storagePath, storagePath: home, context: null }, signal);
    if (!opened?.applied) throw new Error('Could not return to your workspace.');
    const storagePath = home; home = ''; return { opened: true, storagePath };
  }
  return {
    restore, stream,
    async catalog(remote, settings, signal) {
      const [catalog, server, current] = await Promise.all([remote.projects(), remote.status(), bridge.request('context', {}, signal)]);
      // Editable workspaces survive restarts. Recover their identity and return
      // path from the local binding, while rechecking current server access.
      if (current.ready && !current.context) {
        const binding = await fs.readFile(path.join(current.storagePath, '.hikari-sync', 'shared-project.json'), 'utf8').then(JSON.parse, error => { if (error.code === 'ENOENT') return null; throw error; });
        const item = catalog.projects.find(item => item.key === binding?.key);
        const expected = item ? path.join(settings.localFolder, '.hikari-sync', 'projects', hash(`${settings.url}\0${settings.clientId}\0${settings.localFolder}`).slice(0, 16), item.key) : '';
        if (item && current.storagePath === expected && binding.serverUrl === settings.url && binding.clientId === settings.clientId) {
          const project = await remote.project(item.key);
          home = binding.context?.homePath || settings.localFolder;
          current.context = { providerId: 'server-sync', key: item.key, serverUrl: settings.url, clientId: server.clientId, projectId: project.project.id,
            revision: project.revision, storagePath: current.storagePath, owner: project.owner || { id: project.ownerId, name: project.ownerName || project.ownerId, avatar: '' },
            participants: project.participants || [], readOnly: !project.canEdit, canShare: project.canShare === true, homePath: home };
          await bridge.request('setContext', { context: current.context }, signal);
        }
      }
      const storagePath = current.context?.homePath || current.storagePath;
      return { ...catalog, currentClientId: server.clientId, localWorkspaceId: storagePath ? hash(await fs.realpath(storagePath)) : '' };
    },
    async open({ remote, settings, key, signal }) {
      if (!/^[a-f0-9]{64}$/.test(key || '')) throw new Error('Invalid project key.');
      const item = (await remote.projects()).projects.find(project => project.key === key);
      if (!item) throw new Error('This account is not authorized to view that project, or it was removed.');
      if (!(item.collaborative && item.canEdit)) return stream.open({ remote, settings, key, signal });
      await stream.close(signal);
      const project = await remote.project(key), current = await bridge.request('capture', {}, signal);
      if (!current.ready) throw new Error('Open a saved Hikari workspace first.');
      if (!home || !current.context) home = current.context?.homePath || current.storagePath;
      const context = { providerId: 'server-sync', key, serverUrl: settings.url, clientId: settings.clientId, projectId: project.project.id,
        revision: project.revision, owner: project.owner || { id: project.ownerId, name: project.ownerName || project.ownerId, avatar: '' },
        participants: project.participants || [],
        homePath: home, readOnly: !(project.collaborative && project.canEdit), canShare: project.canShare === true };
      return { ...await collaboration.open({ remote, settings, key, signal, context }), projectId: project.project.id, context };
    }
  };
}
module.exports = { createProjectViewer };
