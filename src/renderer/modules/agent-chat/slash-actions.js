// A curated set of user goals, independent of the MCP tool catalog. Tools are
// implementation dependencies used only to respect Settings availability.
export const AGENT_SLASH_ACTIONS = Object.freeze([
  { id: 'protocol', tools: ['protocol_generation'], icon: 'draft', prompt: 'Create a protocol for ' },
  { id: 'plugin', tools: ['plugin_create'], icon: 'context', prompt: 'Create a plugin that ' },
  { id: 'papers', tools: ['literature_search'], icon: 'book-open', prompt: 'Search papers about ' },
  { id: 'notebook', tools: ['notebook_draft'], icon: 'new-chat', prompt: 'Create a planned notebook page for ' },
  { id: 'plot', tools: ['plotly_graph', 'assay_plot'], prompt: 'Create or update a chart for ' },
  { id: 'find-protocol', tools: ['protocol_lookup'], icon: 'draft', prompt: 'Find a saved protocol for ' },
  { id: 'edit-protocol', tools: ['protocol_edit'], icon: 'draft', prompt: 'Propose these protocol changes for review: ' },
  { id: 'read-paper', tools: ['paper_analysis'], icon: 'book-open', prompt: 'Read this paper and answer: ' },
  { id: 'download-paper', tools: ['paper_download'], icon: 'book-open', prompt: 'Download this paper into Hikari: ' },
  { id: 'library', tools: ['paper_intake_search_summaries', 'paper_intake_search_experiments', 'paper_intake_list_project_summaries'], icon: 'book-open', prompt: 'Search my saved research for ' },
  { id: 'notes', tools: ['notebook_lookup', 'notebook_list'], icon: 'book-open', prompt: 'Find my notebook entries for ' },
  { id: 'append-notebook', tools: ['notebook_append'], icon: 'new-chat', prompt: 'Propose adding this to the active notebook page: ' },
  { id: 'inventory', tools: ['sample_lookup', 'chemical_lookup'], prompt: 'Check my laboratory inventory for ' },
  { id: 'analyze-data', tools: ['assay_table', 'paper_experiments_sql'], prompt: 'Analyze these results and answer: ' },
  { id: 'illustration', tools: ['plugin_canvas'], prompt: 'Create or edit this scientific illustration: ' },
  { id: 'dna', tools: ['sequence_list', 'sequence_search', 'sequence_get', 'sequence_feature_edit'], prompt: 'Help me find, inspect or edit this DNA construct: ' },
  { id: 'build-protein', tools: ['sequence_protein_build'], prompt: 'Build this protein fusion as a temporary DNA construct: ' },
  { id: 'edit-protein', tools: ['sequence_protein_get', 'sequence_protein_edit'], requiresAll: true, prompt: 'Create a temporary sequence derivative with these protein edits: ' },
  { id: 'primers', tools: ['sequence_get', 'sequence_mutagenesis_primers'], requiresAll: true, prompt: 'Design and compare primers for this sequence derivative: ' },
  { id: 'products', tools: ['purchase_recommendation'], prompt: 'Find products and suppliers meeting these requirements: ' },
  { id: 'remember', tools: ['memory'], prompt: 'Remember this for future chats: ' },
  { id: 'interactive', tools: ['html_output'], prompt: 'Create an interactive explanation of ' }
].map(action => Object.freeze({ icon: 'context', ...action, tools: Object.freeze(action.tools),
  labelKey: `slash.${action.id}.label`, descriptionKey: `slash.${action.id}.description`
})));

export function availableSlashActions(state = {}) {
  const disabled = new Set(state.settings?.agent?.disabledMcpToolNames || []);
  return AGENT_SLASH_ACTIONS.filter(action => action.requiresAll
    ? action.tools.every(tool => !disabled.has(tool))
    : action.tools.some(tool => !disabled.has(tool)));
}

export function slashActionQuery(value = '') {
  const match = /^\s*\/([^\s/]*)$/.exec(String(value));
  return match ? match[1].toLowerCase() : null;
}

export function slashActionPrompt(action, value = '') {
  // Replace the leading slash token while preserving any description after it.
  const text = String(value).replace(/^\s*\/[^\s/]*(?:\s+|$)/, '').trimStart();
  return `${action.prompt}${text}`;
}

export function expandSlashAction(value = '', state = {}) {
  const match = /^\s*\/([a-z][a-z0-9_-]*)\s+([\s\S]+)$/i.exec(String(value));
  const action = match && availableSlashActions(state).find(item => item.id === match[1].toLowerCase());
  return action ? `${action.prompt}${match[2].trim()}` : String(value);
}
