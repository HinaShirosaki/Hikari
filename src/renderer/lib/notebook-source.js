// Native Notebook data providers are session-only and never enter saved app state.
const controllers = new WeakMap();
export const NOTEBOOK_SOURCE_EVENT = 'hikari:notebook-source-changed';
export const registerNotebookSource = (state, controller) => controllers.set(state, controller);
export const getNotebookSource = state => controllers.get(state) || null;
export const getNotebookSourceContext = state => getNotebookSource(state)?.getContext() || null;
