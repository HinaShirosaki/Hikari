// Explicit user actions become ordinary, visible requests, including on a
// resumed Codex session. No hidden prompt or backend command dispatcher is used.
import { HIKARI_MCP_TOOL_CATALOG } from '../../../shared/hikari-mcp-tool-catalog.mjs';

const ACTION_DETAILS = [
  { id: 'protocol', tool: 'protocol_generation', icon: 'draft', prompt: 'Create a protocol for ' },
  { id: 'plugin', tool: 'plugin_create', icon: 'context', prompt: 'Create a plugin that ' },
  { id: 'papers', tool: 'literature_search', icon: 'book-open', prompt: 'Search papers about ' },
  { id: 'notebook', tool: 'notebook_draft', icon: 'new-chat', prompt: 'Create a planned notebook page for ' },
  { id: 'plot', tool: 'plotly_graph', icon: 'context', prompt: 'Create a plot of ' },
  { id: 'samples', tool: 'sample_lookup', prompt: 'Find my saved samples or sample containers matching: ' },
  { id: 'chemicals', tool: 'chemical_lookup', prompt: 'Look up my chemical stock for ' },
  { id: 'find-notebook', tool: 'notebook_lookup', prompt: 'Find and read saved notebook pages about ' },
  { id: 'list-notebooks', tool: 'notebook_list', prompt: 'List my notebook pages matching these dates or filters: ' },
  { id: 'find-protocol', tool: 'protocol_lookup', prompt: 'Find a saved protocol for ' },
  { id: 'edit-protocol', tool: 'protocol_edit', prompt: 'Propose these protocol step changes for review: ' },
  { id: 'append-notebook', tool: 'notebook_append', prompt: 'Propose adding this content to the active notebook page: ' },
  { id: 'download-paper', tool: 'paper_download', prompt: 'Download this paper into Hikari: ' },
  { id: 'analyze-paper', tool: 'paper_analysis', prompt: 'Read this paper and answer: ' },
  { id: 'saved-papers', tool: 'paper_intake_search_summaries', prompt: 'Search my saved paper summaries for ' },
  { id: 'experiments', tool: 'paper_intake_search_experiments', prompt: 'Find experiments in my ingested papers about ' },
  { id: 'query-experiments', tool: 'paper_experiments_sql', prompt: 'Query the extracted paper experiments to answer: ' },
  { id: 'project-papers', tool: 'paper_intake_list_project_summaries', prompt: 'List the paper summaries for this project: ' },
  { id: 'products', tool: 'purchase_recommendation', prompt: 'Find products and suppliers meeting these requirements: ' },
  { id: 'memory', tool: 'memory', prompt: 'Manage my saved agent memory for this request: ' },
  { id: 'files', tool: 'workspace_files', prompt: 'Read or search the permitted workspace files to answer: ' },
  { id: 'scratch', tool: 'container', prompt: 'Use a temporary exact-value container for this request: ' },
  { id: 'analyze-data', tool: 'assay_table', prompt: 'Analyze or transform these assay data: ' },
  { id: 'style-plot', tool: 'assay_plot', prompt: 'Update the active Assay plot with these changes: ' },
  { id: 'canvas', tool: 'plugin_canvas', prompt: 'Edit or inspect the installed plugin canvas as follows: ' },
  { id: 'image', tool: 'image_output', prompt: 'Display this saved analysis image in chat: ' },
  { id: 'interactive', tool: 'html_output', prompt: 'Create an interactive HTML explanation or tool in chat for ' },
  { id: 'list-sequences', tool: 'sequence_list', prompt: 'List the saved DNA sequences matching these filters: ' },
  { id: 'search-sequences', tool: 'sequence_search', prompt: 'Search my sequence library for ' },
  { id: 'sequence', tool: 'sequence_get', prompt: 'Read this DNA sequence and its annotations: ' },
  { id: 'edit-feature', tool: 'sequence_feature_edit', prompt: 'Create a temporary sequence derivative with these feature changes: ' },
  { id: 'protein-parts', tool: 'sequence_protein_parts', prompt: 'List available Protein Builder parts for ' },
  { id: 'build-protein', tool: 'sequence_protein_build', prompt: 'Build this protein fusion as a temporary DNA construct: ' },
  { id: 'protein', tool: 'sequence_protein_get', prompt: 'Read the numbered amino acids and codons for this protein coding feature: ' },
  { id: 'edit-protein', tool: 'sequence_protein_edit', prompt: 'Create a temporary sequence derivative with these protein edits: ' },
  { id: 'primers', tool: 'sequence_mutagenesis_primers', prompt: 'Design and compare mutagenesis primers for this sequence derivative: ' },
  { id: 'clarify', tool: 'ask_user', prompt: 'Ask me the blocking clarification needed to complete this task: ' }
];

const toolCatalog = new Map(HIKARI_MCP_TOOL_CATALOG.map(tool => [tool.name, tool]));
const knownTools = new Set(ACTION_DETAILS.map(action => action.tool));
// Keep new interactive tools discoverable as the shared catalog grows. The
// notebook_suggest tool is restricted to background runs by the MCP policy.
const newTools = HIKARI_MCP_TOOL_CATALOG.filter(tool => tool.name !== 'notebook_suggest' && !knownTools.has(tool.name))
  .map(tool => ({ id: tool.name.replaceAll('_', '-'), tool: tool.name, prompt: `Use the ${tool.label} function for this request: ` }));
export const AGENT_SLASH_ACTIONS = Object.freeze([...ACTION_DETAILS, ...newTools]
  .filter(action => toolCatalog.has(action.tool))
  .map((action, index) => Object.freeze({ icon: 'context', ...action,
    labelKey: `slash.${index < 5 ? action.id : action.tool}.label`,
    descriptionKey: `slash.${index < 5 ? action.id : action.tool}.description`
  })));

export function availableSlashActions(state = {}) {
  const disabled = state.settings?.agent?.disabledMcpToolNames || [];
  return AGENT_SLASH_ACTIONS.filter(action => !disabled.includes(action.tool));
}

export function slashActionQuery(value = '') {
  const match = /^\s*\/([^\s/]*)$/.exec(String(value));
  return match ? match[1].toLowerCase() : null;
}

export function slashActionPrompt(action, value = '') {
  // Selecting from the button preserves a normal draft; selecting a typed
  // command preserves everything after the leading slash token.
  const text = String(value).replace(/^\s*\/[^\s/]*(?:\s+|$)/, '').trimStart();
  return `${action.prompt}${text}`;
}

export function expandSlashAction(value = '', state = {}) {
  const match = /^\s*\/([a-z][a-z0-9_-]*)\s+([\s\S]+)$/i.exec(String(value));
  const action = match && availableSlashActions(state).find(item => item.id === match[1].toLowerCase() || item.tool === match[1].toLowerCase());
  return action ? `${action.prompt}${match[2].trim()}` : String(value);
}
