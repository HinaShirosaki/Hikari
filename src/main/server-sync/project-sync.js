'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { manifest, readFile, hash, relativePath } = require('../../server-terminal/files');
const { validatePublication } = require('../../server-terminal/projects');

function prepareProject(record, roots, workspaceId, scan) {
  const fileReferences = new Set(), folderReferences = new Set(), directories = new Set();
  for (const file of [...scan.files.map(file => file.path), ...scan.skipped]) {
    const parts = file.split('/');
    while (parts.length > 1) { parts.pop(); directories.add(parts.join('/')); }
  }
  function relative(value) {
    const normalized = value.replace(/\\/g, '/');
    for (const root of roots) if (normalized === root || normalized.startsWith(`${root}/`)) return normalized.slice(root.length).replace(/^\//, '');
    if (normalized.startsWith('workspace:')) return normalized.slice(10);
    return normalized;
  }
  function visit(value, key = '') {
    if (typeof value === 'string') {
      const candidate = relative(value);
      if (candidate !== value || /(?:path|folder|directory)/i.test(key)) {
        try {
          const safe = relativePath(candidate);
          if (/(?:folder|directory)/i.test(key) || directories.has(safe)) folderReferences.add(safe);
          else fileReferences.add(safe);
          return `workspace:${safe}`;
        } catch { if (/^(?:\/|[a-z]:[\\/])/i.test(value)) return `external:${path.basename(value)}`; }
      }
      return value;
    }
    if (Array.isArray(value)) return value.map(child => visit(child, key));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([name])=>name!=='sharedServerKey').map(([name, child]) => [name, visit(child, name)]));
    return value;
  }
  const project = visit(record.project), collections = visit(record.collections);
  for (const folder of record.folders || []) {
    try { folderReferences.add(relativePath(relative(String(folder)))); } catch {}
  }
  // Folder boundaries never include dotted siblings. Only a directly referenced
  // file may bring its exact metadata sidecar (e.g. paper.pdf.json).
  const belongs = file => fileReferences.has(file) || (file.endsWith('.json') && fileReferences.has(file.slice(0, -5)))
    || [...folderReferences].some(folder => file === folder || file.startsWith(`${folder}/`));
  return validatePublication({ protocol: 1, workspaceId, project, collections,
    files: scan.files.filter(file => belongs(file.path)), unavailable: scan.skipped.filter(belongs) });
}

async function addProjectSequences(root, projects) {
  const sequenceDb = path.join(root, 'DNA', 'sequence-library.sqlite');
  if (await fs.stat(sequenceDb).then(stat => stat.isFile(), error => { if (error.code === 'ENOENT') return false; throw error; })) {
    const { listSequenceEntries } = require('../../renderer/modules/sequence-viewer/main-process/sequence-library');
    const library = await listSequenceEntries({ storagePath: root, projects: projects.map(item => item.project) });
    for (const project of projects) {
      const selected = new Map(library.entries.filter(entry => entry.folderId === `project:${project.project.id}`).map(entry => [entry.id, entry]));
      const byId = new Map(library.entries.map(entry => [entry.id, entry]));
      for (const entry of selected.values()) {
        if (entry.parentEntryId && byId.has(entry.parentEntryId) && !selected.has(entry.parentEntryId)) {
          selected.set(entry.parentEntryId, byId.get(entry.parentEntryId));
        }
      }
      project.collections.sequences = [...selected.values()]
        .map(entry => ({ ...entry, sourcePath: path.join(root, 'DNA', entry.gbkRelPath) }));
      for (const entry of project.collections.sequences) project.folders.push(`DNA/${path.posix.dirname(entry.gbkRelPath)}`);
    }
  }
}

async function publishProjects({ remote, bridge, signal, captured: snapshot }) {
  const captured = snapshot || await bridge.request('capture', {}, signal);
  if (!captured?.ready) return { state: 'waiting', reason: 'Open a saved Hikari workspace to publish projects.' };
  if (captured.readOnly) return { state: 'waiting', reason: 'Viewing a server project. Private project publishing is paused for this view.' };
  if (!Array.isArray(captured.projects) || captured.projects.length > 20000) throw new Error('Invalid project capture.');
  if (!captured.projects.length) return { state: 'published', count: 0, files: 0 };
  const status = await remote.status();
  if (status.capabilities?.projectViewing !== 1) throw new Error('Upgrade Server Terminal to enable project viewing.');
  const root = await fs.realpath(captured.storagePath);
  await addProjectSequences(root, captured.projects);
  const roots = [...new Set([root, captured.storagePath].map(value => value.replace(/\\/g, '/').replace(/\/+$/, '')))];
  const scan = await manifest(root);
  const workspaceId = hash(root);
  const collaborative = status.capabilities?.projectCollaboration === 1 ? new Set((await remote.projects()).projects
    .filter(project => project.collaborative).map(project => project.key)) : new Set();
  let count = 0, files = 0, shared = 0;
  for (const capturedProject of captured.projects) {
    signal?.throwIfAborted();
    if (collaborative.has(hash(`${status.clientId}\0${workspaceId}\0${capturedProject.project.id}`))) { shared++; continue; }
    const project = prepareProject(capturedProject, roots, workspaceId, scan);
    const prepared = await remote.prepareProject(project);
    for (const digest of prepared.missing) {
      signal?.throwIfAborted();
      const file = project.files.find(file => file.hash === digest);
      if (!file) throw new Error('Server requested a file outside the published project.');
      const content = await readFile(root, file.path);
      if (content.hash !== file.hash || content.size !== file.size) throw new Error('Project file changed while publishing. Retry the next sync.');
      await remote.uploadProjectFile(digest, content.bytes); files++;
    }
    await remote.publishProject(project); count++;
  }
  return { state: 'published', count, files, shared };
}
module.exports = { publishProjects, prepareProject, addProjectSequences };
