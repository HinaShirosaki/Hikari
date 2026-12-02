'use strict';
function createWorkflowRemote(request) {
  function query(projectKey, workflowId) {
    if (!/^[a-f0-9]{64}$/.test(projectKey || '')) throw new Error('Invalid project key.');
    if (workflowId !== undefined && (typeof workflowId !== 'string' || !workflowId || workflowId.length > 220)) throw new Error('Invalid workflow id.');
    return new URLSearchParams({ projectKey, ...(workflowId === undefined ? {} : { workflowId }) });
  }
  function view(value, projectKey, workflowId) {
    if (value.protocol !== 1 || value.projectKey !== projectKey || value.workflowId !== workflowId
      || !/^[a-f0-9]{64}$/.test(value.structureRevision || '') || !/^[a-f0-9]{64}$/.test(value.revision || '')
      || typeof value.canEdit !== 'boolean' || !Array.isArray(value.participants) || value.participants.length > 1001
      || !Array.isArray(value.runs) || value.runs.length > 1000 || !Array.isArray(value.branches) || !Array.isArray(value.blocks)
      || value.runs.some(run => !Array.isArray(run.steps) || run.steps.length > 1000 || !/^[a-f0-9]{64}$/.test(run.revision || '')
        || run.steps.some(step => !/^[a-f0-9]{64}$/.test(step.revision || '') || !['not_done', 'pending', 'completed', 'failed'].includes(step.status)))) throw new Error('Invalid shared workflow response.');
    return value;
  }
  return {
    async workflows(projectKey) {
      const result = await request(`v1/workflows?${query(projectKey)}`);
      if (result.protocol !== 1 || result.projectKey !== projectKey || !Array.isArray(result.workflows) || result.workflows.length > 20000) throw new Error('Invalid workflow list.');
      return result;
    },
    async workflow(projectKey, workflowId) { return view(await request(`v1/workflows/view?${query(projectKey, workflowId)}`), projectKey, workflowId); },
    async workflowChange(input) {
      query(input.projectKey, input.workflowId);
      return view(await request('v1/workflows/change', { method: 'POST', body: JSON.stringify(input), headers: { 'Content-Type': 'application/json' } }), input.projectKey, input.workflowId);
    }
  };
}
module.exports = { createWorkflowRemote };
