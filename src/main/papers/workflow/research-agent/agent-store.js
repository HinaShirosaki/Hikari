'use strict';

const { cloneJson, ensureObject } = require('../../../lib/normalize.js');
const { normalizeTaskState } = require('./helpers.js');

// ponytail: count cap, not TTL. A sub-agent lives one workflow run; 50 covers
// many concurrent runs. Make it time-based if a run ever outlives 50 newer ones.
const MAX_STORED_SUB_AGENTS = 50;

// Reads and writes of the in-memory sub-agent records, plus the derived task
// payload every caller sees.
//
// A sub-agent is an awaited in-process turn, not a child process: it starts,
// returns, and is marked completed or failed in the same call stack. There is
// nothing to poll, so the task record holds what happened and when, and no
// process id, heartbeat or exit status.
function createSubAgentStore({
  cleanText,
  now,
  store
} = {}) {
  function normalizeTask(rawTask) {
    const source = ensureObject(rawTask);
    return {
      state: normalizeTaskState(source.state),
      task_type: cleanText(source.task_type || source.taskType, 120),
      summary: cleanText(source.summary, 500),
      started_at: cleanText(source.started_at || source.startedAt, 80),
      finished_at: cleanText(source.finished_at || source.finishedAt, 80),
      metadata: cloneJson(ensureObject(source.metadata), {})
    };
  }

  function buildTaskPayload(task) {
    const normalized = normalizeTask(task);
    const hasValues = normalized.state
      || normalized.task_type
      || normalized.summary
      || normalized.started_at
      || normalized.finished_at
      || Object.keys(normalized.metadata).length > 0;
    return hasValues ? normalized : null;
  }

  function getStoredAgent(agentId) {
    const key = cleanText(agentId, 160);
    if (!key || !store.has(key)) {
      return null;
    }
    return ensureObject(cloneJson(store.get(key), null));
  }

  function saveAgent(agent) {
    const source = ensureObject(agent);
    const key = cleanText(source.id, 160);
    if (!key) {
      throw new Error('Sub-agent id is required.');
    }
    const normalized = cloneJson(source, {});
    // Re-insert so Map order runs least- to most-recently saved, then drop the
    // oldest: workflows never delete their sub-agents after the final snapshot.
    store.delete(key);
    store.set(key, normalized);
    for (const staleKey of store.keys()) {
      if (store.size <= MAX_STORED_SUB_AGENTS) break;
      store.delete(staleKey);
    }
    return cloneJson(normalized, {});
  }

  function updateStoredAgent(agentId, updater) {
    const key = cleanText(agentId, 160);
    const current = getStoredAgent(key);
    if (!current) {
      return null;
    }
    const updated = ensureObject(typeof updater === 'function' ? updater(cloneJson(current, {})) : current);
    updated.updated_at = now();
    return saveAgent(updated);
  }

  function applyTurnMetadataToAgent(agent, metadata) {
    const source = ensureObject(metadata);
    const keys = Object.keys(source);
    if (!keys.length) {
      return agent;
    }
    const current = cloneJson(ensureObject(agent.metadata), {});
    const codexSessionId = cleanText(
      source.codex_session_id || source.codexSessionId || source.session_id || source.sessionId,
      240
    );
    if (codexSessionId) {
      current.codex_session_id = codexSessionId;
    }
    const codexConversationId = cleanText(
      source.codex_conversation_id || source.codexConversationId || source.conversation_id || source.conversationId,
      240
    );
    if (codexConversationId) {
      current.codex_conversation_id = codexConversationId;
    }
    const codexThreadId = cleanText(
      source.codex_thread_id || source.codexThreadId || source.thread_id || source.threadId,
      240
    );
    if (codexThreadId) {
      current.codex_thread_id = codexThreadId;
    }
    ['provider', 'backend', 'command'].forEach((key) => {
      const value = cleanText(source[key], 160);
      if (value) {
        current[key] = value;
      }
    });
    if (source.provider_ok === true || source.provider_ok === false) {
      current.provider_ok = source.provider_ok;
    }
    if (source.real_codex_sub_agent === true || source.realCodexSubAgent === true) {
      current.real_codex_sub_agent = true;
    }
    agent.metadata = current;
    return agent;
  }

  return {
    normalizeTask,
    buildTaskPayload,
    getStoredAgent,
    saveAgent,
    updateStoredAgent,
    applyTurnMetadataToAgent
  };
}

module.exports = { createSubAgentStore };
