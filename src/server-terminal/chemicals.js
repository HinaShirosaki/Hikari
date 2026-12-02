'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { hash, atomicJson, rootDirectory } = require('./files');

function createChemicalStore(root) {
  const directory = path.join(root, 'shared');
  const file = path.join(directory, 'chemicals.json');
  // Every revision the registry has had. A restored backup or a wiped root
  // lacks the later ones, which is how a client notices the server went back.
  // ponytail: one 33-byte line per write, read on each exchange; rotate it if it ever gets large.
  const revisionLog = path.join(directory, 'chemical-revisions.log');
  const knownRevisions = () => fs.readFile(revisionLog, 'utf8').then(text => new Set(text.split('\n')),
    error => { if (error.code === 'ENOENT') return new Set(); throw error; });
  async function load() {
    await rootDirectory(root);
    let value;
    try {
      await rootDirectory(directory);
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Invalid chemical registry file.');
      value = JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (error) { if (error.code !== 'ENOENT') throw error; return { version: 1, revision: null, entries: [], locationCodeMap: {} }; }
    const model = await import('./chemical-records.mjs');
    if (value.version !== 1) throw new Error('Invalid shared chemical registry.');
    return { version: 1, revision: /^[a-f0-9]{32}$/.test(value.revision || '') ? value.revision : null,
      entries: model.chemicalEntries(value.entries), locationCodeMap: value.locationCodeMap || {} };
  }
  return {
    load,
    async conflicts() {
      try {
        const folder = path.join(directory, 'chemical-conflicts'); await rootDirectory(folder);
        return (await fs.readdir(folder)).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).sort();
      } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    },
    async exchange(clientId, payload) {
      const model = await import('./chemical-records.mjs');
      if (payload?.protocol !== 1 || !Array.isArray(payload.changes) || payload.changes.length > model.MAX_CHEMICALS
        || (payload.since != null && !/^[a-f0-9]{32}$/.test(payload.since))) throw new Error('Invalid chemical changes.');
      // Validate the complete batch before mutating or writing any record.
      const seen = new Set();
      const changes = payload.changes.map(change => {
        const id = change?.id;
        const value = model.chemicalEntries([{ id, value: change?.value }])[0].value;
        const base = model.chemicalEntries([{ id, value: change?.base }])[0].value;
        if (seen.has(id) || (change.baseHash !== null && change.baseHash !== hash(model.canonical(base)))
          || (change.baseHash === null && base !== null)) throw new Error('Invalid chemical base revision.');
        seen.add(id); return { id, value, base, baseHash: change.baseHash };
      });
      const saved = await load();
      if (payload.since != null && payload.since !== saved.revision && !(await knownRevisions()).has(payload.since)) {
        // Applying changes against a base this registry never had would drop
        // what it lost. Report it unchanged; the client re-publishes and retries.
        return { protocol: 1, baseKnown: false, revision: saved.revision, entries: saved.entries,
          locationCodeMap: saved.locationCodeMap, uploaded: 0, conflicts: [] };
      }
      const entries = new Map(saved.entries.map(entry => [entry.id, entry.value]));
      const conflicts = [];
      const pendingArchives = [];
      let uploaded = 0;
      for (const change of changes) {
        const present = entries.has(change.id);
        const current = present ? entries.get(change.id) : null;
        const currentHash = present ? hash(model.canonical(current)) : null;
        let value = change.value;
        if (currentHash !== change.baseHash) {
          // A previously unseen stale record must not resurrect a tombstone.
          const merged = change.baseHash === null && present && current === null && change.value !== null
            ? { value: null, fields: ['record'] }
            : model.mergeChemical(change.base, change.value, current);
          value = merged.value;
          if (merged.fields.length) {
            const key = hash(model.canonical({ clientId, ...change, current }));
            conflicts.push({ id: change.id, fields: merged.fields, archive: `${key}.json` });
            pendingArchives.push({ key, clientId, chemicalId: change.id, fields: merged.fields, base: change.base,
              proposed: change.value, server: current, createdAt: new Date().toISOString() });
          }
        }
        if (!present || !model.same(value, current)) { entries.set(change.id, value); uploaded++; }
      }
      if (entries.size > model.MAX_CHEMICALS) throw new Error('Shared inventory exceeds 20,000 chemical identities.');
      const aligned = model.alignChemicalLocations([...entries.values()].filter(Boolean), saved.locationCodeMap);
      for (const record of aligned.chemicals) entries.set(record.id, record);
      const result = { protocol: 1, baseKnown: true, revision: saved.revision, entries: [...entries].map(([id, value]) => ({ id, value })),
        locationCodeMap: aligned.locationCodeMap, uploaded, conflicts };
      if (Buffer.byteLength(JSON.stringify(result)) > model.MAX_CHEMICAL_BODY_BYTES) throw new Error('Shared inventory exceeds the 8 MiB sync limit.');
      if (uploaded || pendingArchives.length) {
        await fs.mkdir(directory, { recursive: true, mode: 0o700 }); await rootDirectory(directory);
        for (const archive of pendingArchives) {
          const folder = path.join(directory, 'chemical-conflicts');
          await fs.mkdir(folder, { recursive: true, mode: 0o700 }); await rootDirectory(folder);
          await atomicJson(path.join(folder, `${archive.key}.json`), archive);
        }
        // Log first: a crash between the two leaves an unused id, never an unknown one.
        result.revision = randomBytes(16).toString('hex');
        await fs.appendFile(revisionLog, `${result.revision}\n`, { mode: 0o600 });
        await atomicJson(file, { version: 1, revision: result.revision, entries: result.entries, locationCodeMap: aligned.locationCodeMap });
      }
      return result;
    }
  };
}
module.exports = { createChemicalStore };
