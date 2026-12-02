import { isServerProjectReadOnly, SERVER_PROJECT_CONTEXT_EVENT } from '../lib/server-project-context.js';

// Native modules keep their existing renderers, navigation and attachment viewers.
// A read-only server session disables mutation controls and the core save gate
// independently rejects writes, including calls made without a DOM event.
export function installServerProjectReadOnly({ state, documentObject = document, windowObject = window }) {
  const changed = new Map();
  const allowed = element => element.closest?.('[data-plugin-module-content]') || (!/(?:new|create|delete|remove|import|upload|save|edit|rename|add)/i.test(`${element.id || ''} ${element.getAttribute?.('aria-label') || ''}`) && (element.matches?.('[data-server-readonly-allow],input[type="search"],input[data-readonly-search]')
    || element.closest?.('[data-plugin-module-content],.biology-notebook-page-list,.folder-tree-template,.left-rail-template__list,[role="tablist"]')
    || /(?:search|filter|export|print|preview|zoom|previous|next|back|close|fold|collapse|expand|open|select|list|tab)/i.test(element.id || '')
      && !/(?:new|create|delete|remove|import|upload|save|edit|rename|add)/i.test(element.id || '')
    || element.matches?.('[data-project-process-open],[data-project-paper-open],[data-workflow-step-open-notebook]')));
  const scope = element => element.closest?.('.view:not(.plugin-view)') && !element.closest?.('#setting-view');
  function sync() {
    const readOnly = isServerProjectReadOnly(state);
    documentObject.body?.toggleAttribute('data-server-readonly', readOnly);
    if (!readOnly) {
      for (const [element, previous] of changed) { if (element.isConnected) { element.disabled = previous.disabled; element.readOnly = previous.readOnly; } }
      changed.clear(); return;
    }
    for (const element of changed.keys()) if (!element.isConnected) changed.delete(element);
    for (const element of documentObject.querySelectorAll('.view button,.view input,.view select,.view textarea,.view [contenteditable="true"]')) {
      if (!scope(element) || allowed(element)) continue;
      if (!changed.has(element)) changed.set(element, { disabled: element.disabled, readOnly: element.readOnly });
      if (element.matches('textarea,input:not([type="checkbox"]):not([type="radio"]):not([type="file"])')) element.readOnly = true;
      else element.disabled = true;
    }
  }
  function prevent(event) {
    if (!isServerProjectReadOnly(state) || !scope(event.target)) return;
    const control = event.target.closest?.('button,input,select,textarea,[contenteditable="true"],canvas,.tabulator');
    if (!control || allowed(control) || (['click', 'contextmenu'].includes(event.type) && control.matches('textarea,input'))) return;
    event.preventDefault(); event.stopImmediatePropagation();
  }
  for (const type of ['click', 'dblclick', 'beforeinput', 'paste', 'drop', 'contextmenu']) documentObject.addEventListener(type, prevent, true);
  windowObject.addEventListener(SERVER_PROJECT_CONTEXT_EVENT, sync);
  const observer = new windowObject.MutationObserver(sync);
  observer.observe(documentObject.body, { childList: true, subtree: true }); sync();
  return () => { observer.disconnect(); windowObject.removeEventListener(SERVER_PROJECT_CONTEXT_EVENT, sync); };
}
