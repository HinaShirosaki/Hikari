'use strict';
const { randomUUID } = require('node:crypto');
const { failure, object, revision, execution, workflowRecord, structureRevision, assignee, stepRevision, workflowView } = require('./workflow-view');
const { updateWorkflowNotebook } = require('./workflow-notebook');
const text = (value, limit, label) => {
  if (typeof value !== 'string' || value.length > limit) throw failure(`Invalid ${label}.`);
  return value.trim();
};
function values(input) {
  if (!object(input) || Object.keys(input).length > 200 || Object.entries(input).some(([key, value]) =>
    !key || key.length > 220 || ['__proto__', 'constructor', 'prototype'].includes(key) || typeof value !== 'string' || value.length > 10000)) throw failure('Invalid step values.');
  return { ...input };
}
function branches(input, layout) {
  if (!Array.isArray(input) || input.length > layout.branches.length || new Set(input).size !== input.length
    || input.some(id => !layout.branches.some(branch => branch.rootId === id))) throw failure('Invalid optional branches.');
  return [...input];
}
function checkRevision(input, expected) {
  if (input !== expected) throw failure('Workflow changed. Refresh before saving; your draft has been kept.', 409);
}
function ensureDependencies(run, layout, rules) {
  const active = new Set(rules.buildOrderedActiveBlockIds(layout, run));
  for (const id of active) {
    if (rules.getWorkflowStepState(run, id).status !== 'not_done' && !rules.isWorkflowStepOpenable(run, layout, id, active)) {
      throw failure('Complete upstream steps first. Reset downstream progress before reopening an upstream step.', 409);
    }
  }
}
function createWorkflowStore(projects, clients) {
  async function load(actor, key, id) {
    const project = await projects.read(actor, key), workflow = workflowRecord(project, id);
    const participants = await projects.participants(actor, key, await clients.load());
    return { project, workflow, participants };
  }
  return {
    async list(actor, key) {
      const project = await projects.read(actor, key);
      return { protocol: 1, projectKey: key, workflows: (project.collections.workflows || [])
        .filter(workflow => workflow.projectId === project.project.id).map(workflow => ({ id: workflow.id, name: workflow.name, runCount: workflow.entries?.length || 0 })) };
    },
    async view(actor, key, id) {
      const { project, workflow, participants } = await load(actor, key, id);
      return workflowView(project, workflow, actor, participants);
    },
    async change(actor, input) {
      if (!object(input)) throw failure('Invalid workflow change.');
      const { project, workflow, participants } = await load(actor, input.projectKey, input.workflowId);
      if (!project.canEdit) throw failure('Shared project editing permission is required.', 403);
      if (!project.collaborative) throw failure('Enable project sharing before running workflows together.', 409);
      const fields = { startRun: ['name', 'notes', 'activeBranchRootIds', 'structureRevision'],
        assign: ['runId', 'blockId', 'assigneeId', 'revision'], claim: ['runId', 'blockId', 'revision'],
        updateStep: ['runId', 'blockId', 'status', 'result', 'values', 'assigneeId', 'revision'],
        branches: ['runId', 'activeBranchRootIds', 'revision'] }[input.action];
      if (!fields || Object.keys(input).some(key => !['action', 'projectKey', 'workflowId', ...fields].includes(key))) throw failure('Invalid workflow change fields.');
      const rules = await execution, layout = rules.buildWorkflowExecutionLayout(workflow), now = new Date().toISOString();
      let run;
      if (input.action === 'startRun') {
        checkRevision(input.structureRevision, structureRevision(workflow));
        if (workflow.entries.length >= 1000 || workflow.blocks.length * (workflow.entries.length + 1) > 10000) throw failure('This workflow has reached its shared run limit.');
        const name = text(input.name, 160, 'run name'); if (!name) throw failure('Enter a run name.');
        run = { id: randomUUID(), name, notes: text(input.notes || '', 10000, 'run notes'),
          activeBranchRootIds: branches(input.activeBranchRootIds || [], layout), stepStates: {}, createdBy: actor.id, createdAt: now, updatedAt: now };
        workflow.entries.push(run);
      } else {
        run = workflow.entries.find(run => run.id === input.runId);
        if (!run) throw failure('Workflow run was not found.', 404);
        if (input.action === 'branches') {
          checkRevision(input.revision, revision(run));
          const next = branches(input.activeBranchRootIds, layout);
          for (const branch of layout.branches) {
            if (!next.includes(branch.rootId) && branch.blockIds.some(id => rules.getWorkflowStepState(run, id).status !== 'not_done')) throw failure('Reset branch progress before disabling it.', 409);
          }
          run.activeBranchRootIds = next; ensureDependencies(run, layout, rules);
        } else {
          const block = layout.blockById.get(input.blockId);
          if (!block) throw failure('Workflow step was not found.', 404);
          checkRevision(input.revision, stepRevision(workflow, run, block, participants));
          const previous = run.stepStates?.[block.id] || {};
          const state = { ...rules.getWorkflowStepState(run, block.id), ...previous, updatedAt: now, updatedBy: actor.id };
          if (['assign', 'claim'].includes(input.action)) {
            const id = input.action === 'claim' ? actor.id : input.assigneeId;
            if (typeof id !== 'string' || (id && !participants.some(member => member.id === id))) throw failure('Assign an enabled member of this project.');
            if (input.action === 'claim' && assignee(run, block, participants) && assignee(run, block, participants) !== actor.id) throw failure('This step is already assigned. Refresh or explicitly reassign it.', 409);
            state.assigneeId = id;
          } else {
            if (!['not_done', 'pending', 'completed', 'failed'].includes(input.status)) throw failure('Invalid step status.');
            if (!rules.isWorkflowStepOpenable(run, layout, block.id)) throw failure('Activate this branch and complete upstream steps first.', 409);
            state.status = input.status;
            if (input.result !== undefined) state.result = text(input.result, 100000, 'step result');
            if (input.values !== undefined) state.values = values(input.values);
            if (input.assigneeId !== undefined) {
              if (typeof input.assigneeId !== 'string' || (input.assigneeId && !participants.some(member => member.id === input.assigneeId))) throw failure('Assign an enabled member of this project.');
              state.assigneeId = input.assigneeId;
            }
            state.completedAt = state.status === 'completed' ? previous.completedAt || now : '';
            state.completedBy = state.status === 'completed' ? previous.completedBy || actor.id : '';
          }
          run.stepStates ||= {}; run.stepStates[block.id] = state;
          ensureDependencies(run, layout, rules);
          if (input.action === 'updateStep') updateWorkflowNotebook(project, workflow, run, block, state, now);
        }
        run.updatedAt = now;
      }
      workflow.updatedAt = now;
      // Validate the bounded response before committing, so a reported failure never hides a committed change.
      const result = await workflowView(project, workflow, actor, participants);
      const committed = await projects.publish(actor, { ...project, baseRevision: project.revision }, project.key);
      return { ...result, projectRevision: committed.project.revision, changedRunId: run.id };
    }
  };
}
module.exports = { createWorkflowStore };
