import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { AGENT_SLASH_ACTIONS, availableSlashActions, expandSlashAction, slashActionPrompt, slashActionQuery } from '../../src/renderer/modules/agent-chat/slash-actions.js';
import { createAgentPayloadBuilder } from '../../src/renderer/modules/agent-chat/payload-builder.js';
import { agentEnglish } from '../../src/renderer/modules/agent-chat/locales/en.js';
import { HIKARI_MCP_TOOL_CATALOG } from '../../src/shared/hikari-mcp-tool-catalog.mjs';

const require = createRequire(import.meta.url);
const { getDirectMcpToolDefinitions } = require('../../src/main/agent/mcp-contract/direct-tools/index.js');

test('slash actions target available app workflows and respect tool opt-outs', () => {
  const names = new Set(getDirectMcpToolDefinitions().map(tool => tool.name));
  assert.deepEqual(new Set(AGENT_SLASH_ACTIONS.map(action => action.tool)), names, 'Every interactive MCP function must appear');
  assert(!AGENT_SLASH_ACTIONS.some(action => action.tool === 'notebook_suggest'), 'Background-only function cannot be requested from interactive chat');
  assert.equal(new Set(AGENT_SLASH_ACTIONS.map(action => action.id)).size, AGENT_SLASH_ACTIONS.length);
  assert.deepEqual(new Set(HIKARI_MCP_TOOL_CATALOG.map(tool => tool.name)), new Set([...names, 'notebook_suggest']));
  for (const action of AGENT_SLASH_ACTIONS) {
    assert(names.has(action.tool), action.id);
    assert(agentEnglish[action.labelKey] && agentEnglish[action.descriptionKey], `Missing presentation for ${action.tool}`);
  }
  const state = { settings: { agent: { disabledMcpToolNames: ['plugin_create', 'literature_search'] } } };
  assert(!availableSlashActions(state).some(action => ['plugin', 'papers'].includes(action.id)));
  assert.equal(expandSlashAction('/plugin remembers my inputs', state), '/plugin remembers my inputs');
});

test('all functions accept both readable commands and their canonical tool names', () => {
  for (const action of AGENT_SLASH_ACTIONS) {
    assert.equal(expandSlashAction(`/${action.id} my request`), `${action.prompt}my request`);
    assert.equal(expandSlashAction(`/${action.tool} my request`), `${action.prompt}my request`);
    const disabled = { settings: { agent: { disabledMcpToolNames: [action.tool] } } };
    assert(!availableSlashActions(disabled).some(item => item.tool === action.tool));
    assert.equal(expandSlashAction(`/${action.id} my request`, disabled), `/${action.id} my request`);
  }
});

test('the picker only triggers on a leading slash query; ordinary paths and arithmetic remain intact', () => {
  assert.equal(slashActionQuery('/'), '');
  assert.equal(slashActionQuery(' /PRO'), 'pro');
  for (const text of ['What is 1/2?', 'https://example.org', '/data/result.csv', 'Explain /papers', '/papers VHH stability', '/papers\nVHH']) {
    assert.equal(slashActionQuery(text), null, text);
  }
});

test('selection keeps the description editable and preserves an existing draft', () => {
  const plugin = AGENT_SLASH_ACTIONS.find(action => action.id === 'plugin');
  assert.equal(slashActionPrompt(plugin, '/pl'), 'Create a plugin that ');
  assert.equal(slashActionPrompt(plugin, '/plugin calculates dilutions'), 'Create a plugin that calculates dilutions');
  assert.equal(slashActionPrompt(plugin, 'calculates dilutions\nand exports CSV'), 'Create a plugin that calculates dilutions\nand exports CSV');
});

test('direct commands expand only known enabled actions, preserving unrelated commands and text', () => {
  assert.equal(expandSlashAction('/papers VHH stability'), 'Search papers about VHH stability');
  assert.equal(expandSlashAction('/PROTOCOL 10x PBS'), 'Create a protocol for 10x PBS');
  assert.equal(expandSlashAction('/plugin plots data\nand saves results'), 'Create a plugin that plots data\nand saves results');
  for (const text of ['/skill custom-workflow', '/unknown task', '/papers', '/data/result.csv', 'Use /papers for this', '1 / 2']) {
    assert.equal(expandSlashAction(text), text);
  }
});

test('the actual payload sends and records the explicit action while retaining attachments and scope', () => {
  const state = { settings: {}, projects: [{ id: 'p', name: 'Binding study' }], agentChat: { projectId: 'p' } };
  const input = { value: '/papers VHH stability' };
  const builder = createAgentPayloadBuilder({ state, input, ensureAgentState() {}, getComposerAttachments: () => [] });
  builder.primeHiddenContext({ text: 'Selected paper excerpt', kind: 'selection' });
  const request = builder.getDraftRequest();
  assert.equal(request.rawMessageText, 'Search papers about VHH stability');
  assert.equal(request.messageText, 'Search papers about VHH stability');
  assert.equal(request.hiddenContexts[0].text, 'Selected paper excerpt');
  assert.deepEqual(builder.getCurrentProjectDetails(), { projectId: 'p', projectName: 'Binding study' });
  assert.equal(input.value, '/papers VHH stability', 'Building a request does not change the editable input');
});
