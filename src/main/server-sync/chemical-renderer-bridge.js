'use strict';

const { randomUUID } = require('node:crypto');
const { PLUGINS } = require('../../shared/ipc/channels');

function createChemicalRendererBridge({ ipcMain, getMainWindow, isTrusted,
  requestChannel = PLUGINS.CHEMICAL_SYNC_REQUEST, responseChannel = PLUGINS.CHEMICAL_SYNC_RESPONSE, label = 'chemical sync' }) {
  const pending = new Map();
  ipcMain.handle(responseChannel, (event, reply) => {
    const request = pending.get(reply?.id);
    if (!isTrusted(event) || !request || event.senderFrame !== request.frame) return { ok: false };
    if (reply.error) request.finish(new Error(String(reply.error).slice(0, 2000)));
    else request.finish(null, reply.result);
    return { ok: true };
  });
  return {
    request(stage, payload, signal) {
      const contents = getMainWindow()?.webContents;
      if (!contents || contents.isDestroyed() || !isTrusted({ senderFrame: contents.mainFrame, sender: contents })) {
        return Promise.resolve({ ready: false, applied: false });
      }
      return new Promise((resolve, reject) => {
        const id = randomUUID();
        const abort = () => finish(signal.reason || new Error('Chemical sync was cancelled.'));
        const finish = (error, result) => {
          clearTimeout(timer); pending.delete(id); signal?.removeEventListener('abort', abort);
          if (error) reject(error); else resolve(result);
        };
        const timer = setTimeout(() => finish(new Error(`Hikari did not respond to ${label}. Reopen the workspace and retry.`)), 30000);
        timer.unref?.();
        pending.set(id, { frame: contents.mainFrame, finish });
        if (signal?.aborted) { abort(); return; }
        signal?.addEventListener('abort', abort, { once: true });
        try { contents.send(requestChannel, { id, stage, ...payload }); }
        catch (error) { finish(error); }
      });
    },
    stop() { for (const request of pending.values()) request.finish(new Error('Chemical sync stopped.')); }
  };
}
module.exports = { createChemicalRendererBridge };
