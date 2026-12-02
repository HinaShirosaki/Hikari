import { asArray } from '../../lib/normalize.js';
import { normalizeNotebookResultTable, normalizeNotebookResultTables } from '../../lib/notebook-result-tables.js';
import { buildNotebookFolderPath, isPathInsideRoot } from '../../lib/storage-paths.js';
import { isCanonicalBase64, text, PROTOCOL_MARKER } from './helpers.js';

// A notebook tool grants one registered frame access to one user-selected page.
// No notebook read/write permission or notebook-wide listing is needed.
export function createNotebookResultTargets({ state, persist, api, getRegistration, getModules, showView, onNotebookEntriesChanged }) {
  const targets = new WeakMap();
  let nextToken = 0;
  let tail = Promise.resolve();

  function selected(frame, token) {
    const target = targets.get(frame);
    if (!target || target.registration !== getRegistration(frame)
      || target.registration.plugin.enabled === false || (token !== undefined && token !== target.token)) {
      throw new Error('Open Flow results from the notebook toolbox to choose a destination page.');
    }
    const entry = asArray(state.notebookEntries).find(item => item.id === target.id);
    if (!entry) throw new Error('The destination notebook page no longer exists.');
    return { target, entry };
  }

  function get(frame) {
    if (!targets.has(frame)) return null;
    const { target, entry } = selected(frame);
    return { token: target.token, name: entry.experimentName || entry.protocolName || 'Notebook page' };
  }

  function queue({ notebookEntryId }, frames) {
    if (!asArray(state.notebookEntries).some(item => item.id === notebookEntryId)) {
      throw new Error('Open a saved notebook page before adding flow results.');
    }
    const match = [...frames.entries()].find(([, { plugin }]) => plugin.id === 'flow-cytometry' && plugin.enabled !== false);
    if (!match) throw new Error('Enable Flow Cytometry in Settings → Plugins, then open it before adding results.');
    const [frame, registration] = match;
    targets.set(frame, { id: notebookEntryId, token: String(++nextToken), registration });
    frame.postMessage({ hikari: PROTOCOL_MARKER, event: 'notebook.resultTarget', payload: {} }, registration.origin);
  }

  async function append(params, frame) {
    if (typeof params.token !== 'string') throw new Error('Choose a destination from the notebook toolbox first.');
    const { entry } = selected(frame, params.token);
    const note = text(params.text, 20000);
    const table = params.table ? normalizeNotebookResultTable(params.table) : null;
    const image = params.image;
    if (!note && !table && !image) throw new Error('Choose a plot, layout, or statistics table to add.');
    let record = null;
    if (image) {
      const data = image.dataBase64;
      if (typeof data !== 'string' || data.length > 24_000_000 || !isCanonicalBase64(data) || !data.startsWith('iVBORw0KGgo')) {
        throw new Error('The result image must be a PNG of at most 18 MB.');
      }
      const storagePath = state.settings?.storagePath || '';
      if (!storagePath || !api?.storeImportedFile) throw new Error('Choose a Hikari storage folder in Settings before adding a plot.');
      const storageFolder = entry.storageFolder && isPathInsideRoot(storagePath, entry.storageFolder)
        ? entry.storageFolder : buildNotebookFolderPath({ storagePath, projectName: entry.projectName,
          protocolName: entry.protocolName, entryId: entry.id, cloningContext: entry.cloningContext });
      const fileName = (text(image.name, 180).replace(/[^a-z0-9._ -]/gi, '_').replace(/\.png$/i, '') || 'Flow results') + '.png';
      const result = await api.storeImportedFile({ storagePath, targetFolder: `${storageFolder}/ResultFiles`, fileName, dataBase64: data });
      if (!result?.ok) throw new Error(result?.error || 'Could not save the flow result image.');
      record = { name: result.fileName || fileName, path: result.filePath || '', relativePath: result.relativePath || '',
        mimeType: 'image/png', size: data.length * 3 / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0), importedAt: new Date().toISOString() };
    }
    // Re-read after file I/O so a concurrent notebook edit or deletion is respected.
    const { entry: latest } = selected(frame, params.token);
    const entries = state.notebookEntries;
    const tables = normalizeNotebookResultTables(latest.resultTables, latest.resultTable);
    if (table) tables.push(table);
    const updated = { ...latest, result: [String(latest.result ?? latest.resultText ?? ''), note].filter(Boolean).join('\n\n'),
      resultTables: tables, resultTable: tables[0] || null, updatedAt: new Date().toISOString() };
    if (record) {
      updated.resultFiles = [...asArray(latest.resultFiles), record.name];
      updated.resultFileRecords = [...asArray(latest.resultFileRecords), record];
    }
    state.notebookEntries = entries.map(item => item.id === latest.id ? updated : item);
    try { persist?.(); } catch (error) { state.notebookEntries = entries; throw error; }
    onNotebookEntriesChanged?.();
    return { added: true };
  }

  return {
    queue, get,
    append(params, frame) {
      const result = tail.then(() => append(params, frame));
      tail = result.catch(() => {});
      return result;
    },
    async open(params, frame) {
      if (typeof params.token !== 'string') throw new Error('Choose a destination from the notebook toolbox first.');
      const { entry } = selected(frame, params.token);
      await getModules()?.biologyNotebook?.openEntry?.(entry.id);
      showView('biology-notebook-view');
      return { opened: true };
    }
  };
}
