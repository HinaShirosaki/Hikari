// Fetch independent feature graphs together. Promise.all keeps declaration
// order for initialization, even if a later module loads first. A broken
// feature still cannot prevent the other controllers from registering.
const entries = [
  ['./biology-notebook.js', 'biologyNotebookManifest'],
  ['./protocol.js', 'protocolManifest'],
  ['./agent-chat.js', 'agentChatManifest'],
  ['./agent-chat-rail.js', 'agentChatRailManifest'],
  ['./workflow.js', 'workflowManagementManifest'],
  ['./papers.js', 'papersManifest'],
  ['./lab-common-inventory.js', 'labCommonInventoryManifest'],
  ['./personal-inventory.js', 'personalInventoryManifest'],
  ['./assay.js', 'assayManifest'],
  ['./sequence-viewer.js', 'sequenceViewerManifest'],
  ['./tool-box.js', 'toolBoxManifest'],
  ['./settings.js', 'settingsManifest'],
  ['./home-dashboard.js', 'homeDashboardManifest']
];

async function loadManifest([specifier, exportName]) {
  try {
    return (await import(specifier))[exportName];
  } catch (error) {
    console.error(`Module manifest "${specifier}" failed to load:`, error);
    return null;
  }
}

export const rendererModuleManifests = (await Promise.all(entries.map(loadManifest))).filter(Boolean);
