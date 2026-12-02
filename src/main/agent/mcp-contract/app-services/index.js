'use strict';

const { asArray, cloneJson, ensureObject } = require('../../../lib/normalize.js');
const { isAgentRequestAbortError } = require('../../../lib/llm/request-context.js');
const { normalizeToolInvocationArgs } = require('../arguments.js');
const { createLabAppServices } = require('./lab.js');
const { createResearchAppServices } = require('./research.js');
const { createSystemAppServices } = require('./system.js');
const { defaultCleanText } = require('./shared.js');

// Fixed app backends used by MCP adapters and app-owned staging. MCP definitions
// own argument validation; this module has no tool catalog or registration API.
function createAppServices(deps = {}) {
  const context = { ...deps, cleanText: deps.cleanText || defaultCleanText };
  return Object.freeze({
    ...createLabAppServices(context),
    ...createSystemAppServices(context),
    ...createResearchAppServices(context)
  });
}

function createAppServiceRuntime(deps = {}) {
  const services = createAppServices(deps);
  async function execute(serviceId, input = {}, context = {}) {
    const name = String(serviceId || '').trim().toLowerCase();
    const args = cloneJson(ensureObject(normalizeToolInvocationArgs(input)), {});
    const envelope = (result, error = '') => ({
      ok: !error,
      tool_name: name,
      input: args,
      result,
      items: asArray(result?.items),
      summary: String(error || result?.summary || `${name} ${result?.status || 'completed'}.`),
      generated_at: new Date().toISOString(),
      ...(error ? { error } : {})
    });
    if (!Object.hasOwn(services, name)) {
      return envelope(null, `Unknown Hikari app service "${name}".`);
    }
    try {
      const result = await services[name]({ args, context: {
        ...context,
        snapshot: ensureObject(context.snapshot),
        project: ensureObject(context.project)
      } });
      return envelope(cloneJson(result, result));
    } catch (error) {
      if (isAgentRequestAbortError(error)) throw error;
      return envelope(null, String(error?.message || error).slice(0, 600));
    }
  }
  return { execute };
}

module.exports = { createAppServices, createAppServiceRuntime };
