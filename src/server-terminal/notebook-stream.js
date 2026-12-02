'use strict';

const { relativePath } = require('./files');
const fail = (message, statusCode = 400) => { throw Object.assign(new Error(message), { statusCode }); };
const text = value => typeof value === 'string' ? value : '';

function pageSummary(entry) {
  return { id: entry.id, projectId: entry.projectId, projectName: entry.projectName,
    notebookType: entry.notebookType || 'biology', notebookState: entry.notebookState,
    experimentName: entry.experimentName || entry.protocolName || entry.protocolSnapshot?.name || 'Untitled page',
    protocolName: entry.protocolName, updatedAt: entry.updatedAt, workflowContext: entry.workflowContext };
}
function descriptor(project) {
  return { key: project.key, project: { id: project.project.id, name: project.project.name, description: project.project.description || '' },
    revision: project.revision, publishedAt: project.publishedAt, owner: project.owner, participants: project.participants,
    ownerId: project.ownerId, canEdit: project.canEdit, canShare: project.canShare,
    pageCount: (project.collections.notebookEntries || []).filter(entry => !entry.notebookType || entry.notebookType === 'biology').length, fileCount: project.files.length };
}
function paginate(items, params) {
  const limit = Number(params.get('limit') || 100), offset = Number(params.get('cursor') || 0);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0 || offset > 20000) fail('Invalid notebook page range.');
  return { items: items.slice(offset, offset + limit), nextCursor: offset + limit < items.length ? String(offset + limit) : '', total: items.length };
}
function createNotebookStream(projects) {
  async function projectFor(client, params) {
    const project = await projects.read(client, params.get('key'));
    const revision = params.get('revision');
    if (revision && project.revision !== revision) fail('Project changed. Refresh its online view.', 409);
    return project;
  }
  return {
    async list(client, params) {
      const project = await projectFor(client, params), query = text(params.get('query')).trim().toLowerCase();
      if (query.length > 500) fail('Notebook search is too long.');
      const entries = (project.collections.notebookEntries || []).filter(entry => typeof entry?.id === 'string' && (!entry.notebookType || entry.notebookType === 'biology'))
        .filter(entry => !query || [entry.experimentName, entry.protocolName, entry.result, entry.workflowContext?.workflowName].some(value => text(value).toLowerCase().includes(query)))
        .map(pageSummary).sort((a, b) => text(b.updatedAt).localeCompare(text(a.updatedAt)) || a.id.localeCompare(b.id));
      return { protocol: 1, ...descriptor(project), ...paginate(entries, params) };
    },
    async page(client, params) {
      const project = await projectFor(client, params), id = params.get('id');
      if (!id || id.length > 220) fail('Invalid notebook page.');
      const entry = (project.collections.notebookEntries || []).find(entry => entry.id === id && (!entry.notebookType || entry.notebookType === 'biology'));
      if (!entry) fail('Notebook page is unavailable.', 404);
      const protocol = entry.protocolSnapshot || (project.collections.protocols || []).find(protocol => protocol.id === entry.protocolId)
        || { id: entry.protocolId || id, name: entry.protocolName || entry.experimentName || 'Notebook', steps: [] };
      const paths = new Set((entry.resultFileRecords || []).flatMap(file => [file.path, file.relativePath]).filter(value => typeof value === 'string').map(value => value.replace(/^workspace:/, '')));
      const related = {};
      for (const name of ['assays', 'gelAnalyses', 'papers', 'samples']) related[name] = (project.collections[name] || []).filter(record =>
        [record.notebookEntryId, record.entryId, record.notebookId, record.notebookPageId].includes(id)
          || Object.values(entry.references || {}).some(ids => Array.isArray(ids) && ids.includes(record.id)));
      return { protocol: 1, ...descriptor(project), entry, notebookProtocol: protocol, related,
        files: project.files.filter(file => paths.has(file.path)) };
    },
    async assets(client, params) {
      const project = await projectFor(client, params), requested = params.get('path');
      if (requested) {
        const file = project.files.find(file => file.path === relativePath(requested));
        if (!file) fail('File is not part of this project.', 404);
        return { protocol: 1, key: project.key, revision: project.revision, file };
      }
      const query = text(params.get('query')).trim().toLowerCase();
      if (query.length > 500) fail('File search is too long.');
      return { protocol: 1, key: project.key, revision: project.revision,
        ...paginate(project.files.filter(file => !query || file.path.toLowerCase().includes(query)), params) };
    }
  };
}
module.exports = { createNotebookStream };
