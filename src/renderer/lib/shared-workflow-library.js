const libraries = new WeakMap();
export const getSharedWorkflowLibrary = state => libraries.get(state) || null;
export function setSharedWorkflowLibrary(state, value) { if(value)libraries.set(state,value);else libraries.delete(state); }
export function rememberSharedWorkflowLibrary(state) {
  const library = libraries.get(state);if(!library)return;
  const current = new Map((state.workflowTemplates||[]).filter(template=>template.sharedServerKey===library.serverKey).map(template=>[template.id,template]));
  library.entries = library.entries.map(entry=>({id:entry.id,value:current.get(entry.id)||null}));
}
export function restoreSharedWorkflowLibrary(state) {
  const library = libraries.get(state);if(!library)return false;
  const before=JSON.stringify(state.workflowTemplates);
  const ids = new Set(library.entries.map(entry=>entry.id));
  state.workflowTemplates=[...(state.workflowTemplates||[]).filter(template=>!ids.has(template.id)),...library.entries.map(entry=>entry.value).filter(Boolean).map(value=>structuredClone(value))];
  return before!==JSON.stringify(state.workflowTemplates);
}
export const workflowParticipants = state => getSharedWorkflowLibrary(state)?.participants || state.members || [];
