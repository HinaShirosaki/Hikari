'use strict';
const { randomUUID } = require('node:crypto');
const { failure } = require('./workflow-view');

// Commit the same linked Notebook record that a native Workflow step updates.
function updateWorkflowNotebook(project, workflow, run, block, state, now) {
  const pages = project.collections.notebookEntries ||= [];
  const existing = pages.find(page => page.id === state.notebookEntryId);
  if (existing && (existing.projectId !== project.project.id || existing.workflowContext?.workflowId !== workflow.id
    || existing.workflowContext?.workflowEntryId !== run.id || existing.workflowContext?.workflowBlockId !== block.id)) {
    throw failure('This step links to a different Notebook page. Repair its link in Hikari first.', 409);
  }
  const protocol = (project.collections.protocols || []).find(record => record.id === block.protocolId) || block.protocolSnapshot;
  const id = existing?.id || randomUUID(); state.notebookEntryId = id;
  const page = { ...existing, id, notebookType: 'biology', projectId: project.project.id, projectName: project.project.name,
    protocolId: protocol?.id || '', protocolName: protocol?.name || block.text || 'Workflow step',
    protocolSnapshot: protocol || existing?.protocolSnapshot || null,
    values: state.values || {}, result: state.result || '', resultFiles: state.resultFiles || [], resultFileRecords: state.resultFileRecords || [],
    assayIds: state.assayIds || [], gelAnalysisIds: state.gelAnalysisIds || [],
    storageFolder: existing?.storageFolder || '', createdAt: existing?.createdAt || now, updatedAt: now,
    notebookState: state.status === 'completed' ? 'executed' : 'planned', executedAt: state.completedAt || '',
    workflowContext: { workflowId: workflow.id, workflowName: workflow.name, workflowEntryId: run.id,
      workflowEntryName: run.name, workflowBlockId: block.id, workflowBlockTitle: protocol?.name || block.text || 'Step' } };
  project.collections.notebookEntries = [...pages.filter(page => page.id !== id), page];
  workflow.notebookEntryIds = [...new Set([...(workflow.notebookEntryIds || []), id])];
}
module.exports = { updateWorkflowNotebook };
