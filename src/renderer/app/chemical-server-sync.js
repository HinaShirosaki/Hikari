import { chemicalEntries, chemicalRecord, same, mergeChemical, alignChemicalLocations } from '../../server-terminal/chemical-records.mjs';
import { getServerProjectContext, isServerProjectReadOnly } from '../lib/server-project-context.js';

// Capture from hydrated app state rather than copying a live SQLite file. Forms
// keep their own draft fields; applying remote records does not reset an editor.
export function installChemicalServerSync({ state, api, isReady, isEditing = () => false, persist, render }) {
  if (!api?.onServerChemicalSync || !api.respondToServerChemicalSync) return () => {};
  return api.onServerChemicalSync(async request => {
    const respond = result => api.respondToServerChemicalSync({ id: request.id, result });
    try {
      const storagePath = getServerProjectContext(state)?.readOnly ? getServerProjectContext(state).homePath : state.settings?.storagePath;
      const currentStoragePath = () => getServerProjectContext(state)?.readOnly ? getServerProjectContext(state).homePath : state.settings?.storagePath;
      if (!isReady() || !storagePath) { await respond({ ready: false, applied: false }); return; }
      if (request.stage === 'capture') {
        if (isEditing()) { await respond({ ready: false, reason: 'Finish editing the chemical to resume shared sync.' }); return; }
        const records = (state.labInventory?.chemicals || []).map(record => chemicalRecord(record));
        await respond({ ready: true, storagePath, records });
        return;
      }
      if (request.stage !== 'apply' || request.storagePath !== currentStoragePath()) throw new Error('Chemical workspace changed during sync. Retry in the current workspace.');
      if (isEditing()) throw new Error('Finish editing the chemical before applying shared updates.');
      const entries = chemicalEntries(request.entries);
      const base = new Map(chemicalEntries(request.baseRecords.map(value => ({ id: value?.id, value }))).map(entry => [entry.id, entry.value]));
      const current = new Map((state.labInventory?.chemicals || []).map(value => { const record = chemicalRecord(value); return [record.id, record]; }));
      const remote = new Map(entries.map(entry => [entry.id, entry.value]));
      const records = [];
      const deferredBases = [];
      for (const id of new Set([...base.keys(), ...current.keys(), ...remote.keys()])) {
        // Local edits made while the network request was in flight stay local;
        // the next period publishes them against the just-observed server base.
        const merged = mergeChemical(base.get(id) || null, current.get(id) || null, remote.get(id) || null, true);
        if (merged.fields.length) deferredBases.push({ id, value: base.get(id) || null });
        if (merged.value) records.push(merged.value);
      }
      const aligned = alignChemicalLocations(records, request.locationCodeMap);
      const changed = !same(state.labInventory.chemicals.map(record => chemicalRecord(record)), aligned.chemicals)
        || !same(state.labInventory.locationCodeMap || {}, aligned.locationCodeMap);
      if (changed) {
        const remaining = new Set(aligned.chemicals.map(record => record.id));
        const removed = new Set([...current.keys()].filter(id => !remaining.has(id)));
        state.labInventory.chemicals = aligned.chemicals;
        state.labInventory.locationCodeMap = aligned.locationCodeMap;
        state.labInventory.locationCodeNextByLocation = aligned.locationCodeNextByLocation;
        state.labInventory.lastLocationNumber = Math.max(0, ...aligned.chemicals.map(record => Number(record.locationNumber) || 0));
        state.settings.inventoryLocations = [...new Set([...(state.settings.inventoryLocations || []), ...aligned.chemicals.map(record => record.location).filter(Boolean)])];
        if (removed.size) state.samples = (state.samples || []).map(sample => {
          const links = Array.isArray(sample.chemicalLinks) ? sample.chemicalLinks : [];
          return links.some(id => removed.has(id)) ? { ...sample, chemicalLinks: links.filter(id => !removed.has(id)),
            updatedAt: new Date().toISOString() } : sample;
        });
        const result = isServerProjectReadOnly(state) ? null : await persist({ owner: '', external: true });
        if (result?.ok === false) throw new Error(result.error || 'Could not save shared chemicals.');
      }
      // A previous save may have failed after updating memory. Always await a
      // successful SQLite write before acknowledging the server checkpoint.
      if (request.storagePath !== currentStoragePath()) throw new Error('Chemical workspace changed during sync.');
      const saved = await api.syncSqliteBundle({ mode: 'chemical', snapshot: {
        labInventory: structuredClone(state.labInventory), settings: { storagePath: request.storagePath }
      } });
      if (!saved?.ok) throw new Error(saved?.error || 'Could not write shared chemicals to SQLite.');
      if (request.storagePath !== currentStoragePath()) throw new Error('Chemical workspace changed during sync.');
      if (changed) render();
      await respond({ applied: true, deferredBases });
    } catch (error) {
      await api.respondToServerChemicalSync({ id: request.id, error: String(error.message || error) });
    }
  });
}
