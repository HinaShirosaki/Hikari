import { sharedPublication, canonical } from '../../shared/shared-project-merge.mjs';
import { getServerProjectContext, setServerProjectContext } from '../lib/server-project-context.js';
import { getSharedWorkflowLibrary, rememberSharedWorkflowLibrary, restoreSharedWorkflowLibrary } from '../lib/shared-workflow-library.js';

function stateRecord(snapshot) {
  const value = sharedPublication({ ...snapshot, files: [], unavailable: [] });
  return { project: value.project, collections: value.collections };
}
function materialize(value, root, key = '') {
  if (typeof value === 'string') {
    if (value.startsWith('workspace:')) {
      const relative = value.slice(10), parts = relative.split('/');
      if (!relative || relative.length > 1800 || parts.some(part => !part || ['.', '..', '.hikari-sync', '.ssh', '.aws', '.codex', '.git', 'node_modules'].includes(part)
        || /^\.env(?:\.|$)/.test(part) || /[. ]$/.test(part) || /[\\\x00-\x1f<>:"|?*]/.test(part))) throw new Error('Unsafe shared project path.');
      return /relative|relpath/i.test(key) ? relative : `${root.replace(/[\\/]+$/, '')}/${relative}`;
    }
    if (/(?:path|folder|directory)/i.test(key)) {
      if (value.replace(/\\/g, '/').split('/').includes('..')) throw new Error('Unsafe shared project path.');
      if (/^(?:[a-z]:[\\/]|[\\/]|file:)/i.test(value) || value.startsWith('external:')) return '';
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(child => materialize(child, root, key));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([field, child]) => [field, materialize(child, root, field)]));
  return value;
}
export function createSharedWorkspaceHandler({ state, snapshots, persist, render = () => {}, isEditing = () => false,
  openWorkspace, windowObject = globalThis.window, documentObject = globalThis.document }) {
  let held = null, timer = null;
  function release() {
    if (held?.element) held.element.inert = held.inert;
    held = null; clearTimeout(timer); timer = null;
  }
  function verify(request) {
    if (request.storagePath !== state.settings.storagePath || isEditing()) throw new Error('Finish editing before applying shared project updates.');
    const current = snapshots().find(snapshot => snapshot.project.id === request.projectId);
    if (!current || canonical(stateRecord(current)) !== canonical(stateRecord(request.expected))) throw new Error('The project changed while syncing. Your edits were kept; retry sync.');
  }
  function apply(publication, expected) {
    const incoming = materialize(publication, state.settings.storagePath), projectId = incoming.project.id;
    const updates = {};
    for (const [key, records] of Object.entries(incoming.collections)) {
      if (['chemicals', 'sequences'].includes(key)) continue;
      if(key==='workflowTemplates') {
        const shared=new Set((getSharedWorkflowLibrary(state)?.entries||[]).map(entry=>entry.id));
        const before=new Set((expected?.collections?.[key]||[]).map(record=>record.id));
        const local=state[key]||[],incoming=records.filter(record=>!shared.has(record.id));
        if(local.some(record=>!shared.has(record.id)&&incoming.some(next=>next.id===record.id)&&!before.has(record.id)))throw new Error('A shared record conflicts with another local record.');
        updates[key]=[...local.filter(record=>shared.has(record.id)||!before.has(record.id)),...incoming];continue;
      }
      const before = new Set((expected?.collections?.[key] || []).map(record => record.id));
      const current = state[key] || [], next = new Set(records.map(record => record.id));
      if (current.some(record => next.has(record.id) && !before.has(record.id))) throw new Error('A shared record conflicts with another local record. Open a separate shared workspace.');
      updates[key] = [...current.filter(record => !before.has(record.id)), ...records];
    }
    state.projects = [...state.projects.filter(project => project.id !== projectId), incoming.project];
    for (const [key, value] of Object.entries(updates)) state[key] = value;
  }
  return async request => {
    if (request.stage === 'setContext') { setServerProjectContext(state, request.context || null, windowObject); return { applied: true }; }
    if (request.stage === 'endApply') { if (held?.lease === request.lease) release(); return { applied: true }; }
    if (request.stage === 'open') {
      if (!openWorkspace || isEditing()) throw new Error('Save or close open drafts before opening a shared workspace.');
      if (request.sourceStoragePath !== state.settings.storagePath) throw new Error('Workspace changed before the shared project opened.');
      if (request.publication) materialize(request.publication, request.storagePath);
      const before = getServerProjectContext(state);
      rememberSharedWorkflowLibrary(state);
      const globalInventory = request.context ? structuredClone(state.labInventory) : null;
      setServerProjectContext(state, request.context ? { ...request.context, applying: true } : null, windowObject);
      try { await openWorkspace(request.storagePath, request.publication ? async () => {
        apply(request.publication, null);
        restoreSharedWorkflowLibrary(state);
        const linked = materialize(request.publication.collections.chemicals || [], request.storagePath);
        if (globalInventory) state.labInventory = globalInventory;
        else state.labInventory.chemicals = linked;
        const result = await persist({ owner: '', external: true, resetHistory: true });
        if (result?.ok === false) throw new Error(result.error || 'Could not save the shared workspace.');
      } : null); }
      catch (error) {
        setServerProjectContext(state, before ? { ...before, applying: true } : null, windowObject);
        if (state.settings.storagePath !== request.sourceStoragePath) await openWorkspace(request.sourceStoragePath, null).catch(() => {});
        setServerProjectContext(state, before, windowObject); render(); throw error;
      }
      setServerProjectContext(state, request.context || null, windowObject);
      const templatesChanged=restoreSharedWorkflowLibrary(state);
      if(templatesChanged&&!request.context?.readOnly){const saved=await persist({owner:'',external:true});if(saved?.ok===false)throw new Error(saved.error||'Could not save shared workflow templates.');}
      render(); windowObject?.dispatchEvent(new CustomEvent('hikari:storage-changed')); return { applied: true };
    }
    if (request.stage === 'beginApply') {
      if (held) throw new Error('Shared project updates are already being applied.');
      verify(request);
      const element = documentObject?.querySelector('.workspace-main'), lease = globalThis.crypto.randomUUID();
      rememberSharedWorkflowLibrary(state);
      held = { ...request, lease, element, inert: element?.inert || false };
      if (element) element.inert = true;
      timer = setTimeout(release, 30000); return { lease };
    }
    if (request.stage === 'apply') {
      if (!held || held.lease !== request.lease) throw new Error('Shared project update expired. Retry sync.');
      verify(held);
      try {
        apply(request.publication, held.expected);
        restoreSharedWorkflowLibrary(state);
        const result = await persist({ owner: '', external: true });
        if (result?.ok === false) throw new Error(result.error || 'Could not save shared project changes.');
        render(); return { applied: true };
      } finally { release(); }
    }
    throw new Error('Unknown shared workspace request.');
  };
}
