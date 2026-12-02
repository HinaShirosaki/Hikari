'use strict';

const {
  buildToolCitations,
  buildExecutorSummary,
  resolveContextProject
} = require('./shared.js');

function createSystemAppServices(context = {}) {
  const {
    cleanText,
    memoryRuntime = {},
    containerRuntime
  } = context;

  return {
    'memory': async ({ args, context }) => {
      if (!memoryRuntime || typeof memoryRuntime.execute !== 'function') {
        return {
          ok: false,
          status: 'error',
          error: 'Memory runtime is not configured.',
          summary: 'Memory runtime is not configured.'
        };
      }
      const project = resolveContextProject(args, context);
      const source = { ...args?.record, ...args };
      const read = ['recall', 'list'].includes(source.action);
      const explicitProject = Boolean(source.project_id || source.project_name || source.projectName);
      const scope = source.scope || (explicitProject || (read && (project?.id || project?.projectId || project?.name || project?.projectName)) ? 'project' : 'global');
      const selectedName = cleanText(project?.name || project?.projectName, 220).toLowerCase();
      const requestedName = cleanText(source.project_name || source.projectName, 220).toLowerCase();
      const useSelectedId = !explicitProject || (requestedName && requestedName === selectedName);
      const projectId = scope === 'project'
        ? cleanText(source.project_id || (useSelectedId ? (project?.id || project?.projectId) : ''), 220) : '';
      const projectName = scope === 'project'
        ? cleanText(source.project_name || source.projectName || (!explicitProject ? (project?.name || project?.projectName) : ''), 220) : '';
      if (scope === 'project' && !projectId && !projectName) {
        return { ok: false, status: 'error', error: 'Project memory requires a selected project or project selector.' };
      }
      const result = await memoryRuntime.execute({
        ...source,
        scope,
        project_id: projectId,
        project_name: projectName,
        include_global: read && scope === 'project' && source.include_global !== false
      });
      return {
        ...result,
        citations: buildToolCitations(
          cleanText,
          result?.items,
          'memory',
          'Matched long-term agent memory records.'
        ),
        summary: cleanText(result?.summary, 320)
          || buildExecutorSummary(cleanText, 'memory', result?.items, 'memory returned no matches.')
      };
    },

    'container': async ({ args }) => {
      if (!containerRuntime || typeof containerRuntime.execute !== 'function') {
        return {
          ok: false,
          status: 'error',
          error: 'Container runtime is not configured.',
          summary: 'Container runtime is not configured.'
        };
      }
      const result = await containerRuntime.execute(args);
      return {
        ...result,
        items: Array.isArray(result?.items)
          ? result.items
          : (result?.container ? [result.container] : []),
        summary: cleanText(result?.summary, 320)
          || buildExecutorSummary(cleanText, 'container', result?.items, 'container returned no items.')
      };
    },
  };
}

module.exports = { createSystemAppServices };
