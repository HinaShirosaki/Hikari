import { createPresentation } from "../../../lib/i18n/presentation.js";
import "../localization.js";
const i18nUi = createPresentation("notebook");
import { getGelAnalyses } from '../../../lib/gel-records.js';
import { findLatestLinkedRecord } from '../linked-previews.js';
import {
  buildLinkedAssayPreviewHtml,
  buildLinkedGelPreviewHtml
} from '../results/linked-previews-renderer.js';

// Linked assay/gel previews under Results, the entry-list click routing, and
// opening a saved page back into the editor (plus export and print).
function createNotebookEntryActions({
  state,
  safeText,
  elements,
  dropdownRenderer,
  entryListRenderer,
  protocolEditor,
  linkedWorkActions,
  previewImageLoader,
  getActiveEntry,
  showProjectDashboard,
  onOpenWorkflowProcess,
  clearViewer,
  renderProtocolViewer,
  getEditingEntryId,
  setEditingEntryId,
  getLinkedPreviewRenderToken,
  setLinkedPreviewRenderToken,
  saveEntry,
  matchesType,
  getEntryProject,
  getEntryProtocol,
  syncPageStarterProject,
  onProtocolChange,
  // Runs a step after the open page is saved; see notebook/autosave.js.
  afterPendingSave = (run) => run()
} = {}) {
  const {
    notebookProjectSelect,
    notebookProtocolArea,
    notebookLinkedResults
  } = elements;

  const linkedPreviewOpen = new Map();
  function rememberLinkedPreviewState() {
    notebookLinkedResults?.querySelectorAll('details[data-notebook-linked-result]').forEach(section => {
      linkedPreviewOpen.set(section.dataset.notebookLinkedResult, section.open);
    });
  }
  // Native disclosure events do not bubble; capture them before a page switch
  // clears the viewer. This is view state, independent of notebook autosaves.
  notebookLinkedResults?.addEventListener('toggle', event => {
    const key = event.target?.dataset?.notebookLinkedResult;
    if (key) linkedPreviewOpen.set(key, event.target.open);
  }, true);

  async function renderLinkedPreviews(entry = null) {
    if (!notebookLinkedResults) {
      return;
    }

    rememberLinkedPreviewState();
    const renderToken = getLinkedPreviewRenderToken() + 1;
    setLinkedPreviewRenderToken(renderToken);

    const activeEntry = entry || getActiveEntry();
    if (!activeEntry?.id) {
      i18nUi.setHtml(notebookLinkedResults, '');
      return;
    }

    const linkedGel = findLatestLinkedRecord(getGelAnalyses(state), activeEntry.id);
    const linkedAssay = findLatestLinkedRecord(state.assays, activeEntry.id);
    const gelPreview = linkedGel ? await previewImageLoader.resolveGelPreviewImage(linkedGel) : '';
    if (renderToken !== getLinkedPreviewRenderToken()) return;
    rememberLinkedPreviewState();
    const parts = [];

    if (linkedGel) {
      parts.push(buildLinkedGelPreviewHtml(linkedGel, gelPreview, safeText, {
        open: linkedPreviewOpen.get(`gel:${linkedGel.id}`) !== false
      }));
    }
    if (linkedAssay) {
      parts.push(buildLinkedAssayPreviewHtml(linkedAssay, safeText, {
        open: linkedPreviewOpen.get(`assay:${linkedAssay.id}`) !== false
      }));
    }

    if (renderToken !== getLinkedPreviewRenderToken()) {
      return;
    }

    i18nUi.setHtml(notebookLinkedResults, parts.length
      ? parts.join('')
      : '');
  }

  async function ensureNotebookEntryForLinkedWork({ save = false } = {}) {
    const existingEntry = getActiveEntry();
    if (existingEntry) {
      return save ? saveEntry() : existingEntry;
    }
    // No page in the viewer (project dashboard or empty state): the dropdowns
    // still hold the last protocol, so saving here would mint a stray page.
    if (notebookProtocolArea?.hidden) {
      return null;
    }
    return saveEntry();
  }

  function onEntryListClick(event) {
    const entryButton = event?.target?.closest?.('[data-notebook-entry-id]')
      || (event?.target?.dataset?.notebookEntryId ? event.target : null);
    if (entryButton) {
      editEntry(entryButton.dataset.notebookEntryId);
      return;
    }

    const folderToggle = event?.target?.closest?.('[data-notebook-folder-toggle]')
      || (event?.target?.dataset?.notebookFolderToggle ? event.target : null);
    if (folderToggle) {
      entryListRenderer.toggleFolder(folderToggle.dataset.notebookFolderToggle);
      return;
    }

    const processFolder = event?.target?.closest?.('[data-notebook-process-id]')
      || (event?.target?.dataset?.notebookProcessId ? event.target : null);
    if (processFolder) {
      onOpenWorkflowProcess?.(processFolder.dataset.notebookProcessId);
      return;
    }

    const projectFolder = event?.target?.closest?.('[data-notebook-project-id]')
      || (event?.target?.dataset?.notebookProjectId ? event.target : null);
    if (!projectFolder) {
      return;
    }
    event?.preventDefault?.();
    showProjectDashboard(projectFolder.dataset.notebookProjectId, projectFolder.dataset.notebookProjectName);
  }

  // Export and print read the stored page, so the open page is saved first.
  function onExportButtonClick() {
    if (!getEditingEntryId()) {
      return;
    }
    afterPendingSave(() => { void linkedWorkActions.exportEntryPdf(getEditingEntryId()); });
  }

  function onPrintButtonClick() {
    if (!getEditingEntryId()) {
      return;
    }
    afterPendingSave(() => { void linkedWorkActions.exportEntryPdf(getEditingEntryId(), { print: true }); });
  }

  // Opening a page redraws the viewer from the stored record, so whatever the
  // open page holds is saved first.
  function editEntry(entryId) {
    return afterPendingSave(() => editEntryNow(entryId));
  }

  function editEntryNow(entryId) {
    const entry = state.notebookEntries.find((item) => item.id === entryId && matchesType(item));
    if (!entry) {
      return;
    }

    setEditingEntryId(entry.id);
    protocolEditor.clearDraft();
    const project = getEntryProject(entry);
    const protocol = getEntryProtocol(entry);
    const hasLiveProject = Boolean(project?.id && state.projects.some((item) => item.id === project.id));
    const hasLiveProtocol = Boolean(protocol?.id && state.protocols.some((item) => item.id === protocol.id));

    notebookProjectSelect.value = hasLiveProject ? project.id : '';
    dropdownRenderer.renderProtocolOptions(hasLiveProtocol ? protocol.id : '', { triggerChange: false });
    syncPageStarterProject();

    if (!project || !protocol) {
      clearViewer();
      entryListRenderer.renderEntries();
      return;
    }

    if (hasLiveProject && hasLiveProtocol) {
      onProtocolChange();
      return true;
    }

    renderProtocolViewer({
      project,
      protocol,
      entry,
      isSavedEntry: true
    });
    entryListRenderer.renderEntries();
    return true;
  }

  return {
    renderLinkedPreviews,
    ensureNotebookEntryForLinkedWork,
    onEntryListClick,
    onExportButtonClick,
    onPrintButtonClick,
    editEntry
  };
}

export { createNotebookEntryActions };
