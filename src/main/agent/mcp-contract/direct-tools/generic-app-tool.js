'use strict';

const { validateMcpToolArguments } = require('../validation.js');
const { cleanText, cloneJson, compactObject, runAppTool } = require('./shared.js');

function createDirectAppTool(serviceId, definition) {
  const toolDefinition = Object.freeze(cloneJson(definition, {}));
  async function callDirectAppTool(input = {}, context = {}, deps = {}) {
    const normalized = validateMcpToolArguments(toolDefinition, input);
    if (!normalized.ok) {
      return { ok: false, status: 'invalid_arguments', mcp_tool: toolDefinition.name,
        app_tool: serviceId, error: normalized.error };
    }
    const result = await runAppTool({
      runTool: deps.runTool,
      toolId: serviceId,
      args: normalized.arguments,
      context
    });
    const status = result?.ok === false
      ? (cleanText(result?.status, 80) || 'failed')
      : (cleanText(result?.status || result?.result?.status || result?.output?.status, 80) || 'completed');
    return compactObject({
      ok: result?.ok !== false,
      status,
      mcp_tool: toolDefinition.name,
      app_tool: serviceId,
      output: cloneJson(result, result),
      error: cleanText(result?.error || result?.result?.error || result?.output?.error, 1200)
    });
  }
  return Object.freeze({ appToolId: serviceId, definition: toolDefinition, handler: callDirectAppTool });
}

module.exports = { createDirectAppTool };
