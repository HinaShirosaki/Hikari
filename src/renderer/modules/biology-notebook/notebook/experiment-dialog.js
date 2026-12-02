import { createPresentation } from "../../../lib/i18n/presentation.js";
import "../localization.js";
const i18nUi = createPresentation("notebook");
import { notebookText, setNotebookText, notebookNotice } from '../localization.js';
import { createExperimentProtocolPicker } from './protocol-picker.js';

// The New Experiment dialog: picking a project and protocol, searching the
// protocol list, and starting the page once both are chosen.
function createExperimentDialog({
  state,
  safeText,
  dropdownRenderer,
  elements,
  findSelectedProject,
  syncPageStarterProject,
  onProtocolChange,
  setEditingEntryId,
  getActiveProjectDashboardId,
  onCreateWorkflowProcess = () => null,
  onOpenWorkflowProcess = () => {}
} = {}) {
  const {
    notebookProjectSelect,
    notebookProtocolSelect,
    notebookProtocolSearchInput,
    notebookExperimentDialogOverlay,
    notebookExperimentDialogStatus,
    notebookExperimentStartBtn,
    notebookNewExperimentBtn
  } = elements;
  const isWorkflow = () => Boolean(elements.notebookExperimentKindWorkflow?.checked);
  const selectedWorkflow = () => (state.workflowTemplates || []).find((item) => item.id === elements.notebookExperimentWorkflow?.value);
  const protocolPicker = createExperimentProtocolPicker({
    state, elements, safeText, dropdownRenderer,
    hasProject: () => Boolean(findSelectedProject()),
    isOpen: isExperimentDialogOpen,
    onSelectionChange: syncExperimentDialogControls
  });
  function syncKind() {
    const workflow = isWorkflow();
    if (elements.notebookExperimentProtocolFields) elements.notebookExperimentProtocolFields.hidden = workflow;
    if (elements.notebookExperimentWorkflowFields) elements.notebookExperimentWorkflowFields.hidden = !workflow;
    syncExperimentDialogControls();
  }
  elements.notebookExperimentKind?.addEventListener('change', syncKind);
  elements.notebookExperimentWorkflow?.addEventListener('change', syncExperimentDialogControls);
  let experimentDialogPreviousSelection = null;
  let experimentDialogWorkspaceProjectId = '';

  function findSelectedProtocol() {
    return state.protocols.find((item) => item.id === notebookProtocolSelect.value) || null;
  }

  function isExperimentDialogOpen() {
    return Boolean(notebookExperimentDialogOverlay && !notebookExperimentDialogOverlay.hidden);
  }

  function setExperimentDialogStatus(key = 'empty', { error = false } = {}) {
    if (error && key) {
      notebookNotice(key, {}, { type: 'error' });
    }
    if (!notebookExperimentDialogStatus) {
      return;
    }
    setNotebookText(notebookExperimentDialogStatus, key || 'empty');
    notebookExperimentDialogStatus.classList.toggle('is-error', Boolean(error));
  }

  function syncExperimentDialogControls() {
    const project = findSelectedProject();
    const protocol = isWorkflow() ? selectedWorkflow() : findSelectedProtocol();
    if (notebookExperimentStartBtn) {
      notebookExperimentStartBtn.disabled = !project || !protocol || (isWorkflow() && !protocol.blocks?.length);
      setNotebookText(notebookExperimentStartBtn, isWorkflow() ? 'experiment.startProcess' : 'experiment.start');
    }
    if (!isExperimentDialogOpen()) {
      return;
    }
    if (!project) {
      setExperimentDialogStatus('experiment.chooseProject');
      return;
    }
    if (isWorkflow()) {
      setExperimentDialogStatus(!state.workflowTemplates?.length ? 'experiment.createTemplate' : protocol && !protocol.blocks?.length ? 'experiment.emptyTemplate' : '');
      return;
    }
    if (!protocol) {
      const fromWorkspace = project.id === experimentDialogWorkspaceProjectId;
      setExperimentDialogStatus(
        fromWorkspace
          ? ''
          : 'experiment.chooseProtocol'
      );
      return;
    }
    setExperimentDialogStatus('');
  }

  function renderExperimentProtocolResults() {
    protocolPicker.render();
  }

  function restoreExperimentDialogSelection() {
    const previous = experimentDialogPreviousSelection;
    if (!previous || !notebookProjectSelect || !notebookProtocolSelect) {
      return;
    }
    notebookProjectSelect.value = previous.projectId;
    if (notebookProtocolSearchInput) {
      notebookProtocolSearchInput.value = previous.protocolSearch;
    }
    dropdownRenderer.renderProtocolOptions(previous.protocolId, { triggerChange: false });
    renderExperimentProtocolResults();
    syncPageStarterProject();
  }

  function closeExperimentDialog({ restoreSelection = true, returnFocus = true } = {}) {
    if (!isExperimentDialogOpen()) {
      return;
    }
    if (restoreSelection) {
      restoreExperimentDialogSelection();
    }
    notebookExperimentDialogOverlay.hidden = true;
    protocolPicker.clear();
    setExperimentDialogStatus('');
    experimentDialogPreviousSelection = null;
    experimentDialogWorkspaceProjectId = '';
    if (returnFocus) {
      notebookNewExperimentBtn?.focus?.();
    }
  }

  function openExperimentDialog(options = {}) {
    if (!notebookExperimentDialogOverlay || !notebookProjectSelect || !notebookProtocolSelect) {
      return;
    }
    experimentDialogPreviousSelection = {
      projectId: String(notebookProjectSelect.value || ''),
      protocolId: String(notebookProtocolSelect.value || ''),
      protocolSearch: String(notebookProtocolSearchInput?.value || '')
    };
    experimentDialogWorkspaceProjectId = String(options.projectId || getActiveProjectDashboardId() || notebookProjectSelect.value || '');
    if (elements.notebookExperimentKindProtocol) elements.notebookExperimentKindProtocol.checked = options.kind !== 'workflow';
    if (elements.notebookExperimentKindWorkflow) elements.notebookExperimentKindWorkflow.checked = options.kind === 'workflow';
    if (elements.notebookExperimentWorkflow) {
      i18nUi.setHtml(elements.notebookExperimentWorkflow, `<option value="" data-i18n="notebook.experiment.chooseTemplate">${notebookText('experiment.chooseTemplate')}</option>` + (state.workflowTemplates || []).map((item) => `<option value="${safeText(item.id)}"${item.name ? '' : ' data-i18n="notebook.experiment.untitledTemplate"'}>${safeText(item.name || notebookText('experiment.untitledTemplate'))}</option>`).join(''));
      elements.notebookExperimentWorkflow.value = options.templateId || '';
    }
    if (elements.notebookExperimentProcessName) elements.notebookExperimentProcessName.value = '';
    syncKind();

    dropdownRenderer.renderProjectOptions();
    const hasWorkspaceProject = state.projects.some((project) => project.id === experimentDialogWorkspaceProjectId);
    notebookProjectSelect.value = hasWorkspaceProject ? experimentDialogWorkspaceProjectId : '';
    notebookProtocolSelect.value = '';
    if (notebookProtocolSearchInput) {
      notebookProtocolSearchInput.value = '';
    }
    dropdownRenderer.renderProtocolOptions('', { triggerChange: false });
    notebookExperimentDialogOverlay.hidden = false;
    renderExperimentProtocolResults();
    syncExperimentDialogControls();

    const focusField = () => {
      if (!isExperimentDialogOpen()) return;
      const field = !findSelectedProject() ? notebookProjectSelect : isWorkflow() ? elements.notebookExperimentWorkflow : notebookProtocolSearchInput;
      field?.focus?.();
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(focusField);
    } else {
      focusField();
    }
  }

  function onExperimentProjectChange() {
    if (notebookProtocolSelect) {
      notebookProtocolSelect.value = '';
    }
    dropdownRenderer.renderProtocolOptions('', { triggerChange: false });
    renderExperimentProtocolResults();
    syncExperimentDialogControls();
  }

  function onExperimentProtocolSearch() {
    dropdownRenderer.renderProtocolOptions('', { triggerChange: false });
    renderExperimentProtocolResults();
    syncExperimentDialogControls();
  }

  function startExperiment(event) {
    event?.preventDefault?.();
    const project = findSelectedProject();
    if (isWorkflow()) {
      const template = selectedWorkflow();
      if (!project || !template?.blocks?.length) {
        setExperimentDialogStatus('experiment.requireTemplate', { error: true });
        return;
      }
      const process = onCreateWorkflowProcess({ templateId: template.id, projectId: project.id, workflowName: elements.notebookExperimentProcessName?.value.trim() || '' });
      if (!process) {
        setExperimentDialogStatus('experiment.processError', { error: true });
        return;
      }
      closeExperimentDialog({ restoreSelection: true, returnFocus: false });
      onOpenWorkflowProcess(process.id);
      return;
    }
    const protocol = findSelectedProtocol();
    if (!project || !protocol) {
      setExperimentDialogStatus('experiment.requireBoth', { error: true });
      if (!project) {
        notebookProjectSelect?.focus?.();
      } else {
        notebookProtocolSearchInput?.focus?.();
      }
      return;
    }

    closeExperimentDialog({ restoreSelection: false, returnFocus: false });
    setEditingEntryId(null);
    onProtocolChange();
  }

  return {
    findSelectedProtocol,
    isExperimentDialogOpen,
    setExperimentDialogStatus,
    syncExperimentDialogControls,
    renderExperimentProtocolResults,
    restoreExperimentDialogSelection,
    closeExperimentDialog,
    openExperimentDialog,
    onExperimentProjectChange,
    onExperimentProtocolSearch,
    startExperiment
  };
}

export { createExperimentDialog };
