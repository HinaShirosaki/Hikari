'use strict';

const { validateMcpToolArguments } = require('../validation.js');
const {
  asArray,
  cleanText,
  cloneJson,
  compactObject,
  resolveDirectToolPayload,
  resolveDirectToolOk,
  runAppTool
} = require('./shared.js');

const CONTAINER_SUCCESS_STATUSES = Object.freeze([
  'completed',
  'created',
  'read',
  'listed',
  'updated',
  'replaced',
  'renamed',
  'deleted',
  'cleared'
]);

const CONTAINER_MCP_TOOL = Object.freeze(require('./schemas/container.json'));

async function callContainer(input = {}, context = {}, deps = {}) {
  const normalized = validateMcpToolArguments(CONTAINER_MCP_TOOL, input);
  if (!normalized.ok) {
    return {
      ok: false,
      status: 'invalid_arguments',
      mcp_tool: CONTAINER_MCP_TOOL.name,
      app_tool: 'container',
      error: normalized.error
    };
  }

  const result = await runAppTool({
    runTool: deps.runTool,
    toolId: 'container',
    args: normalized.arguments,
    context
  });
  const payload = resolveDirectToolPayload(result);
  const status = cleanText(payload.status || result?.status, 80)
    || (result?.ok === false ? 'failed' : 'invalid_response');
  const error = cleanText(payload.error || result?.error, 1200);
  const ok = resolveDirectToolOk({
    result,
    payload,
    status,
    successStatuses: CONTAINER_SUCCESS_STATUSES
  });

  return compactObject({
    ok,
    status,
    mcp_tool: CONTAINER_MCP_TOOL.name,
    app_tool: 'container',
    summary: cleanText(payload.summary || result?.summary, 500),
    container: cloneJson(payload.container, null),
    items: asArray(payload.items || result?.items),
    count: payload.count,
    total_count: payload.total_count,
    range: cloneJson(payload.range, null),
    id: cleanText(payload.id, 40),
    error
  });
}

module.exports = {
  CONTAINER_MCP_TOOL,
  callContainer,
  resolveContainerPayload: resolveDirectToolPayload
};
