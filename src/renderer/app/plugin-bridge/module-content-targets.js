// Fixed native surfaces, record IDs and navigation; plugins never supply selectors.
export function createModuleContentTargets({ state, doc, getModules, showView }) {
  const byId = id => doc?.getElementById?.(id);
  const slot = (module, name) => doc?.querySelector?.(`[data-plugin-module-slot="${module}.${name}"]`);
  const notebook = {
    tree: () => byId('biology-notebook-entry-list'), home: () => byId('biology-notebook-local-projects'),
    context: () => {
      const api = getModules()?.biologyNotebook, entryId = api?.getOpenEntryId?.() || '', source = api?.getSource?.();
      const page = source ? api.getOpenEntry?.() : state.notebookEntries?.find(page => page.id === entryId);
      return { pageVisible: byId('biology-notebook-protocol-area')?.hidden === false,
        selection: { entryId: page?.id || '', projectId: source?.projectId || page?.projectId || byId('biology-notebook-project-select')?.value || '' }, search: byId('biology-notebook-search')?.value || '' };
    },
    position: () => {
      const header = slot('notebook', 'header'), panel = slot('notebook', 'panel'), home = doc?.querySelector?.('[data-plugin-module-home="notebook.header"]');
      const area = byId('biology-notebook-protocol-area'), head = area?.querySelector('.biology-notebook-viewer-head');
      if (header && panel && home) {
        if (head && !area.hidden) { if (header.parentElement !== head) head.prepend(header); if (head.nextElementSibling !== panel) head.after(panel); }
        else { if (header.parentElement !== home) home.append(header); if (home.nextElementSibling !== panel) home.after(panel); }
      }
      return area?.hidden === false ? head?.querySelector('.biology-notebook-viewer-actions') : header;
    },
    open: input => {
      const api = getModules()?.biologyNotebook; if (!api) throw new Error('Wait for Notebook to finish loading.');
      if (api.getSource?.()) {
        if (input.activate !== false) showView('biology-notebook-view');
        if (input.entryId) return api.openEntry(input.entryId);
        return api.openProjectDashboard(input.projectId);
      }
      const page = state.notebookEntries?.find(page => page.id === input.entryId);
      if (!page && !state.projects?.some(project => project.id === input.projectId)) throw new Error('Native record is unavailable in this workspace.');
      if (input.activate !== false) showView('biology-notebook-view');
      if (page) api.openEntry(page.id); else api.openProjectDashboard(input.projectId);
      if (input.activate === false) { getModules()?.protocol?.restoreHistory?.(); getModules()?.workflowManagement?.restoreHistory?.(); }
    }
  };
  const workflow = {
    tree: () => byId('workflow-list'), home: () => byId('workflow-local-templates'),
    context: () => ({ pageVisible: getModules()?.workflowManagement?.getSelection?.().mode === 'list',
      selection: getModules()?.workflowManagement?.getSelection?.() || { workflowId: '', entryId: '', projectId: '', templateId: '', mode: '' },
      search: byId('workflow-search')?.value || '' }),
    position: () => doc?.querySelector?.('#workflow-management-view .workflow-execution-actions'),
    open: input => {
      const api = getModules()?.workflowManagement; if (!api) throw new Error('Wait for Workflow to finish loading.');
      const item = input.workflowId ? state.workflows?.find(item => item.id === input.workflowId)
        : state.workflows?.find(item => item.projectId === input.projectId);
      if (!item && (input.workflowId || !state.projects?.some(project => project.id === input.projectId))) throw new Error('Native record is unavailable in this workspace.');
      if (input.activate !== false) showView('workflow-management-view');
      if (item) api.openProcess(item.id); else api.render();
    }
  };
  return { notebook, workflow, slot };
}
