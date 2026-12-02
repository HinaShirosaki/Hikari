import { NOTEBOOK_SOURCE_EVENT } from '../../../lib/notebook-source.js';
import { createEntryListRenderer } from '../entry/entry-list-renderer.js';
import { buildProtocolStepsHtml, buildViewerMetaHtml } from '../entry/viewer-renderer.js';
import { resolveEntryExperimentName } from '../entry/entry-helpers.js';
import { notebookText as text, notebookMessage, setNotebookText } from '../localization.js';
import { createSourceAttachment } from './source-attachment.js';
import { sourceTables, sourceLinkedResults } from './source-markup.js';
import { buildNotebookToolCalculationsHtml } from '../../../lib/notebook-tool-calculations.js';
import { exportSourcePage } from './source-export.js';

// A read-only provider renders into the normal Notebook surfaces. Its records,
// selection and requests never replace the local workspace or saved app state.
export function createNotebookSourceController({ state, elements: el, safeText, notesPreview, onClose, onOpen, canOpen = () => true }) {
  const view = el.notebookProtocolArea?.closest?.('.view'), doc = view?.ownerDocument;
  if (!doc?.createElement) return { active: () => false, getContext: () => null, getEntry: () => null, close() {}, renderList() {}, showProject() {}, openPage() {}, open() { throw new Error('Notebook viewing is unavailable.'); } };
  const previewHost = doc.createElement('div'); previewHost.className = 'notebook-source-attachment'; previewHost.hidden = true;
  el.notebookProtocolArea.querySelector('.biology-notebook-viewer-scroll').append(previewHost);
  let active = null, entry = null, pageResult = null, pages = [], cursor = '', assets = [], assetCursor = '', sequence = 0, listSequence = 0, searchTimer = null;
  const changedControls = new Map();
  const list = createEntryListRenderer({ listEl: el.notebookEntryList, notebookType: 'biology', safeText,
    getProjects: () => active ? [active.index.project] : [], getNotebookEntries: () => pages,
    getEditingEntryId: () => entry?.id || '', getActiveProjectDashboardId: () => entry ? '' : active?.index.project.id || '' });
  const attachment = createSourceAttachment({ host: previewHost, text, read: path => active.provider.readAsset(path), documentObject: doc });
  function changed() { doc.defaultView.dispatchEvent(new CustomEvent(NOTEBOOK_SOURCE_EVENT)); }
  function protect() {
    for (const control of el.notebookProtocolArea.querySelectorAll('input,textarea,button,[contenteditable]')) {
      if (control.closest('[data-plugin-module-content]') || control.hasAttribute('data-notebook-source-control')) continue;
      if (!changedControls.has(control)) changedControls.set(control, { disabled: control.disabled, readOnly: control.readOnly });
      if ([el.notebookExportBtn, el.notebookPrintBtn].includes(control)) { control.disabled = !entry; continue; }
      if (control.matches('textarea,input:not([type=file]):not([type=checkbox]):not([type=radio])')) control.readOnly = true;
      else control.disabled = true;
    }
  }
  function renderList() {
    if (!active) return;
    list.renderEntries();
    if (cursor) {
      const more = doc.createElement('button'); more.type = 'button'; more.className = 'ghost-btn'; more.dataset.notebookSourceAction = 'more';
      setNotebookText(more, 'stream.more'); el.notebookEntryList.append(more);
    }
  }
  function error(message) {
    if (!active) return;
    const output = doc.createElement('p'); output.className = 'small-note notebook-source-error'; output.setAttribute('role', 'status'); output.textContent = message;
    el.notebookEntryList.append(output);
  }
  async function loadPages(append = false) {
    if (!active) return;
    const before = active, request = ++listSequence;
    try {
      const result = await before.provider.listPages({ cursor: append ? cursor : '', query: el.notebookSearchInput.value.trim() });
      if (active !== before || request !== listSequence) return;
      pages = append ? [...pages, ...result.items] : result.items; cursor = result.nextCursor; renderList();
    } catch (failure) { if (active === before && request === listSequence) error(failure.message); }
  }
  async function openPage(id) {
    if (!active) return false;
    const before = active, request = ++sequence;
    attachment.clear();
    el.notebookProtocolArea.setAttribute('aria-busy', 'true');
    try {
      const result = await before.provider.readPage(id);
      if (active !== before || request !== sequence) return false;
      pageResult = result; entry = result.entry; entry.projectId = before.index.project.id;
      el.notebookProtocolArea.querySelector('.biology-notebook-viewer-scroll').append(previewHost);
      el.notebookEmptyState.hidden = true; el.notebookProjectDashboard.hidden = true; el.notebookPageStarter.hidden = true;
      el.notebookProtocolArea.hidden = false; el.notebookProtocolEditor.hidden = true; el.notebookExperimentName.hidden = true;
      el.notebookProtocolTitle.hidden = false; el.notebookProtocolTitle.textContent = resolveEntryExperimentName(entry, result.notebookProtocol);
      el.notebookProtocolMeta.removeAttribute('data-i18n'); el.notebookProtocolMeta.innerHTML = buildViewerMetaHtml({ entry });
      const online = doc.createElement('span'); online.className = 'notebook-source-status'; setNotebookText(online, 'stream.online');
      online.title = before.index.publishedAt || ''; el.notebookProtocolMeta.append(' · ', online);
      el.notebookSteps.innerHTML = buildProtocolStepsHtml({ protocol: result.notebookProtocol, values: entry.values || {}, safeText, settings: state.settings || {} });
      el.notebookResult.value = entry.result || ''; notesPreview.refresh({ reset: true });
      el.notebookResultTableHost.innerHTML = sourceTables(entry, safeText); el.notebookResultTableWrap.hidden = !el.notebookResultTableHost.childElementCount;
      el.notebookLinkedResults.innerHTML = sourceLinkedResults(result.related, safeText);
      el.notebookToolCalculations.innerHTML = buildNotebookToolCalculationsHtml({ calculations: entry.toolCalculations, safeText });
      assets = result.files || []; assetCursor = ''; renderAssets(el.notebookResultAttachments);
      renderList(); protect(); changed(); return true;
    } catch (failure) { if (active === before && request === sequence) error(failure.message); return false; }
    finally { if (active === before && request === sequence) el.notebookProtocolArea.removeAttribute('aria-busy'); }
  }
  function renderAssets(host) {
    host.replaceChildren(); host.hidden = !assets.length && !assetCursor;
    for (const [index, file] of assets.entries()) {
      const button = doc.createElement('button'); button.type = 'button'; button.className = 'ghost-btn notebook-source-file';
      button.dataset.notebookSourceAction = 'file'; button.dataset.notebookSourceIndex = String(index); button.dataset.notebookSourceControl = '';
      button.textContent = file.path.split('/').at(-1); button.title = file.path; host.append(button);
    }
    if (assetCursor) {
      const more = doc.createElement('button'); more.type = 'button'; more.className = 'ghost-btn'; more.dataset.notebookSourceAction = 'filesMore';
      setNotebookText(more, 'stream.more'); host.append(more);
    }
  }
  async function loadAssets(append = false) {
    if (!active) return;
    const before = active, request = ++sequence;
    try {
      const result = await before.provider.listAssets({ cursor: append ? assetCursor : '' });
      if (active !== before || request !== sequence) return;
      assets = append ? [...assets, ...result.items] : result.items; assetCursor = result.nextCursor;
      renderAssets(entry ? el.notebookResultAttachments : el.notebookProjectDashboard.querySelector('.notebook-source-files'));
    } catch (failure) { if (active === before) error(failure.message); }
  }
  function showProject() {
    if (!active) return;
    sequence++; entry = null; attachment.clear(); el.notebookProtocolArea.hidden = true; el.notebookEmptyState.hidden = true;
    const { project, pageCount, fileCount } = active.index;
    el.notebookProjectDashboard.innerHTML = `<section class="project-dashboard-hero"><h2>${safeText(project.name)}</h2>
      <p>${safeText(project.description || '')}</p><p class="small-note">${notebookMessage('stream.summary', { pages: pageCount, files: fileCount })}</p>
      <button type="button" class="ghost-btn" data-notebook-source-action="files" data-i18n="notebook.stream.files">${safeText(text('stream.files'))}</button>
      <div class="notebook-source-files" hidden></div></section>`;
    el.notebookProjectDashboard.hidden = false; el.notebookPageStarter.hidden = true; renderList(); changed();
  }
  function close(notify = true) {
    if (!active) return;
    const before = active;
    active = null; entry = null; pageResult = null; pages = []; assets = []; cursor = ''; assetCursor = ''; sequence++; listSequence++;
    clearTimeout(searchTimer); attachment.clear(); view.removeAttribute('data-notebook-source');
    el.notebookProtocolArea.removeAttribute('aria-busy');
    for (const [control, previous] of changedControls) if (control.isConnected) { control.disabled = previous.disabled; control.readOnly = previous.readOnly; }
    changedControls.clear(); onClose(); changed();
    if (notify) void Promise.resolve(before.provider.close?.()).catch(() => {});
  }
  view.addEventListener('click', event => {
    if (!active || (event.target.closest('[data-plugin-module-content]') && !el.notebookEntryList.contains(event.target))) return;
    if ([el.notebookExportBtn, el.notebookPrintBtn].some(button => button?.contains(event.target))) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (pageResult && entry) void exportSourcePage({ result: pageResult, provider: active.provider, pdfSettings: state.settings?.notebookPdf || {}, print: el.notebookPrintBtn.contains(event.target) }).catch(failure => error(failure.message));
      return;
    }
    const action = event.target.closest('[data-notebook-source-action]');
    const page = event.target.closest('[data-notebook-entry-id]'), folder = event.target.closest('[data-notebook-folder-toggle]');
    const project = event.target.closest('[data-notebook-project-id]');
    if (action || page || folder || project) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (page) void openPage(page.dataset.notebookEntryId);
      else if (folder) list.toggleFolder(folder.dataset.notebookFolderToggle);
      else if (project) showProject();
      else if (action.dataset.notebookSourceAction === 'more') void loadPages(true);
      else if (action.dataset.notebookSourceAction === 'files') void loadAssets();
      else if (action.dataset.notebookSourceAction === 'filesMore') void loadAssets(true);
      else if (action.dataset.notebookSourceAction === 'file') {
        const file = assets[Number(action.dataset.notebookSourceIndex)];
        if (file) { if (!entry) el.notebookProjectDashboard.append(previewHost); void attachment.open(file); }
      }
      return;
    }
    if ([el.notebookNewExperimentBtn, el.notebookHeaderAddProjectBtn].some(button => button?.contains(event.target))) {
      const button = event.target.closest('button'); event.preventDefault(); event.stopImmediatePropagation(); close();
      // HTMLElement.click() ignores a nested click on the same control.
      queueMicrotask(() => button.click()); return;
    }
    if (el.notebookProtocolArea.contains(event.target) && !event.target.closest('[data-notebook-source-control]') && event.target.closest('button,[data-sample-link],.notebook-placeholder')) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  }, true);
  for (const type of ['dblclick', 'beforeinput', 'paste', 'drop', 'contextmenu']) view.addEventListener(type, event => {
    if (active && el.notebookProtocolArea.contains(event.target) && !event.target.closest('[data-plugin-module-content]')) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  el.notebookSearchInput.addEventListener('input', event => {
    if (!active) return; event.stopImmediatePropagation(); clearTimeout(searchTimer); searchTimer = setTimeout(() => { void loadPages(); }, 250);
  }, true);
  return {
    active: () => !!active, getContext: () => active ? { ...active.context, entryId: entry?.id || '' } : null,
    getEntry: () => entry, renderList, openPage, showProject, close,
    open({ context, index, provider }) {
      if (!canOpen()) throw new Error(text('stream.saveFirst'));
      if (!active) onOpen();
      active = { context, index, provider }; pages = index.items; cursor = index.nextCursor; view.dataset.notebookSource = 'stream'; showProject();
      return { applied: true };
    }
  };
}
