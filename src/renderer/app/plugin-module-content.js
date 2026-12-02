import { i18n } from '../lib/i18n/index.js';
import { getServerProjectContext, SERVER_PROJECT_CONTEXT_EVENT } from '../lib/server-project-context.js';
import { validateModuleContent } from './plugin-bridge/module-content-model.js';
import { renderModuleWidgets } from './plugin-bridge/module-content-renderer.js';
import { createModuleContentTargets } from './plugin-bridge/module-content-targets.js';
import { getNotebookSourceContext, NOTEBOOK_SOURCE_EVENT } from '../lib/notebook-source.js';

// Plugins own their content and handle events in isolated frames. The host owns
// fixed slots, typed widgets, selection metadata and native navigation.
export function createPluginModuleContent({ state, windowObject, getRegistration, getModules = () => null, showView = () => {}, onInvalidate = null }) {
  const doc = windowObject?.document, contributions = new Map(), lastContexts = new Map();
  const targets = createModuleContentTargets({ state, doc, getModules, showView }), modules = ['notebook', 'workflow'], slots = ['rail', 'header', 'panel', 'details'];
  const entries = () => [...contributions].flatMap(([frame, values]) => [...values.values()].map(entry => [frame, entry]));
  const target = module => { if (!modules.includes(module)) throw new Error('Unsupported native module.'); return targets[module]; };
  let workspaceKey = '', workspaceRevision = 0;
  function context(module = 'notebook') {
    const native = target(module), workspace = getNotebookSourceContext(state) || getServerProjectContext(state), key = `${state.settings?.storagePath || ''}|${workspace?.key || ''}|${workspace?.applying === true}`;
    if (key !== workspaceKey) { workspaceKey = key; workspaceRevision++; }
    return { module, workspaceRevision, activeView: doc?.body?.dataset?.activeView || '', ...native.context() };
  }
  function live(frame, entry) {
    const registration = getRegistration(frame);
    return registration && registration === entry.registration && registration.plugin.enabled !== false && registration.plugin.permissions?.includes('layout');
  }
  function send(frame, entry, event, payload) {
    if (live(frame, entry)) frame.postMessage({ hikari: 1, event, payload }, entry.registration.origin);
  }
  function restoreTree(module) {
    const { tree, home } = target(module); if (tree() && home() && tree().parentElement !== home()) home().append(tree());
  }
  function position() {
    for (const module of modules) {
      const toolbar = targets[module].position(), values = entries().filter(([, entry]) => entry.data.module === module).map(([, entry]) => entry);
      for (const entry of values) for (const root of entry.roots) {
        const slot = targets.slot(module, root.dataset.moduleSlot);
        if (slot && root.parentElement !== slot) slot.append(root); else if (!slot) root.remove();
      }
      const items = values.flatMap(entry => entry.toolbarItems);
      if (toolbar && items.some((item, index) => toolbar.children[index] !== item)) toolbar.prepend(...items);
      for (const name of slots) { const slot = targets.slot(module, name); if (slot) slot.hidden = !slot.childElementCount; }
    }
  }
  function notify() {
    position(); const values = new Map(modules.map(module => [module, context(module)])), changed = new Set();
    for (const [module, value] of values) {
      const serialized = JSON.stringify(value); if (lastContexts.get(module) !== serialized) { changed.add(module); lastContexts.set(module, serialized); }
    }
    const provider = (getNotebookSourceContext(state) || getServerProjectContext(state))?.providerId;
    for (const [frame, entry] of entries()) {
      if (!live(frame, entry)) { if (onInvalidate) onInvalidate(frame); else clear(frame); continue; }
      if (provider !== entry.registration.plugin.id && entry.roots.some(root => root.contains(targets[entry.data.module].tree()))) restoreTree(entry.data.module);
      if (changed.has(entry.data.module)) send(frame, entry, 'app.moduleContext', values.get(entry.data.module));
    }
  }
  function clear(frame, module) {
    const owned = contributions.get(frame); if (!owned) return false; let cleared = false;
    for (const [name, entry] of owned) {
      if (module && module !== name) continue;
      if (entry.roots.some(root => root.contains(targets[name].tree()))) restoreTree(name);
      for (const item of entry.toolbarItems) item.remove(); for (const root of entry.roots) root.remove(); owned.delete(name); cleared = true;
    }
    if (!owned.size) contributions.delete(frame);
    for (const name of modules) for (const key of slots) { const slot = targets.slot(name, key); if (slot) slot.hidden = !slot.childElementCount; }
    return cleared;
  }
  function set(input, frame) {
    const registration = getRegistration(frame);
    if (!registration || registration.plugin.enabled === false || !registration.plugin.permissions?.includes('layout')) throw new Error('Native module content requires layout permission.');
    const data = validateModuleContent(input), native = target(data.module);
    if (!['rail', 'header', 'panel'].every(name => targets.slot(data.module, name))) throw new Error('Update Hikari to use native module content.');
    const previous = contributions.get(frame)?.get(data.module), drafts = previous?.drafts || new Map();
    const focused = doc.activeElement?.dataset?.moduleField ? { form: doc.activeElement.dataset.moduleForm, instance: doc.activeElement.dataset.moduleInstance,
      field: doc.activeElement.dataset.moduleField, selection: [doc.activeElement.selectionStart, doc.activeElement.selectionEnd] } : null;
    clear(frame, data.module);
    const entry = { registration, data, roots: [], toolbarItems: [], bindings: [], drafts, liveDrafts: new Set() };
    if (!contributions.has(frame)) contributions.set(frame, new Map()); contributions.get(frame).set(data.module, entry);
    const toolbar = doc.createElement('div');
    const widgets = renderModuleWidgets({ doc, entry, toolbar, emit: (id, values) => send(frame, entry, 'app.moduleAction', { module: data.module, id, ...(values ? { values } : {}) }),
      nativeTree: () => {
        const placeholder = doc.createElement('div');
        if ((getNotebookSourceContext(state) || getServerProjectContext(state))?.providerId === registration.plugin.id && native.tree()) placeholder.append(native.tree());
        return placeholder;
      } }); entry.widgets = widgets;
    for (const name of slots) {
      const content = widgets.render(data[name]); if (!content) continue;
      const root = doc.createElement('div'); root.dataset.pluginModuleContent = registration.plugin.id; root.dataset.moduleSlot = name; root.append(content); entry.roots.push(root);
    }
    for (const key of drafts.keys()) if (!entry.liveDrafts.has(key)) drafts.delete(key);
    position();
    if (focused) for (const input of targets.slot(data.module, 'panel').querySelectorAll('[data-module-field]')) if (input.dataset.moduleForm === focused.form && input.dataset.moduleInstance === focused.instance && input.dataset.moduleField === focused.field) {
      input.focus({ preventScroll: true }); input.setSelectionRange(...focused.selection); break;
    }
    return { module: data.module, mounted: true };
  }
  function openRecord(input) {
    const opened = target(input.module).open(input);
    return opened?.then ? opened.then(() => ({ opened: true })) : { opened: true };
  }
  if (windowObject?.MutationObserver && doc?.body) {
    const observer = new windowObject.MutationObserver(notify);
    for (const id of ['biology-notebook-protocol-title', 'workflow-execution-title']) {
      const title = doc.getElementById(id); if (title) observer.observe(title, { childList: true, subtree: true });
    }
    const board = doc.getElementById('workflow-execution-board'); if (board) observer.observe(board, { childList: true });
    observer.observe(doc.body, { attributes: true, attributeFilter: ['data-active-view'] });
    for (const id of ['biology-notebook-protocol-area', 'biology-notebook-project-dashboard']) {
      const area = doc.getElementById(id); if (area) observer.observe(area, { attributes: true, attributeFilter: ['hidden'] });
    }
    doc.getElementById('biology-notebook-project-select')?.addEventListener('change', notify);
    for (const id of ['biology-notebook-entry-list', 'workflow-list']) doc.getElementById(id)?.addEventListener('click', () => windowObject.setTimeout(notify, 0));
    for (const id of ['biology-notebook-search', 'workflow-search']) doc.getElementById(id)?.addEventListener('input', notify);
    windowObject.addEventListener(SERVER_PROJECT_CONTEXT_EVENT, notify); windowObject.addEventListener('hikari:app-ready', notify);
    windowObject.addEventListener(NOTEBOOK_SOURCE_EVENT, notify);
    i18n.subscribe(() => { for (const [, entry] of entries()) entry.widgets?.refreshLabels(); });
  }
  return { set, clear, context, openRecord };
}
