import { createMarkdownRevision, fieldsForRecord } from '../../shared/record-markdown/fields.mjs';
import { showTransientNotice } from '../lib/notify.js';

const queues = new WeakMap();
const revisionKey = revision => JSON.stringify(revision);
const SAVE_SLICE_MS = 8;
let savesInFlight = 0;

// True from the moment a save is queued until storage answers, including the
// hashing before its IPC starts. A reload in that window loses the edit.
export const hasPendingMarkdownSaves = () => savesInFlight > 0;

function workspaceQueue(state, root) {
  let roots = queues.get(state);
  if (!roots) { roots = new Map(); queues.set(state, roots); }
  let queue = roots.get(root);
  if (!queue) {
    queue = { pending: Promise.resolve(), revisions: new Map(), pendingRevisions: new Map(), protocols: { ids: new Set() } };
    roots.set(root, queue);
  }
  return queue;
}

const protocolIds = records => new Set((records || []).map(record => record?.id).filter(Boolean));

// A new import starts a new baseline. An older in-flight save can still
// finish, but must not give the new session permission to delete records.
export function rememberImportedProtocols(state, records) {
  const root = String(state.settings?.storagePath || '');
  workspaceQueue(state, root).protocols = { ids: protocolIds(records) };
}

export function knownProtocolIds(state) {
  return new Set(workspaceQueue(state, String(state.settings?.storagePath || '')).protocols.ids);
}

// The records are already on disk. Put their acknowledgement behind any
// previously captured snapshots so those saves cannot treat them as deleted.
export function rememberProtocolAdditions(state, records) {
  const queue = workspaceQueue(state, String(state.settings?.storagePath || ''));
  const baseline = queue.protocols;
  const ids = protocolIds(records);
  queue.pending = queue.pending.catch(() => {}).then(() => {
    for (const id of ids) baseline.ids.add(id);
  });
}

function trimHistory(queue, history, latest) {
  for (const key of history) {
    if (history.size <= 64) break;
    if (!queue.pendingRevisions.has(key) && key !== revisionKey(latest)) history.delete(key);
  }
}

// A final queued snapshot waits for earlier autosaves and retries failed ones.
// Editor saves only commit to renderer state; navigation must wait for storage.
export async function flushMarkdownRecordState(api, state, pendingSnapshot) {
  if (!api?.autoSaveDataFile || !String(state.settings?.storagePath || '').trim()) return;
  const result = await (pendingSnapshot ?? syncMarkdownRecordState(api, state));
  if (result?.ok !== true) throw new Error(result?.error || 'Unable to save changes to the storage folder.');
  const skipped = result.sidecarPaths?.skippedRecords || [];
  if (skipped.length) throw new Error(skipped.map(record => record.message || `Record ${record.id} was not saved.`).join('\n'));
  return result;
}

// Capture records before hashing/IPC, and acknowledge only still-matching live
// records. An old save must not advance the revision of a newer editor change.
export async function syncMarkdownRecordState(api, state, filePath = '') {
  savesInFlight++;
  try { return await queueMarkdownRecordState(api, state, filePath); }
  finally { savesInFlight--; }
}

async function queueMarkdownRecordState(api, state, filePath) {
  let sliceStart = globalThis.scheduler?.yield ? performance.now() : 0;
  // Match persistState's JSON representation. Older generated primer tables
  // can still contain UI formatter callbacks in memory; those are not record
  // data and must not prevent the rest of the workspace from reaching storage.
  const snapshot = JSON.parse(JSON.stringify(state));
  const root = String(snapshot.settings?.storagePath || filePath);
  const queue = workspaceQueue(state, root);
  const baseline = queue.protocols;
  // Keep captured baselines until every queued save using them has finished.
  // The bounded history must not evict the baseline of a large typing burst.
  const captured = new Set([...(snapshot.protocols || []), ...(snapshot.notebookEntries || [])]
    .filter(record => record?.markdownRevision).map(record => revisionKey(record.markdownRevision)));
  for (const key of captured) queue.pendingRevisions.set(key, (queue.pendingRevisions.get(key) || 0) + 1);
  const work = async () => {
    const submitted = [];
    for (const [key, kind] of [['protocols', 'protocol'], ['notebookEntries', 'notebook']]) {
      for (const record of snapshot[key] || []) {
        if (!record || typeof record !== 'object' || Array.isArray(record)) continue;
        // A large snapshot plus hundreds of revision hashes can run as one
        // long task. Let Chromium handle input between batches of records.
        if (globalThis.scheduler?.yield && performance.now() - sliceStart >= SAVE_SLICE_MS) {
          await globalThis.scheduler.yield();
          sliceStart = performance.now();
        }
        const revision = await createMarkdownRevision(record, kind);
        const identity = `${kind}:${record.id}`;
        const acknowledged = queue.revisions.get(identity);
        // Later saves can be captured before an earlier save is acknowledged.
        // Rebase only this client's known revisions, never a newly loaded one.
        if (acknowledged && (!record.markdownRevision || acknowledged.history.has(revisionKey(record.markdownRevision)))) {
          record.markdownRevision = acknowledged.latest;
        }
        revision.origin = record.markdownRevision?.origin || globalThis.crypto.randomUUID();
        submitted.push({ key, kind, id: record.id, identity, before: record.markdownRevision, revision, fields: JSON.stringify(fieldsForRecord(record, kind)) });
      }
    }
    // Crossing the preload bridge also copies the snapshot.
    if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
    // Compare at the head of the queue, after earlier writes have settled.
    // An unseen file added on disk is not an intentional deletion.
    const ids = protocolIds(snapshot.protocols);
    const deletedProtocolIds = [...baseline.ids].filter(id => !ids.has(id));
    const result = await api.autoSaveDataFile(snapshot, filePath, deletedProtocolIds);
    if (result?.ok) {
      for (const skipped of result.sidecarPaths?.skippedRecords || []) {
        if (skipped.kind === 'protocol' && !baseline.ids.has(skipped.id)) ids.delete(skipped.id);
      }
      baseline.ids = ids;
    }
    if (result?.ok && String(state.settings?.storagePath || filePath) === root) {
      const skipped = result.sidecarPaths?.skippedRecords || [];
      const notSaved = new Set(skipped.map(record => `${record.kind}:${record.id}`));
      const active = new Set();
      for (const item of submitted) {
        active.add(item.identity);
        // A skipped record was not written; its next save needs the old baseline.
        if (notSaved.has(item.identity)) continue;
        const history = queue.revisions.get(item.identity)?.history || new Set();
        if (item.before) history.add(revisionKey(item.before));
        history.add(revisionKey(item.revision));
        trimHistory(queue, history, item.revision);
        queue.revisions.set(item.identity, { latest: item.revision, history });
        const live = (state[item.key] || []).find(record => record.id === item.id);
        if (live && JSON.stringify(fieldsForRecord(live, item.kind)) === item.fields) {
          const saved = result.markdownRecords?.[item.key]?.find(record => record.id === item.id);
          // Only an unchanged live record takes the merged prose. The history
          // keeps what this client sent, so a save edited or queued before
          // this acknowledgment rebases to that text and keeps the merged edit.
          if (saved) {
            for (const field of Object.keys(fieldsForRecord(saved, item.kind))) {
              if (Object.hasOwn(saved, field)) live[field] = structuredClone(saved[field]);
              else delete live[field];
            }
            if (item.kind === 'protocol' && !Object.hasOwn(saved, 'description')) delete live.description;
            live.markdownRevision = { ...await createMarkdownRevision(saved, item.kind), origin: item.revision.origin };
          } else live.markdownRevision = item.revision;
        }
      }
      for (const identity of queue.revisions.keys()) if (!active.has(identity)) queue.revisions.delete(identity);
      // Warn when the problems change or a skipped record gets more unsaved
      // edits, rather than on every autosave.
      const notice = skipped.map(record => record.message).join('\n');
      const unsaved = notice ? JSON.stringify(submitted.filter(item => notSaved.has(item.identity))
        .map(item => snapshot[item.key].find(record => record.id === item.id))) : '';
      if (notice && notice + unsaved !== queue.skippedNotice) showTransientNotice(notice, { type: 'error', durationMs: 15000 });
      queue.skippedNotice = notice + unsaved;
    }
    return result;
  };
  const operation = queue.pending.catch(() => {}).then(work);
  queue.pending = operation;
  try { return await operation; }
  finally {
    for (const key of captured) {
      const count = queue.pendingRevisions.get(key) - 1;
      if (count) queue.pendingRevisions.set(key, count);
      else queue.pendingRevisions.delete(key);
    }
    for (const { history, latest } of queue.revisions.values()) trimHistory(queue, history, latest);
  }
}
