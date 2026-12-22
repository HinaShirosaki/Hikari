'use strict';

const { createAgentLlmRuntimeHelpers } = require('../../lib/llm/runtime-helpers.js');
const { createAgentTracing } = require('./controller-utils/tracing.js');
const { createAgentResultSummary } = require('./controller-utils/result-summary.js');

function createAgentControllerUtils(deps = {}) {
  const asArray = typeof deps.asArray === 'function'
    ? deps.asArray
    : ((value) => (Array.isArray(value) ? value : []));
  const cleanText = typeof deps.cleanText === 'function'
    ? deps.cleanText
    : ((value, _maxLength = 2000) => String(value || '').trim());

  const {
    extractConversation,
    buildAgentLogRequestId,
    summarizeLlmForAgentLog,
    createAgentLlmTraceContext,
    recordAgentLlmTrace
  } = createAgentTracing({ asArray, cleanText });

  const { summarizeAgentResultForLog } = createAgentResultSummary({ asArray, cleanText });

  const llmHelpers = createAgentLlmRuntimeHelpers({
    ...deps,
    asArray,
    cleanText,
    safeParseJson: typeof deps.safeParseJson === 'function' ? deps.safeParseJson : undefined,
    recordAgentLlmTrace
  });

  return {
    extractConversation,
    buildAgentLogRequestId,
    summarizeLlmForAgentLog,
    createAgentLlmTraceContext,
    recordAgentLlmTrace,
    summarizeAgentResultForLog,
    // The signed-in Codex CLI is the only provider, and it owns its endpoint and
    // credentials, so a request carries nothing but the model the user picked.
    resolveAgentLlmSource: (llm) => ({ provider: 'codex', model: cleanText(llm?.model, 120) }),
    requestText: llmHelpers.requestText,
    requestWebSearch: llmHelpers.requestWebSearch
  };
}

module.exports = {
  createAgentControllerUtils
};
