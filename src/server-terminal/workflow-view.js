'use strict';

const { hash } = require('./files');
const failure = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const safeId = value => typeof value === 'string' && value.length > 0 && value.length <= 220 && !['__proto__', 'constructor', 'prototype'].includes(value);
const revision = value => hash(JSON.stringify(value));
const execution = import('./workflow-execution.mjs');

function workflowRecord(project, id) {
  if (!safeId(id)) throw failure('Invalid workflow id.');
  const records = (project.collections.workflows || []).filter(record => record.id === id && record.projectId === project.project.id);
  if (records.length !== 1) throw failure('Workflow was not found in this project.', 404);
  const workflow = records[0];
  if (!Array.isArray(workflow.blocks) || !workflow.blocks.length || workflow.blocks.length > 1000
    || !Array.isArray(workflow.links) || workflow.links.length > 5000
    || !Array.isArray(workflow.entries) || workflow.entries.length > 1000
    || workflow.blocks.length * workflow.entries.length > 10000) throw failure('Workflow requires 1–1,000 steps, at most 1,000 runs and at most 10,000 run steps.');
  const ids = new Set(workflow.blocks.map(block => block.id));
  if (ids.size !== workflow.blocks.length || [...ids].some(id => !safeId(id))
    || workflow.links.some(link => !ids.has(link.fromBlockId) || !ids.has(link.toBlockId))
    || new Set(workflow.entries.map(run => run.id)).size !== workflow.entries.length
    || workflow.entries.some(run => !safeId(run.id) || !object(run.stepStates || {}))) throw failure('Invalid workflow steps, links or runs.');
  // Cycles cannot be executed while satisfying every upstream dependency.
  const incoming = new Map([...ids].map(id => [id, 0])), next = new Map([...ids].map(id => [id, []]));
  for (const link of workflow.links) { incoming.set(link.toBlockId, incoming.get(link.toBlockId) + 1); next.get(link.fromBlockId).push(link.toBlockId); }
  const queue = [...ids].filter(id => !incoming.get(id)); let count = 0;
  while (queue.length) { const id = queue.pop(); count++; for (const child of next.get(id)) { incoming.set(child, incoming.get(child) - 1); if (!incoming.get(child)) queue.push(child); } }
  if (count !== ids.size) throw failure('Remove workflow dependency cycles in Hikari before starting a shared run.');
  return workflow;
}
function structureRevision(workflow) {
  return revision({ id: workflow.id, projectId: workflow.projectId, blocks: workflow.blocks, links: workflow.links });
}
function assignee(run, block, participants) {
  const value = Object.hasOwn(run.stepStates?.[block.id] || {}, 'assigneeId') ? run.stepStates[block.id].assigneeId : block.assigneeId;
  return participants.some(member => member.id === value) ? value : '';
}
function stepRevision(workflow, run, block, participants, structure = structureRevision(workflow)) {
  return revision({ structure, branches: run.activeBranchRootIds || [],
    state: run.stepStates?.[block.id] || null, assigneeId: assignee(run, block, participants) });
}
const title = (block, project) => block.type === 'protocol'
  ? ((project.collections.protocols || []).find(record => record.id === block.protocolId) || block.protocolSnapshot)?.name || 'Protocol'
  : block.text || 'Step';

async function workflowView(project, workflow, actor, participants) {
  const rules = await execution, layout = rules.buildWorkflowExecutionLayout(workflow), structure = structureRevision(workflow);
  const runs = workflow.entries.map(run => {
    const progress = rules.computeEntryProgress(run, layout);
    return { id: run.id, name: run.name, notes: run.notes || '', revision: revision(run), createdBy: run.createdBy || '',
      activeBranchRootIds: run.activeBranchRootIds || [],
      progress: { totalSteps: progress.totalSteps, completedSteps: progress.completedSteps, percentComplete: progress.percentComplete },
      steps: workflow.blocks.map(block => {
        const state = rules.getWorkflowStepState(run, block.id), raw = run.stepStates?.[block.id] || {};
        return { id: block.id, title: title(block, project), assigneeId: assignee(run, block, participants),
          status: state.status, result: state.result, values: state.values, updatedAt: state.updatedAt,
          updatedBy: raw.updatedBy || '', completedBy: raw.completedBy || '', completedAt: state.completedAt,
          resultFiles: state.resultFiles, notebookEntryId: state.notebookEntryId,
          active: progress.activeBlockIds.has(block.id), actionable: rules.isWorkflowStepOpenable(run, layout, block.id, progress.activeBlockIds),
          dependencies: (layout.upstream.get(block.id) || []).filter(id => progress.activeBlockIds.has(id)),
          revision: stepRevision(workflow, run, block, participants, structure) };
      }) };
  });
  const result = { protocol: 1, projectKey: project.key, projectRevision: project.revision, currentClientId: actor.id,
    canEdit: project.collaborative === true && project.canEdit === true, participants, workflowId: workflow.id,
    name: workflow.name, structureRevision: structure, revision: revision(workflow), runs,
    blocks: workflow.blocks.map(block => {
      const protocol = (project.collections.protocols || []).find(record => record.id === block.protocolId) || block.protocolSnapshot;
      return { id: block.id, instructions: block.type === 'protocol' ? (Array.isArray(protocol?.steps) ? protocol.steps : []).map(step => String(step.text || '')).join('\n') : String(block.text || ''),
        fields: (Array.isArray(protocol?.steps) ? protocol.steps : []).flatMap(step => (Array.isArray(step.placeholders) ? step.placeholders : [])
          .filter(field => safeId(field?.id)).map(field => ({ id: field.id, name: String(field.name || field.id) }))).slice(0, 200) };
    }),
    branches: layout.branches.map(branch => ({ id: branch.rootId, title: title(layout.blockById.get(branch.rootId), project) })) };
  if (Buffer.byteLength(JSON.stringify(result)) > 8 * 1024 * 1024) throw failure('Workflow view exceeds 8 MiB. Archive older runs in Hikari first.');
  return result;
}
module.exports = { failure, object, safeId, revision, execution, workflowRecord, structureRevision, assignee, stepRevision, workflowView };
