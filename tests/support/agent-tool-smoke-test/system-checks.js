'use strict';

const { createAgentContainerRuntime } = require('../../../src/main/agent/mcp-contract/services/container.js');
const { createAgentMemoryRuntime } = require('../../../src/main/agent/context/agent-memory.js');
const { asArray } = require('../../../src/main/lib/normalize.js');
const {
  cleanText,
  uniqueStrings,
  resolveToolMessage,
  resolveFocusedToolText
} = require('./utils.js');

function createSystemSmokeChecks() {

  async function smokeMemory(options = {}) {
    const requestMessage = resolveToolMessage(options.message, 'User prefers concise summaries.');
    const runtime = createAgentMemoryRuntime({
      now: (() => {
        let index = 0;
        const values = [
          '2026-03-22T12:00:00.000Z',
          '2026-03-22T12:00:01.000Z'
        ];
        return () => values[Math.min(index++, values.length - 1)];
      })(),
      createId: () => 'memory-smoke-1'
    });
    const rememberResult = await runtime.execute({
      action: 'remember',
      category: 'preference',
      key: 'output_format',
      summary: requestMessage,
      value: requestMessage
    });
    const recallResult = await runtime.execute({
      action: 'recall',
      query: requestMessage,
      limit: 5
    });
    const itemCount = asArray(recallResult?.items).length;
    return {
      ...recallResult,
      ok: options.strict === true
        ? itemCount > 0
        : rememberResult?.ok !== false && recallResult?.ok !== false,
      summary: itemCount > 0
        ? `Recalled ${itemCount} memory record${itemCount === 1 ? '' : 's'}.`
        : 'No memory records matched the recall query.'
    };
  }

  async function smokeContainer(options = {}) {
    const requestMessage = resolveFocusedToolText(options.message, 'alpha beta', 6);
    const runtime = createAgentContainerRuntime({
      now: (() => {
        let index = 0;
        const values = [
          '2026-03-22T12:00:00.000Z',
          '2026-03-22T12:00:01.000Z'
        ];
        return () => values[Math.min(index++, values.length - 1)];
      })()
    });
    const created = await runtime.execute({
      action: 'create',
      name: 'smoke phrase',
      value: requestMessage,
      source: 'direct_literal:smoke'
    });
    const id = cleanText(created?.container?.id);
    const edited = await runtime.execute({
      action: 'replace_range',
      id,
      start: 0,
      end: Math.min(5, requestMessage.length),
      replacement: 'smoke'
    });
    const read = await runtime.execute({
      action: 'read',
      id
    });
    const ok = created?.ok !== false
      && edited?.ok !== false
      && read?.ok !== false
      && cleanText(read?.container?.id) === '1';
    return {
      ...read,
      ok,
      status: ok ? 'completed' : 'error',
      items: read?.container ? [read.container] : [],
      summary: ok
        ? `Container smoke test edited ${read.container.id}.`
        : 'Container smoke test failed.',
      error: ok ? '' : uniqueStrings([
        created?.error,
        edited?.error,
        read?.error
      ], 4).join(' | ')
    };
  }

  // The sequence tools round-trip into the renderer; here we stand in a fake
  // window that computes a canned reply, exercising the main-side invoke/reply

  return {
    smokeMemory,
    smokeContainer
  };
}

module.exports = { createSystemSmokeChecks };
