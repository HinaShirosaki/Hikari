import { notebookText, notebookNotice } from '../localization.js';
import {
  buildClarifiedNotebookNote,
  clarifyNotebookNote
} from '../../../services/notebook-note-tools.js';
import { showTransientNotice } from '../../../lib/notify.js';
import {
  buildNotebookFolderPath,
  cloneProtocolSnapshot,
  mergeNotebookValues,
  pruneNotebookValuesForProtocol
} from '../entry/entry-helpers.js';
import {
  ensureStorageFolderExists,
  persistImportedNotebookFiles
} from '../storage/file-import.js';
import {
  buildSaveableNotebookEntry,
  mergeImportedResultFiles
} from '../entry/entry-record-builder.js';
import { isPathInsideRoot } from '../../../lib/storage-paths.js';
import { normalizeNotebookExperimentNameSource } from '../entry/page-name-generator.js';

// Writing the open notebook page back to state: builds the record, copies any
// imported result files into storage, and offers the
// clarify-then-save variant.
function createNotebookSaveEntry({
  state,
  persist,
  createId,
  notebookType,
  matchesType,
  findSelectedProtocol,
  elements,
  entryListRenderer,
  protocolEditor,
  resultTableController,
  toolSidebarController,
  onNotebookEntriesChanged,
  onEntryExecuted = () => {},
  collectNotebookValues,
  collectCarriedOverKeys = () => [],
  collectNotebookSampleLinks,
  getSelectedNotebookResultFiles,
  clearPendingNotebookResultFiles,
  resolveViewerProject,
  resolveViewerProtocol,
  maybeGenerateNotebookPageName,
  renderProtocolViewer,
  updateSaveButtonLabel,
  setNotebookSaveBusy,
  getEditingEntryId,
  setEditingEntryId,
  getExperimentNameSourceDraft,
  getExperimentNameGeneratedAtDraft,
  getExperimentNameGeneratedModelDraft,
  getCurrentDraftSnapshot = () => '',
  setSavedDraftSnapshot = () => {},
  getViewerRevision = () => 0,
  refreshViewerChrome = () => {},
  renderResultFileAttachments = () => {}
} = {}) {
  const { notebookExperimentName, notebookResult } = elements;
  // Writes run one at a time, in the order they were read.
  let commitChain = Promise.resolve();

  function findStoredEntry(entryId) {
    return entryId ? state.notebookEntries.find((item) => item.id === entryId && matchesType(item)) || null : null;
  }

  // options.quiet is the autosave: no page-name generation, no redraw of the
  // page (the user is still typing in it), only the header and rail refresh.
  async function saveEntry(options = {}) {
    const quiet = Boolean(options.quiet);
    const editingEntry = findStoredEntry(getEditingEntryId());
    const project = resolveViewerProject(editingEntry);
    const selectedProtocol = findSelectedProtocol();
    const baseProtocol = resolveViewerProtocol(editingEntry) || selectedProtocol;
    // The page stores its own protocol snapshot: the in-page edited copy if
    // the user is editing it, else a fresh copy of the protocol (or the page's
    // previous snapshot if that protocol is gone).
    const protocol = protocolEditor.isEditing()
      ? protocolEditor.buildSnapshot(baseProtocol)
      : (cloneProtocolSnapshot(baseProtocol) || cloneProtocolSnapshot(editingEntry?.protocolSnapshot) || null);

    if (!project || !protocol) {
      return null;
    }

    // Values are keyed by placeholder id; ids no longer in the snapshot drop.
    const values = pruneNotebookValuesForProtocol(
      mergeNotebookValues(editingEntry?.values, collectNotebookValues()),
      protocol
    );
    // Values accepted from a previous run (Tab on ghost text), kept as provenance.
    const carriedOver = collectCarriedOverKeys().filter((key) => values[key]);
    if (!quiet) await maybeGenerateNotebookPageName({ protocol, values });

    // Everything else read from the page is read here, before any further
    // await: by the time the write runs, another page may be on screen.
    const entryId = getEditingEntryId() || createId();
    // A draft keeps one id from its first autosave on, so later saves update it.
    if (quiet && !getEditingEntryId()) setEditingEntryId(entryId);
    const page = {
      entryId,
      project,
      protocol,
      baseProtocol,
      values,
      carriedOver,
      selectedResultFiles: getSelectedNotebookResultFiles(),
      resultText: String(options.resultText ?? notebookResult.value).trim(),
      resultTables: resultTableController.getCurrentTables(),
      toolCalculations: toolSidebarController.getCalculations(),
      sampleLinks: collectNotebookSampleLinks(editingEntry, protocol),
      currentExperimentName: String(notebookExperimentName?.value || '').trim(),
      experimentNameSource: normalizeNotebookExperimentNameSource(getExperimentNameSourceDraft()) || 'protocol',
      experimentNameGeneratedAt: getExperimentNameGeneratedAtDraft(),
      experimentNameGeneratedModel: getExperimentNameGeneratedModelDraft(),
      snapshot: quiet ? getCurrentDraftSnapshot() : '',
      viewerRevision: getViewerRevision()
    };
    const run = commitChain.then(() => commitEntry(page, options));
    commitChain = run.catch(() => {});
    return run;
  }

  async function commitEntry(page, options = {}) {
    // Re-read the stored record: fields this page does not edit (state,
    // executedAt, links written by other modules) may have changed meanwhile.
    const editingEntry = findStoredEntry(page.entryId);
    const { entryId, project, protocol, selectedResultFiles } = page;
    const existingResultFiles = Array.isArray(editingEntry?.resultFiles)
      ? editingEntry.resultFiles.map((name) => String(name || '').trim()).filter(Boolean)
      : [];
    const existingResultFileRecords = Array.isArray(editingEntry?.resultFileRecords)
      ? editingEntry.resultFileRecords
        .filter((record) => record && typeof record === 'object')
        .map((record) => ({ ...record }))
      : [];
    const existingStorageFolder = String(editingEntry?.storageFolder || '').trim();
    const storageFolder = existingStorageFolder && isPathInsideRoot(state.settings.storagePath, existingStorageFolder)
      ? existingStorageFolder
      : buildNotebookFolderPath({
        storagePath: state.settings.storagePath,
        projectName: project.name,
        protocolName: protocol.name,
        cloningContext: editingEntry?.cloningContext,
        entryId
      });

    // Files are copied into storage before state changes, so a failed copy
    // aborts the save with nothing half-written.
    let importedResultFileRecords = [];
    try {
      await ensureStorageFolderExists(storageFolder, window.hikariApi?.ensureStorageDirectory?.bind(window.hikariApi));
      importedResultFileRecords = await persistImportedNotebookFiles({
        files: selectedResultFiles,
        storageFolder,
        storagePath: state.settings.storagePath,
        storeImportedFile: window.hikariApi?.storeImportedFile?.bind(window.hikariApi)
      });
    } catch (error) {
      showTransientNotice(String(error?.message || error || notebookText('notice.storeError')), { type: 'error' });
      return null;
    }

    const { resultFiles, resultFileRecords } = mergeImportedResultFiles({
      existingResultFiles,
      existingResultFileRecords,
      importedResultFileRecords,
      selectedResultFiles
    });

    const baseEntry = buildSaveableNotebookEntry({
      editingEntry,
      project,
      protocol,
      baseProtocol: page.baseProtocol,
      notebookType,
      entryId,
      values: page.values,
      resultText: page.resultText,
      resultTables: page.resultTables,
      toolCalculations: page.toolCalculations,
      sampleLinks: page.sampleLinks,
      resultFiles,
      resultFileRecords,
      storageFolder,
      currentExperimentName: page.currentExperimentName,
      nowIso: new Date().toISOString()
    });
    const experimentNameSource = page.experimentNameSource;
    const entry = {
      ...baseEntry,
      ...(page.carriedOver.length ? { carriedOver: page.carriedOver } : {}),
      experimentNameSource,
      experimentNameGeneratedAt: experimentNameSource === 'generated' ? page.experimentNameGeneratedAt : '',
      experimentNameGeneratedModel: experimentNameSource === 'generated' ? page.experimentNameGeneratedModel : '',
      agentAppendProposalIds: Array.from(new Set([
        ...(Array.isArray(editingEntry?.agentAppendProposalIds) ? editingEntry.agentAppendProposalIds : []),
        String(options.agentAppendProposalId || '').trim()
      ].filter(Boolean)))
    };

    // Merge over the stored record so fields this editor does not own (links
    // written by Gel, workflows, the agent) survive the save.
    const index = state.notebookEntries.findIndex((item) => item.id === entryId && matchesType(item));
    const previousName = index >= 0 ? state.notebookEntries[index].experimentName : null;
    if (index >= 0) {
      state.notebookEntries[index] = { ...state.notebookEntries[index], ...entry };
    } else {
      state.notebookEntries.push(entry);
    }
    const stored = index >= 0 ? state.notebookEntries[index] : entry;

    if (options.quiet) {
      persist();
      const stillOpen = getEditingEntryId() === entryId && getViewerRevision() === page.viewerRevision;
      if (stillOpen) {
        setSavedDraftSnapshot(page.snapshot);
        if (selectedResultFiles.length) {
          clearPendingNotebookResultFiles();
          renderResultFileAttachments(stored);
        }
        refreshViewerChrome(stored);
      }
      if (index < 0 || previousName !== stored.experimentName) entryListRenderer.renderEntries();
      if (typeof onNotebookEntriesChanged === 'function') {
        onNotebookEntriesChanged();
      }
      if (index < 0 && stored.notebookState === 'executed') onEntryExecuted(stored);
      return stored;
    }

    setEditingEntryId(entry.id);
    protocolEditor.setDraft(null);
    protocolEditor.setEditing(false);
    updateSaveButtonLabel();

    persist();
    clearPendingNotebookResultFiles();
    entryListRenderer.renderEntries();
    renderProtocolViewer({
      project,
      protocol: cloneProtocolSnapshot(protocol) || protocol,
      entry,
      isSavedEntry: true
    });
    if (typeof onNotebookEntriesChanged === 'function') {
      onNotebookEntriesChanged();
    }
    if (index < 0 && entry.notebookState === 'executed') onEntryExecuted(entry);
    return entry;
  }

  async function clarifyAndSaveEntry() {
    const source = String(notebookResult.value || '').trim();
    if (!source) {
      notebookNotice('notice.notesRequired', {}, { type: 'error' });
      return;
    }
    setNotebookSaveBusy(true, { clarify: true });
    try {
      const clarified = await clarifyNotebookNote({
        llm: state.settings?.llm,
        text: source
      });
      const combinedNote = buildClarifiedNotebookNote(source, clarified);
      notebookResult.value = combinedNote;
      const savedEntry = await saveEntry({
        resultText: combinedNote
      });
      if (!savedEntry) {
        const error = new Error(notebookText('notice.unableSave'));
        error.i18nKey = 'notebook.notice.unableSave';
        throw error;
      }
      notebookNotice('notice.clarified');
    } catch (error) {
      showTransientNotice(String(error?.message || error || notebookText('notice.clarifyError')), {
        type: 'error', ...(error?.i18nKey ? { i18nKey: error.i18nKey } : !error ? { i18nKey: 'notebook.notice.clarifyError' } : {})
      });
    } finally {
      setNotebookSaveBusy(false);
    }
  }

  return { saveEntry, clarifyAndSaveEntry };
}

export { createNotebookSaveEntry };
