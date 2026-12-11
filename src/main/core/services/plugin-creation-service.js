'use strict';

const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const { PLUGINS } = require('../../../shared/ipc/channels.js');
const { GENERATED_PLUGIN_ROOT_FOLDER_NAME } = require('../../../shared/storage-layout.mjs');
const { getPluginAuthoringGuide } = require('../../lib/plugin-authoring/guide.js');
const { validatePluginSource, writeGeneratedPlugin } = require('./plugin-creation-files.js');

function createPluginCreationService({ ipcMain, getMainWindow, getStorageRoot = () => '', timeoutMs = 15000 } = {}) {
  const pending = new Map();
  const requests = new Map();
  let closed = false;
  const unavailable = () => ({ ok: false, status: 'unavailable', error: 'Open Hikari to create and register a plugin.' });
  const senderForRequest = () => {
    const sender = getMainWindow?.()?.webContents;
    return !closed && ipcMain && sender && !sender.isDestroyed() ? sender : null;
  };

  function onResponse(event, payload) {
    const entry = pending.get(payload?.id);
    if (!entry || event.sender !== entry.sender || event.senderFrame !== entry.sender.mainFrame) return;
    entry.finish(payload.result && typeof payload.result.ok === 'boolean'
      ? payload.result : { ok: false, status: 'invalid_response', error: 'Invalid plugin installation acknowledgement.' });
  }
  ipcMain?.on(PLUGINS.CREATION_RESPONSE, onResponse);

  function register(plugin) {
    const sender = senderForRequest();
    if (!sender) return Promise.resolve(unavailable());
    return new Promise(resolve => {
      const id = randomUUID();
      const finish = result => { clearTimeout(timer); pending.delete(id); resolve(result); };
      const timer = setTimeout(() => finish({ ok: false, status: 'acknowledgement_timeout',
        error: 'Installation acknowledgement timed out. Retry identical arguments with the same request_id.' }), timeoutMs);
      pending.set(id, { sender, finish });
      try { sender.send(PLUGINS.CREATION_REQUEST, { id, deadline: Date.now() + timeoutMs, plugin }); }
      catch (error) { finish({ ok: false, status: 'unavailable', error: error.message }); }
    });
  }

  async function run(input = {}) {
    if (input.action === 'guide') return getPluginAuthoringGuide();
    try { validatePluginSource(input); }
    catch (error) { return { ok: false, status: 'invalid_arguments', error: error.message }; }
    if (!senderForRequest()) return unavailable();
    const storageRoot = String(getStorageRoot() || '').trim();
    if (!storageRoot || !path.isAbsolute(storageRoot)) return { ok: false, status: 'storage_root_required',
      error: 'Choose a root folder in Settings → Storage & data before creating a plugin.' };
    const root = path.join(storageRoot, GENERATED_PLUGIN_ROOT_FOLDER_NAME);
    // Resolve the live root on every request. A changed storage destination
    // must not return a cached installation in a previously selected root.
    const requestKey = `${root}\0${input.request_id}`;
    const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    let entry = requests.get(requestKey);
    if (entry && entry.fingerprint !== fingerprint) return { ok: false, status: 'conflict', error: 'request_id was already used with different plugin source.' };
    if (entry?.result?.ok) return entry.result;
    if (entry?.running) return entry.running;
    if (!entry) {
      if (requests.size >= 64) return { ok: false, status: 'busy', error: 'Too many plugin creation requests in this app session. Restart Hikari before creating more.' };
      entry = { fingerprint };
      requests.set(requestKey, entry);
    }
    entry.running = (async () => {
      try {
        entry.plugin ||= await writeGeneratedPlugin({ input, root });
        const result = await register(entry.plugin);
        entry.result = { ...result, plugin_id: entry.plugin.id, name: entry.plugin.name,
          source_path: entry.plugin.path, source_created: true, validation: 'manifest_and_folder',
          functionally_tested: false };
        return entry.result;
      } catch (error) {
        return { ok: false, status: 'creation_failed', error: error.message };
      } finally { entry.running = null; }
    })();
    return entry.running;
  }

  function close() {
    closed = true;
    ipcMain?.removeListener(PLUGINS.CREATION_RESPONSE, onResponse);
    for (const entry of pending.values()) entry.finish(unavailable());
  }
  return { run, close };
}

module.exports = { createPluginCreationService };
