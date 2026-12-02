'use strict';

const { cloneJson, ensureObject } = require('../../../lib/normalize.js');
const { normalizeMessage, normalizeTurnResult } = require('./helpers.js');

// Create / message / read / delete for sub-agents.
function createSubAgentLifecycle({
  asArray,
  cleanText,
  now,
  createId,
  runSubAgentTurn,
  getStoredAgent,
  saveAgent,
  buildTaskPayload,
  computeLiveness,
  applyTurnMetadataToAgent
} = {}) {
  async function createSubAgent(input = {}) {
    const source = ensureObject(input);
    const systemPrompt = cleanText(source.system_prompt || source.systemPrompt, 40000);
    const firstMessage = cleanText(source.message || source.first_message || source.firstMessage, 40000);
    if (!systemPrompt) {
      return {
        ok: false,
        status: 'error',
        error: 'create requires non-empty system_prompt.'
      };
    }
    if (!firstMessage) {
      return {
        ok: false,
        status: 'error',
        error: 'create requires non-empty message.'
      };
    }

    const createdAt = now();
    const agent = {
      id: cleanText(source.agent_id || source.agentId, 160) || createId(),
      name: cleanText(source.name, 160),
      status: 'active',
      system_prompt: systemPrompt,
      metadata: cloneJson(ensureObject(source.metadata), {}),
      created_at: createdAt,
      updated_at: createdAt,
      messages: [
        normalizeMessage('user', firstMessage, createdAt)
      ],
      last_response: null,
      task: null
    };

    const turnResult = normalizeTurnResult(await runSubAgentTurn({
      phase: 'create',
      agent: cloneJson(agent, {}),
      system_prompt: systemPrompt,
      message: firstMessage,
      messages: cloneJson(agent.messages, []),
      metadata: cloneJson(agent.metadata, {})
    }));

    if (turnResult.assistant_message) {
      agent.messages.push(normalizeMessage('assistant', turnResult.assistant_message, now()));
    }
    applyTurnMetadataToAgent(agent, turnResult.metadata);
    agent.last_response = {
      assistant_message: turnResult.assistant_message,
      summary: turnResult.summary,
      output: cloneJson(turnResult.output, null),
      metadata: cloneJson(ensureObject(turnResult.metadata), {})
    };
    agent.updated_at = now();
    saveAgent(agent);

    return {
      ok: true,
      status: 'created',
      agent: cloneJson(agent, {}),
      summary: turnResult.summary || `Created sub-agent ${agent.id}.`
    };
  }

  async function sendSubAgentMessage(input = {}) {
    const source = ensureObject(input);
    const agentId = cleanText(source.agent_id || source.agentId, 160);
    const message = cleanText(source.message, 40000);
    if (!agentId) {
      return {
        ok: false,
        status: 'error',
        error: 'message requires agent_id.'
      };
    }
    if (!message) {
      return {
        ok: false,
        status: 'error',
        error: 'message requires non-empty message.'
      };
    }

    const agent = getStoredAgent(agentId);
    if (!agent) {
      return {
        ok: false,
        status: 'missing',
        error: `Sub-agent "${agentId}" was not found.`
      };
    }
    if (cleanText(agent.status, 40) !== 'active') {
      return {
        ok: false,
        status: 'inactive',
        error: `Sub-agent "${agentId}" is not active.`
      };
    }

    const timestamp = now();
    agent.messages = asArray(agent.messages);
    agent.messages.push(normalizeMessage('user', message, timestamp));

    const turnResult = normalizeTurnResult(await runSubAgentTurn({
      phase: 'message',
      agent: cloneJson(agent, {}),
      system_prompt: cleanText(agent.system_prompt, 40000),
      message,
      messages: cloneJson(agent.messages, []),
      metadata: cloneJson(ensureObject(source.metadata), {})
    }));

    if (turnResult.assistant_message) {
      agent.messages.push(normalizeMessage('assistant', turnResult.assistant_message, now()));
    }
    applyTurnMetadataToAgent(agent, turnResult.metadata);
    agent.last_response = {
      assistant_message: turnResult.assistant_message,
      summary: turnResult.summary,
      output: cloneJson(turnResult.output, null),
      metadata: cloneJson(ensureObject(turnResult.metadata), {})
    };
    agent.updated_at = now();
    saveAgent(agent);

    return {
      ok: true,
      status: 'updated',
      agent: cloneJson(agent, {}),
      summary: turnResult.summary || `Updated sub-agent ${agent.id}.`
    };
  }

  function getSubAgent(input = {}) {
    const source = ensureObject(input);
    const agentId = cleanText(source.agent_id || source.agentId, 160);
    if (!agentId) {
      return {
        ok: false,
        status: 'error',
        error: 'get requires agent_id.'
      };
    }
    const agent = getStoredAgent(agentId);
    if (!agent) {
      return {
        ok: false,
        status: 'missing',
        error: `Sub-agent "${agentId}" was not found.`
      };
    }
    return {
      ok: true,
      status: 'found',
      agent: {
        ...agent,
        task: buildTaskPayload(agent.task),
        liveness: computeLiveness(agent)
      }
    };
  }

  return {
    createSubAgent,
    sendSubAgentMessage,
    getSubAgent
  };
}

module.exports = { createSubAgentLifecycle };
