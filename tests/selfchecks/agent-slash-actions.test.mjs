import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { AGENT_SLASH_ACTIONS, availableSlashActions, expandSlashAction, slashActionPrompt, slashActionQuery } from '../../src/renderer/modules/agent-chat/slash-actions.js';
import { createAgentPayloadBuilder } from '../../src/renderer/modules/agent-chat/payload-builder.js';
import { agentEnglish } from '../../src/renderer/modules/agent-chat/locales/en.js';

const require = createRequire(import.meta.url);
const { getDirectMcpToolDefinitions } = require('../../src/main/agent/mcp-contract/direct-tools/index.js');

test('slash actions describe user tasks with available backend support', () => {
  const names = new Set(getDirectMcpToolDefinitions().map(tool => tool.name));
  assert(AGENT_SLASH_ACTIONS.length < names.size, 'Functions are not generated one per MCP tool');
  assert.equal(new Set(AGENT_SLASH_ACTIONS.map(action => action.id)).size, AGENT_SLASH_ACTIONS.length);
  for (const helper of ['ask_user', 'container', 'image_output']) {
    assert(names.has(helper), `${helper} remains available to the agent`);
    assert(!availableSlashActions().some(action => action.tools.includes(helper)));
  }
  for (const action of AGENT_SLASH_ACTIONS) {
    assert(!('tool' in action), 'An action can represent a workflow using several tools');
    for (const tool of action.tools) assert(names.has(tool), action.id);
    assert(agentEnglish[action.labelKey] && agentEnglish[action.descriptionKey], `Missing presentation for ${action.id}`);
  }
  const state = { settings: { agent: { disabledMcpToolNames: ['plugin_create', 'literature_search'] } } };
  assert(!availableSlashActions(state).some(action => ['plugin', 'papers'].includes(action.id)));
  assert.equal(expandSlashAction('/plugin remembers my inputs', state), '/plugin remembers my inputs');
});

test('task commands expand without exposing internal MCP command names', () => {
  for (const action of AGENT_SLASH_ACTIONS) {
    assert.equal(expandSlashAction(`/${action.id} my request`), `${action.prompt}my request`);
    const disabled = { settings: { agent: { disabledMcpToolNames: action.tools } } };
    assert(!availableSlashActions(disabled).some(item => item.id === action.id));
    assert.equal(expandSlashAction(`/${action.id} my request`, disabled), `/${action.id} my request`);
  }
  for (const name of ['literature_search', 'sample_lookup', 'sequence_get', 'ask_user', 'container', 'image_output']) {
    assert.equal(expandSlashAction(`/${name} my request`), `/${name} my request`);
  }
});

test('multi-tool functions follow their supporting capabilities', () => {
  const withDisabled = disabledMcpToolNames => availableSlashActions({ settings: { agent: { disabledMcpToolNames } } });
  assert(withDisabled(['sample_lookup']).some(action => action.id === 'inventory'), 'Chemical lookup still supports inventory checks');
  assert(withDisabled(['chemical_lookup']).some(action => action.id === 'inventory'), 'Sample lookup still supports inventory checks');
  assert(!withDisabled(['sample_lookup', 'chemical_lookup']).some(action => action.id === 'inventory'));
  assert(withDisabled(['assay_plot']).some(action => action.id === 'plot'), 'Custom charts remain available');
  assert(!withDisabled(['sequence_protein_get']).some(action => action.id === 'edit-protein'), 'Protein edits require reading numbered residues');
  assert(!withDisabled(['sequence_protein_edit']).some(action => action.id === 'edit-protein'));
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
