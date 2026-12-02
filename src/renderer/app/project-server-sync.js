import { createDashboardRecords } from '../modules/biology-notebook/project/dashboard-records.js';
import { projectFolderPath, protocolFolderPath } from '../../shared/storage-layout.mjs';
import { createSharedWorkspaceHandler } from './shared-project-workspace.js';
import { getServerProjectContext, isServerProjectReadOnly } from '../lib/server-project-context.js';
import { getNotebookSource } from '../lib/notebook-source.js';

const asArray = value => Array.isArray(value) ? value : [];
function references(value, ids, depth = 0) {
  if (depth > 50 || value === null) return;
  if (typeof value === 'string') ids.add(value);
  else if (typeof value === 'object') Object.values(value).forEach(child => references(child, ids, depth + 1));
}

// Reuse the Notebook dashboard's membership rules, then include every referenced
// record and the complete on-disk project folder, including DNA and attachments.
export function buildProjectSnapshots(state) {
  const dashboard = createDashboardRecords({ state });
  return asArray(state.projects).map(project => {
    const pages = dashboard.getProjectNotebookEntries(project), pageIds = new Set(pages.map(page => page.id));
    const assays = dashboard.getProjectAssays(project, pageIds);
    const collections = {
      notebookEntries: pages,
      assays,
      gelAnalyses: dashboard.getProjectGelAnalyses(project, pageIds),
      workflows: dashboard.getProjectWorkflows(project, pageIds),
      papers: dashboard.getProjectPapers(project, pageIds, pages),
      samples: dashboard.getProjectSamples(project, pages, assays),
      protocols: [], workflowTemplates: [], chemicals: [], primerLibrary: [],
      paperExperimentLinks: asArray(state.paperExperimentLinks).filter(link => pageIds.has(link.entryId) || dashboard.recordMatchesProject(link, project))
    };
    const candidates = { ...Object.fromEntries(Object.keys(collections).map(key => [key, asArray(state[key])])),
      gelAnalyses: collections.gelAnalyses, chemicals: asArray(state.labInventory?.chemicals) };
    for (const [key, records] of Object.entries(candidates)) for (const record of records) {
      if (!(key==='workflowTemplates'&&record.shared) && dashboard.recordMatchesProject(record, project) && !collections[key].includes(record)) collections[key].push(record);
    }
    let changed = true;
    while (changed) {
      changed = false;
      const ids = new Set(); references(project, ids); references(collections, ids);
      for (const [key, records] of Object.entries(candidates)) for (const record of records) {
        if (!(key==='workflowTemplates'&&record.shared) && record?.id && ids.has(record.id) && !collections[key].some(item => item.id === record.id)) { collections[key].push(record); changed = true; }
      }
    }
    const folders = [projectFolderPath(project.name), ...collections.protocols.map(protocolFolderPath)];
    for (const record of [...collections.workflows, ...collections.workflowTemplates]) {
      if (record.relativeFolderPath) folders.push(`Workflow/${record.relativeFolderPath}`);
    }
    for (const record of [project, ...Object.values(collections).flat()]) {
      for (const field of ['storageFolder', 'storageRelativeFolder', 'storageFolderPath', 'folderPath']) if (record?.[field]) folders.push(record[field]);
    }
    return structuredClone({ project, collections, folders });
  });
}

export function installProjectServerSync({ state, api, isReady, flushPendingSaves = async () => {}, persist, render, isEditing, openWorkspace,
  windowObject, documentObject }) {
  if (!api?.onServerProjectSync || !api.respondToServerProjectSync) return () => {};
  const workspace = createSharedWorkspaceHandler({ state, snapshots: () => buildProjectSnapshots(state), persist, render, isEditing, openWorkspace, windowObject, documentObject });
  const templates = createSharedWorkflowTemplateHandler({state,isReady,persist,render,isEditing:()=>isEditing?.() || documentObject?.querySelector?.('#workflow-management-view .workflow-main-editor-panel')?.hidden===false});
  return api.onServerProjectSync(async request => {
    try {
      if (['notebookSourceOpen', 'notebookSourceClose'].includes(request.stage)) {
        const source = getNotebookSource(state);
        if (!source) throw new Error('Wait for Notebook to finish loading.');
        if (request.stage === 'notebookSourceClose') { source.close(false); await api.respondToServerProjectSync({ id: request.id, result: { applied: true } }); return; }
        if (isEditing()) throw new Error('Save or close open drafts before viewing an online Notebook.');
        const context = request.context;
        const call = async (action, input = {}) => {
          const response = await api.serverSync({ pluginId: context.providerId, action, params: { key: context.key, revision: context.revision, sessionId: context.sessionId, ...input } });
          if (!response?.ok) throw new Error(response?.error || 'Online Notebook request failed.');
          return response.result;
        };
        const result = source.open({ context, index: request.index, provider: {
          listPages: input => call('streamPages', input), readPage: id => call('streamPage', { id }),
          listAssets: input => call('streamAssets', input), readAsset: path => call('streamFile', { path }), close: () => call('streamClose')
        } });
        await api.respondToServerProjectSync({ id: request.id, result }); return;
      }
      if (['templateCapture','templateApply'].includes(request.stage)) {
        await api.respondToServerProjectSync({id:request.id,result:await templates(request)});return;
      }
      if (request.stage === 'endApply') {
        await api.respondToServerProjectSync({ id: request.id, result: await workspace(request) }); return;
      }
      if (!isReady() || !state.settings?.storagePath) {
        await api.respondToServerProjectSync({ id: request.id, result: { ready: false } }); return;
      }
      if (request.stage === 'context') {
        await api.respondToServerProjectSync({ id: request.id, result: { ready: true, storagePath: state.settings.storagePath, context: getServerProjectContext(state) } }); return;
      }
      const root = state.settings.storagePath;
      const saved = isServerProjectReadOnly(state) ? null : await flushPendingSaves();
      if (saved?.ok === false) throw new Error(saved.error || 'Save the workspace before publishing projects.');
      if (root !== state.settings.storagePath) throw new Error('Workspace changed while publishing projects.');
      if (request.stage !== 'capture') {
        await api.respondToServerProjectSync({ id: request.id, result: await workspace(request) }); return;
      }
      await api.respondToServerProjectSync({ id: request.id, result: {
        ready: true, storagePath: root, readOnly: isServerProjectReadOnly(state), context: getServerProjectContext(state),
        projects: isServerProjectReadOnly(state) ? [] : buildProjectSnapshots(state)
      } });
    } catch (error) { await api.respondToServerProjectSync({ id: request.id, error: String(error.message || error) }); }
  });
}
import { createSharedWorkflowTemplateHandler } from './shared-workflow-template-sync.js';
