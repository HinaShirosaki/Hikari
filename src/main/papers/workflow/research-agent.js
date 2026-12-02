'use strict';

const {
  createSubAgentId,
  defaultAsArray,
  defaultCleanText,
  defaultIsProcessAlive
} = require('./research-agent/helpers.js');
const { createSubAgentStore } = require('./research-agent/agent-store.js');
const { createSubAgentLifecycle } = require('./research-agent/lifecycle.js');
const { createSubAgentTaskActions } = require('./research-agent/task-actions.js');

function createAgentSubAgentRuntime(deps = {}) {
  const asArray = typeof deps.asArray === 'function' ? deps.asArray : defaultAsArray;
  const cleanText = typeof deps.cleanText === 'function' ? deps.cleanText : defaultCleanText;
  const now = typeof deps.now === 'function' ? deps.now : (() => new Date().toISOString());
  const createId = typeof deps.createId === 'function' ? deps.createId : createSubAgentId;
  const runSubAgentTurn = typeof deps.runSubAgentTurn === 'function' ? deps.runSubAgentTurn : (async () => ({}));
  const isProcessAlive = typeof deps.isProcessAlive === 'function' ? deps.isProcessAlive : defaultIsProcessAlive;
  const store = deps.store instanceof Map ? deps.store : new Map();

  const {
    normalizeTask,
    buildTaskPayload,
    computeLiveness,
    getStoredAgent,
    saveAgent,
    updateStoredAgent,
    applyTurnMetadataToAgent
  } = createSubAgentStore({ cleanText, now, isProcessAlive, store });

  const {
    createSubAgent,
    sendSubAgentMessage,
    getSubAgent
  } = createSubAgentLifecycle({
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
  });

  const {
    startSubAgentTask,
    completeSubAgentTask,
    failSubAgentTask
  } = createSubAgentTaskActions({
    cleanText,
    now,
    normalizeTask,
    buildTaskPayload,
    computeLiveness,
    updateStoredAgent
  });

  return {
    createSubAgent,
    sendSubAgentMessage,
    getSubAgent,
    startSubAgentTask,
    completeSubAgentTask,
    failSubAgentTask
  };
}

module.exports = {
  createAgentSubAgentRuntime
};
