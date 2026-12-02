'use strict';
const { createStreamCache } = require('./stream-cache');
const { randomUUID } = require('node:crypto');

function createNotebookStreamService({ directory, bridge }) {
  const cache = createStreamCache(directory);
  let active = null;
  const identity = settings => `${settings.url}\0${settings.clientId}`;
  return {
    get active() { return active; },
    get signal() { return active?.controller.signal; },
    cancel() { active?.controller.abort(); active = null; },
    async close(signal) {
      if (!active) return { opened: false };
      const before = active; active = null; before.controller.abort();
      await bridge.request('notebookSourceClose', {}, signal); return { opened: false, closed: true };
    },
    async open({ remote, settings, key, signal }) {
      const server = await remote.status();
      if (server.capabilities?.notebookStreaming !== 1) throw new Error('Upgrade Server Terminal to stream Notebook pages.');
      const index = await remote.notebook({ key }), current = await bridge.request('context', {}, signal);
      if (!current.ready) throw new Error('Open your local Hikari workspace first.');
      const context = { providerId: 'server-sync', mode: 'stream', sessionId: randomUUID(), key, projectId: index.project.id,
        revision: index.revision, owner: index.owner, participants: index.participants || [], clientId: settings.clientId,
        readOnly: true, canShare: index.canShare === true, publishedAt: index.publishedAt };
      const before = active; active = { context, identity: identity(settings), controller: new AbortController() };
      try {
        const opened = await bridge.request('notebookSourceOpen', { context, index }, signal);
        if (!opened?.applied) throw new Error('Could not open the online Notebook.');
        before?.controller.abort();
      } catch (error) { active = before; throw error; }
      return { opened: true, key, projectId: index.project.id, context, mode: 'stream' };
    },
    async read({ action, input, remote, settings }) {
      if (action === 'streamCache') {
        if (input.clear === true) await cache.clear();
        if (input.limitMiB !== undefined) await cache.configure(input.limitMiB);
        return cache.status();
      }
      if (action === 'streamClose') {
        if (active?.context.sessionId === input.sessionId) return this.close();
        return { closed: false };
      }
      if (!active || active.identity !== identity(settings) || input.key !== active.context.key || input.revision !== active.context.revision) throw new Error('Online Notebook changed. Reopen its project.');
      if (input.sessionId !== active.context.sessionId) throw new Error('Online Notebook session expired. Reopen its project.');
      const before = active;
      try {
        let result;
        if (action === 'streamPages') result = await remote.notebook(input);
        else if (action === 'streamPage') result = await remote.notebookPage(input);
        else if (action === 'streamAssets') result = await remote.notebookAssets(input);
        else if (action === 'streamFile') {
          // Authorize every access, including a cache hit, against current server permissions.
          const { file } = await remote.notebookAssets({ key: input.key, revision: input.revision, path: input.path });
          const value = await cache.get(identity(settings), file, () => remote.projectFile(input.key, file, input.revision), before.controller.signal);
          result = { path: file.path, size: file.size, dataBase64: value.bytes.toString('base64'), cached: value.cached };
        } else throw new Error('Unknown streaming operation.');
        if (active !== before) throw new Error('Online Notebook changed while loading.');
        return result;
      } catch (error) {
        if ([401, 403].includes(error.statusCode) && active === before) { await this.close().catch(() => {}); await cache.clear().catch(() => {}); }
        throw error;
      }
    }
  };
}
module.exports = { createNotebookStreamService };
