import { asArray } from '../../../lib/normalize.js';
import { escapeHtml } from '../../../lib/html.js';
import { dnaText } from '../localization.js';
import { getCloningSourceEntryId, resolveCloningNotebookProject } from '../cloning-notebook-context.js';

export function createCloningNotebookDestination({ state, appState, select, getDesignState, getBridge, getStoragePath, onChange }) {
  let sourceEntry = null;
  let revision = 0;
  let loading = false;
  let controlDisabled = false;
  const projects = () => asArray(appState?.projects);

  function getProject() {
    const design = getDesignState();
    return resolveCloningNotebookProject({ projects: projects(), projectId: design.notebookProjectId,
      entry: asArray(appState?.notebookEntries).find(entry => entry.id === design.notebookEntryId), sourceEntry });
  }

  function render(disabled = controlDisabled) {
    controlDisabled = disabled;
    if (!select) return;
    const choices = projects();
    const empty = choices.length ? 'cloning.chooseProject' : 'cloning.createProject';
    const html = `<option value="" data-i18n="dna.${empty}">${escapeHtml(dnaText(empty))}</option>` + choices.map(project =>
      `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)}</option>`).join('');
    if (select.innerHTML !== html) select.innerHTML = html;
    select.value = getProject()?.id || '';
    select.disabled = disabled || loading || !choices.length;
  }

  async function reset(source) {
    const token = ++revision;
    const id = getCloningSourceEntryId(source);
    sourceEntry = asArray(state.libraryEntries).find(entry => entry.id === id) || null;
    getDesignState().notebookProjectId = '';
    const bridge = getBridge();
    loading = Boolean(id && !sourceEntry && bridge?.sequenceLibraryGet && getStoragePath());
    render();
    if (!loading) return;
    try {
      // The library rail may currently show temporary entries only. Read the
      // template's identity without depending on that filter or loading DNA.
      const result = await bridge.sequenceLibraryGet({ storagePath: getStoragePath(), id, includeGbk: false, includeAlignments: false });
      if (token === revision && result?.ok && result.entry?.id === id) sourceEntry = result.entry;
    } finally {
      if (token === revision) { loading = false; render(); }
    }
  }

  select?.addEventListener('change', () => {
    const project = projects().find(project => project.id === select.value);
    if (!project) { render(); return; }
    const design = getDesignState();
    const existing = asArray(appState?.notebookEntries).find(entry => entry.id === design.notebookEntryId);
    // An explicit destination change starts a new set of pages. Existing
    // records and their attachment folders stay at their recorded destination.
    if (existing && existing.projectId !== project.id) design.notebookEntryId = '';
    design.notebookProjectId = project.id;
    onChange();
  });

  return { reset, render, getProject, isLoading: () => loading,
    requiredMessage: () => dnaText(projects().length ? 'cloning.chooseProject' : 'cloning.createProject') };
}
