import { createPresentation } from "../../../lib/i18n/presentation.js";
import "../localization.js";
const i18nUi = createPresentation("notebook");
import { setNotebookText, setNotebookAttribute, notebookMessage } from '../localization.js';
import { normalizeNotebookState, resolveEntryExperimentName } from '../entry/entry-helpers.js';
import { buildProtocolStepsHtml, buildViewerMetaHtml } from '../entry/viewer-renderer.js';
import { buildPlaceholderPrefill } from '../protocol/placeholder-prefill.js';
import { resolveSampleTypeForPlaceholder } from '../samples/sample-helpers.js';
import { isServerProjectReadOnly } from '../../../lib/server-project-context.js';

// Rendering the notebook page viewer and the project dashboard that replaces it,
// plus the save-button states those two views drive.
function createNotebookViewerRender({
  elements,
  notesPreview,
  onProjectDashboardRendered = () => {},
  state,
  safeText,
  selectionInsightsController,
  findDashboardProject,
  setPageStarterVisible,
  syncPageStarterProject,
  syncNotebookTitle,
  resetNotebookNameGenerationState,
  maybeGenerateNotebookPageName,
  markDraftSaved,
  notifyActiveNotebookPageChanged,
  seedSampleLinkDrafts,
  clearPendingNotebookResultFiles,
  renderResultFileAttachments,

  SAMPLE_PLACEHOLDER_TYPE_ALIASES,
  dropdownRenderer,
  entryListRenderer,
  projectDashboardRenderer,
  projectPaperFinderController,
  protocolEditor,
  resultTableController,
  resultFileAttachmentController,
  toolSidebarController,
  linkedWorkActions,
  sampleLinkMenu,
  getActiveEntry,
  resolveViewerProtocol,
  renderLinkedPreviews,
  setEditingEntryId,
  setActiveProjectDashboardId,
  setSavedDraftSnapshot,
  getSampleLinkDrafts,
  setSampleLinkDrafts,
  bumpViewerRevision = () => {},
  afterPendingSave = (run) => run()
} = {}) {
  const {
    notebookEmptyState,
    notebookProjectDashboard,
    notebookProjectSelect,
    notebookProtocolArea,
    notebookProtocolTitle,
    notebookProtocolMeta,
    notebookExperimentName,
    notebookResult,
    notebookSteps,
    saveNotebookBtn,
    clarifySaveNotebookBtn,
    notebookPageStatus,
    notebookSaveStatus,
    notebookProtocolSummary
  } = elements;
  const protocolSection = notebookSteps?.closest?.('details') || null;
  let summaryProtocol = null;

  // The state pill beside the title; a draft that was never saved has none.
  function syncPageStatus(entry) {
    if (!notebookPageStatus) return;
    const pageState = entry ? normalizeNotebookState(entry.notebookState) : '';
    notebookPageStatus.hidden = !pageState;
    if (!pageState) return;
    notebookPageStatus.dataset.state = pageState;
    setNotebookText(notebookPageStatus, `state.${pageState}`);
  }

  // Header bits that follow the stored record. An autosave refreshes only these,
  // so the page being typed in is never redrawn.
  function refreshViewerChrome(entry) {
    i18nUi.setHtml(notebookProtocolMeta, buildViewerMetaHtml({ entry }));
    syncPageStatus(entry);
    protocolEditor.syncControls(resolveViewerProtocol(entry), entry);
  }

  // The closed Protocol row still says what ran: name, step count, and the
  // values filled in. Read from the page, so it follows edits made since.
  function renderProtocolSummary() {
    if (!notebookProtocolSummary) return;
    const tokens = typeof notebookSteps?.querySelectorAll === 'function'
      ? [...notebookSteps.querySelectorAll('.inline-placeholder-token:not(.is-empty)')] : [];
    const filled = [...new Set(tokens.map((token) => String(token.textContent || '').trim()).filter(Boolean))].slice(0, 6);
    const count = Array.isArray(summaryProtocol?.steps) ? summaryProtocol.steps.length : 0;
    const name = String(summaryProtocol?.name || '').trim();
    i18nUi.setHtml(notebookProtocolSummary, [
      name ? `<span class="biology-notebook-protocol-summary-name">${safeText(name)}</span>` : '',
      count ? `<span class="biology-notebook-protocol-summary-count">${notebookMessage(count === 1 ? 'viewer.stepCount.one' : 'viewer.stepCount.other', { count })}</span>` : '',
      filled.length ? `<span class="biology-notebook-protocol-summary-values">${filled.map((value) => `<span>${safeText(value)}</span>`).join('')}</span>` : ''
    ].join(''));
  }
  protocolSection?.addEventListener?.('toggle', () => {
    if (!protocolSection.open) renderProtocolSummary();
  });


  function renderProtocolViewer({
    protocol,
    entry,
    isSavedEntry,
    experimentNameOverride = '',
    resultTableOverride = null,
    resultTablesOverride = null,
    preserveSelectedFiles = false,
    preserveToolCalculations = false,
    markSavedBaseline = true
  }) {
    bumpViewerRevision();
    hideProjectDashboard();
    setPageStarterVisible(!entry && !isSavedEntry);
    notebookProtocolArea.hidden = false;
    if (notebookEmptyState) {
      notebookEmptyState.hidden = true;
    }

    if (notebookExperimentName) {
      notebookExperimentName.value = String(experimentNameOverride || '').trim() || resolveEntryExperimentName(entry, protocol);
      notebookExperimentName.hidden = true;
    }
    resetNotebookNameGenerationState(entry, protocol);
    if (notebookProtocolTitle) {
      notebookProtocolTitle.hidden = false;
    }
    syncNotebookTitle(protocol);
    notebookProtocolMeta.removeAttribute?.('data-i18n');
    notebookProtocolMeta.removeAttribute?.('data-i18n-params');
    i18nUi.setHtml(notebookProtocolMeta, buildViewerMetaHtml({ entry }));
    syncPageStatus(entry);
    if (notebookSaveStatus) notebookSaveStatus.hidden = true;

    if (entry) {
      seedSampleLinkDrafts(entry);
    }
    i18nUi.setHtml(notebookSteps, buildProtocolStepsHtml({
      protocol,
      values: entry?.values || {},
      // Only a fresh page gets suggestions; an existing page shows what was recorded.
      prefill: entry ? {} : buildPlaceholderPrefill({
        protocol,
        entries: state.notebookEntries,
        resolveType: (name) => resolveSampleTypeForPlaceholder(name, SAMPLE_PLACEHOLDER_TYPE_ALIASES)
      }),
      safeText,
      settings: state.settings || {},
      samplePlaceholderTypeAliases: SAMPLE_PLACEHOLDER_TYPE_ALIASES,
      getSampleLink: (key) => getSampleLinkDrafts().get(key)
    }));
    summaryProtocol = protocol;
    renderProtocolSummary();
    // An executed page opens on its results; planned and suggested pages keep
    // the steps open because that is where the work happens.
    if (protocolSection) protocolSection.open = !(entry && normalizeNotebookState(entry.notebookState) === 'executed');

    notebookResult.value = entry?.result || '';
    notesPreview?.refresh({ reset: true });
    resultTableController.renderEditor(resultTablesOverride ?? resultTableOverride ?? entry?.resultTables ?? entry?.resultTable ?? null);
    if (entry) {
      toolSidebarController.setCalculations(entry.toolCalculations || [], entry.id);
    } else if (!preserveToolCalculations) {
      // One unsaved draft at a time, so every draft shares a page identity: the
      // first save of a draft is the same page, not a new one.
      toolSidebarController.setCalculations([], 'draft');
    } else {
      toolSidebarController.renderCalculations();
    }
    if (!preserveSelectedFiles) {
      clearPendingNotebookResultFiles();
    }
    renderResultFileAttachments(entry);
    renderLinkedPreviews(entry);
    updateSaveButtonLabel();
    protocolEditor.syncControls(protocol, entry);
    syncViewerVisibility();
    selectionInsightsController?.refreshHost?.('biology-notebook-protocol');
    if (markSavedBaseline) {
      markDraftSaved();
    }
    notifyActiveNotebookPageChanged();
    void maybeGenerateNotebookPageName();
  }

  function hideProjectDashboard() {
    setActiveProjectDashboardId('');
    loadPaperFinderForProject(null);
    if (!notebookProjectDashboard) {
      return;
    }
    notebookProjectDashboard.hidden = true;
    i18nUi.setHtml(notebookProjectDashboard, '');
  }

  function showProjectDashboard(projectId, projectName = '') {
    return afterPendingSave(() => showProjectDashboardNow(projectId, projectName));
  }

  function showProjectDashboardNow(projectId, projectName = '') {
    const project = findDashboardProject(projectId, projectName);
    if (!project || !notebookProjectDashboard) {
      return;
    }

    clearViewer({ preserveProjectDashboard: true });
    setActiveProjectDashboardId(project.id);
    notebookProjectSelect.value = project.id;
    dropdownRenderer.renderProtocolOptions('', { triggerChange: false });
    syncPageStarterProject();
    projectDashboardRenderer.renderDashboardInto(notebookProjectDashboard, project.id, {
      includeEditAction: false,
      contributionHeadingId: 'biology-notebook-project-contribution-heading'
    });
    renderProjectDashboardActions(project);
    onProjectDashboardRendered();
    notebookProjectDashboard.hidden = false;
    loadPaperFinderForProject(project);
    syncViewerVisibility();
    entryListRenderer.renderEntries();
    notifyActiveNotebookPageChanged();
  }

  function loadPaperFinderForProject(project) {
    void projectPaperFinderController.load(isServerProjectReadOnly(state) ? null : project);
  }

  function renderProjectDashboardActions(project) {
    if (!notebookProjectDashboard || !project) {
      return;
    }
    const heroSection = notebookProjectDashboard.querySelector('.project-dashboard-hero');
    if (!heroSection) {
      return;
    }
    let actionsContainer = heroSection.querySelector('.project-dashboard-actions');
    if (!actionsContainer) {
      actionsContainer = document.createElement('div');
      actionsContainer.className = 'project-dashboard-actions';
      heroSection.appendChild(actionsContainer);
    }

    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'ghost-btn';
    exportBtn.id = 'biology-notebook-project-export-pdf-btn';
    setNotebookText(exportBtn, 'project.export');
    exportBtn.addEventListener('click', () => {
      const entries = projectDashboardRenderer.getProjectNotebookEntries(project) || [];
      exportBtn.disabled = true;
      setNotebookText(exportBtn, 'project.exporting');
      Promise.resolve(linkedWorkActions.exportProjectPagesPdf({ project, entries }))
        .catch((error) => {
          console.error('Failed to export project notebook PDF:', error);
        })
        .finally(() => {
          exportBtn.disabled = false;
          setNotebookText(exportBtn, 'project.export');
        });
    });
    actionsContainer.appendChild(exportBtn);
  }

  function clearViewer({ preserveProjectDashboard = false } = {}) {
    if (!preserveProjectDashboard) {
      hideProjectDashboard();
    }
    bumpViewerRevision();
    setPageStarterVisible(true);
    notebookProtocolArea.hidden = true;
    syncPageStatus(null);
    if (notebookSaveStatus) notebookSaveStatus.hidden = true;
    protocolEditor.clearDraft();
    setSampleLinkDrafts(new Map());
    sampleLinkMenu.close();
    i18nUi.setHtml(notebookSteps, '');
    notebookSteps.hidden = false;
    notebookResult.value = '';
    notesPreview?.refresh({ reset: true });
    clearPendingNotebookResultFiles();
    resultFileAttachmentController.clear();
    resultTableController.renderEditor(null);
    toolSidebarController.setCalculations([], '');
    if (notebookExperimentName) {
      notebookExperimentName.value = '';
      notebookExperimentName.hidden = true;
    }
    if (notebookProtocolTitle) {
      i18nUi.setText(notebookProtocolTitle, '');
      notebookProtocolTitle.hidden = false;
    }
    resetNotebookNameGenerationState(null, null);
    setNotebookText(notebookProtocolMeta, 'viewer.choose');
    setEditingEntryId(null);
    protocolEditor.syncControls(null, null);
    renderLinkedPreviews(null);
    updateSaveButtonLabel();
    syncViewerVisibility();
    setSavedDraftSnapshot('');
    notifyActiveNotebookPageChanged();
  }

  function syncViewerVisibility() {
    const hasViewer = !notebookProtocolArea.hidden || Boolean(notebookProjectDashboard && !notebookProjectDashboard.hidden);
    if (notebookEmptyState) {
      notebookEmptyState.hidden = hasViewer;
    }
  }

  function updateSaveButtonLabel() {
    if (!saveNotebookBtn) {
      return;
    }
    setNotebookSaveButtonLabel('action.save');
    if (clarifySaveNotebookBtn) {
      setNotebookText(clarifySaveNotebookBtn, 'action.clarify');
    }
    protocolEditor.syncControls(resolveViewerProtocol(getActiveEntry()), getActiveEntry());
  }

  function setNotebookSaveBusy(isBusy, { clarify = false } = {}) {
    if (saveNotebookBtn) {
      saveNotebookBtn.disabled = isBusy;
      setNotebookSaveButtonLabel(isBusy && !clarify ? 'action.saving' : 'action.save');
    }
    if (clarifySaveNotebookBtn) {
      clarifySaveNotebookBtn.disabled = isBusy;
      setNotebookText(clarifySaveNotebookBtn, isBusy && clarify ? 'action.clarifying' : 'action.clarify');
    }
  }

  function setNotebookSaveButtonLabel(label) {
    if (!saveNotebookBtn) {
      return;
    }
    // A menu item with its own visible label: no hover caption.
    setNotebookAttribute(saveNotebookBtn, 'aria-label', label);
    saveNotebookBtn.removeAttribute('title');
    const accessibleLabel = saveNotebookBtn.querySelector('.sr-only');
    if (accessibleLabel) {
      setNotebookText(accessibleLabel, label);
    }
  }

  return {
    renderProtocolViewer,
    refreshViewerChrome,
    hideProjectDashboard,
    showProjectDashboard,
    loadPaperFinderForProject,
    renderProjectDashboardActions,
    clearViewer,
    syncViewerVisibility,
    updateSaveButtonLabel,
    setNotebookSaveBusy,
    setNotebookSaveButtonLabel
  };
}

export { createNotebookViewerRender };
