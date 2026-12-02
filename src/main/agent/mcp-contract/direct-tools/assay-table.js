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

const ASSAY_TABLE_SUCCESS_STATUSES = Object.freeze([
  'completed',
  'created',
  'read',
  'listed',
  'derived',
  'python_completed',
  'deleted',
  'cleared'
]);

const ASSAY_TABLE_MCP_TOOL = Object.freeze(require('./schemas/assay-table.json'));

async function callAssayTable(input = {}, context = {}, deps = {}) {
  const normalized = validateMcpToolArguments(ASSAY_TABLE_MCP_TOOL, input);
  if (!normalized.ok) {
    return {
      ok: false,
      status: 'invalid_arguments',
      mcp_tool: ASSAY_TABLE_MCP_TOOL.name,
      app_tool: 'assay-table',
      error: normalized.error
    };
  }

  const result = await runAppTool({
    runTool: deps.runTool,
    toolId: 'assay-table',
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
    successStatuses: ASSAY_TABLE_SUCCESS_STATUSES
  });

  return compactObject({
    ok,
    status,
    mcp_tool: ASSAY_TABLE_MCP_TOOL.name,
    app_tool: 'assay-table',
    summary: cleanText(payload.summary || result?.summary, 500),
    table: cloneJson(payload.table, null),
    items: asArray(payload.items || result?.items),
    count: payload.count,
    total_count: payload.total_count,
    source_table_id: cleanText(payload.source_table_id || payload.sourceTableId, 40),
    sandbox: cloneJson(payload.sandbox, null),
    id: cleanText(payload.id, 40),
    error
  });
}

module.exports = {
  ASSAY_TABLE_MCP_TOOL,
  callAssayTable,
  resolveAssayTablePayload: resolveDirectToolPayload
};
