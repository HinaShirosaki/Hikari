// Session-only context: downloaded views never become a user's private project.
const contexts = new WeakMap();
export const SERVER_PROJECT_CONTEXT_EVENT = 'hikari:server-project-context';
export function getServerProjectContext(state) {
  const value = contexts.get(state);
  return value?.storagePath === state.settings?.storagePath ? value : null;
}
export function setServerProjectContext(state, value, windowObject = globalThis.window) {
  if (value) contexts.set(state, value); else contexts.delete(state);
  if (windowObject?.CustomEvent) windowObject.dispatchEvent(new windowObject.CustomEvent(SERVER_PROJECT_CONTEXT_EVENT));
}
export const isServerProjectReadOnly = state => getServerProjectContext(state)?.readOnly === true;
export const isServerProjectTemporary = state => {
  const value = contexts.get(state);
  return value?.readOnly === true && (value.applying === true || value.storagePath === state.settings?.storagePath);
};
export const maySaveServerProject = state => !isServerProjectReadOnly(state) || contexts.get(state)?.applying === true;
