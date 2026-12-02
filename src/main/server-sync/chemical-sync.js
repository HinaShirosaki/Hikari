'use strict';

const fs = require('node:fs/promises');
const { atomicJson, hash } = require('../../server-terminal/files');

async function syncSharedChemicals({ remote, bridge, checkpointFile, serverUrl, clientId, signal }) {
  const captured = await bridge.request('capture', {}, signal);
  if (!captured?.ready) return { state: 'waiting', shared: true, records: 0,
    reason: captured?.reason || 'Open a saved Hikari workspace to sync chemicals.' };
  if (typeof captured.storagePath !== 'string' || !captured.storagePath) throw new Error('Chemical workspace is unavailable.');
  const model = await import('../../server-terminal/chemical-records.mjs');
  const localEntries = model.chemicalEntries(captured.records.map(value => ({ id: value?.id, value })));
  const local = new Map(localEntries.map(entry => [entry.id, entry.value]));
  const identity = { serverUrl, clientId, storagePath: captured.storagePath };
  let baseline = new Map(), since = null;
  try {
    const saved = JSON.parse(await fs.readFile(checkpointFile, 'utf8'));
    if (saved.version !== 1) throw new Error('Invalid chemical sync checkpoint.');
    if (model.same(saved.identity, identity)) {
      baseline = new Map(model.chemicalEntries(saved.entries).map(entry => [entry.id, entry.value]));
      since = /^[a-f0-9]{32}$/.test(saved.revision || '') ? saved.revision : null;
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const changes = [];
  for (const id of new Set([...local.keys(), ...baseline.keys()])) {
    const value = local.get(id) || null, base = baseline.get(id) || null;
    if (!model.same(value, base)) changes.push({ id, value, base, baseHash: baseline.has(id) ? hash(model.canonical(base)) : null });
  }
  const status = await remote.status();
  if (status.capabilities?.sharedChemicals !== 1) throw new Error('Upgrade Server Terminal to enable shared Chemicals.');
  let shared = await remote.chemicals(changes, since);
  let restored = 0;
  if (shared.baseKnown === false) {
    // The server no longer has the revision this checkpoint saw (restored from
    // a backup, or its root was replaced). Records this client had confirmed
    // are re-published over what the server went back to; local edits still
    // merge against their own base.
    // ponytail: an edit another user made to the same record between the restore and this run is overwritten.
    const server = new Map(shared.entries.map(entry => [entry.id, entry.value]));
    const recovery = [];
    for (const id of new Set([...local.keys(), ...baseline.keys(), ...server.keys()])) {
      const value = local.get(id) || null, base = baseline.get(id) || null, current = server.get(id) || null;
      if (model.same(value, current)) continue;
      if (!model.same(value, base)) recovery.push({ id, value, base, baseHash: baseline.has(id) ? hash(model.canonical(base)) : null });
      else if (baseline.has(id)) {
        recovery.push({ id, value, base: current, baseHash: server.has(id) ? hash(model.canonical(current)) : null });
        restored++;
      }
    }
    shared = await remote.chemicals(recovery, shared.revision);
    if (shared.baseKnown === false) throw new Error('The shared chemical registry changed during recovery. Retry the next sync.');
  }
  signal?.throwIfAborted();
  const applied = await bridge.request('apply', { storagePath: captured.storagePath, baseRecords: localEntries.map(entry => entry.value),
    entries: shared.entries, locationCodeMap: shared.locationCodeMap }, signal);
  if (!applied?.applied) throw new Error(applied?.error || 'Chemical updates could not be saved in the current workspace.');
  const deferred = model.chemicalEntries(applied.deferredBases || []);
  const checkpoint = new Map(shared.entries.map(entry => [entry.id, entry.value]));
  // Retain the earlier base for in-flight conflicts. Publishing these edits
  // against the new server base would silently overwrite concurrent changes.
  for (const entry of deferred) checkpoint.set(entry.id, entry.value);
  await atomicJson(checkpointFile, { version: 1, identity, revision: shared.revision || null,
    entries: [...checkpoint].map(([id, value]) => ({ id, value })) });
  const sharedValues = new Map(shared.entries.map(entry => [entry.id, entry.value]));
  let downloaded = 0;
  for (const id of new Set([...local.keys(), ...sharedValues.keys()])) if (!model.same(local.get(id) || null, sharedValues.get(id) || null)) downloaded++;
  return { state: 'synced', shared: true, records: shared.entries.filter(entry => entry.value).length,
    uploaded: shared.uploaded, downloaded, conflicts: shared.conflicts.length, pendingConflicts: deferred.length, restored };
}
module.exports = { syncSharedChemicals };
