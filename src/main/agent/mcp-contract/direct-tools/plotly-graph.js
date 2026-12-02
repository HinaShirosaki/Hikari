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

const PLOTLY_GRAPH_SUCCESS_STATUSES = Object.freeze([
  'completed',
  'created',
  'read',
  'listed',
  'updated',
  'inspected',
  'deleted',
  'cleared'
]);

const PLOTLY_GRAPH_MCP_TOOL = Object.freeze(require('./schemas/plotly-graph.json'));

async function callPlotlyGraph(input = {}, context = {}, deps = {}) {
  const normalized = validateMcpToolArguments(PLOTLY_GRAPH_MCP_TOOL, input);
  if (!normalized.ok) {
    return {
      ok: false,
      status: 'invalid_arguments',
      mcp_tool: PLOTLY_GRAPH_MCP_TOOL.name,
      app_tool: 'plotly-graph',
      error: normalized.error
    };
  }

  const result = await runAppTool({
    runTool: deps.runTool,
    toolId: 'plotly-graph',
    args: normalized.arguments,
    context
  });
  const payload = resolveDirectToolPayload(result);
  const status = cleanText(payload.status || result?.status, 80)
    || (result?.ok === false ? 'failed' : 'invalid_response');
  const error = cleanText(payload.error || result?.error, 4000);
  const ok = resolveDirectToolOk({
    result,
    payload,
    status,
    successStatuses: PLOTLY_GRAPH_SUCCESS_STATUSES
  });

  return compactObject({
    ok,
    status,
    mcp_tool: PLOTLY_GRAPH_MCP_TOOL.name,
    app_tool: 'plotly-graph',
    summary: cleanText(payload.summary || result?.summary, 500),
    graph: cloneJson(payload.graph, null),
    inspection: cloneJson(payload.inspection, null),
    items: asArray(payload.items || result?.items),
    count: payload.count,
    total_count: payload.total_count,
    id: cleanText(payload.id, 40),
    error
  });
}

module.exports = {
  PLOTLY_GRAPH_MCP_TOOL,
  callPlotlyGraph,
  resolvePlotlyGraphPayload: resolveDirectToolPayload
};
