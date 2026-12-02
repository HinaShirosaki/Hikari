'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { MAX_FILE_BYTES, MAX_FILES, relativePath, rootDirectory, readFile, writeFile, currentHash, atomicJson, hash } = require('./files');
const { canEdit, canRead, publicProject, sharing, sharingMembers } = require('./project-access');
const { createClientStore } = require('./clients');

const READ_ALL_PROJECTS = 'projects:read-all';
const PROJECT_COLLECTIONS = ['notebookEntries', 'protocols', 'papers', 'samples', 'assays', 'gelAnalyses', 'workflows', 'workflowTemplates', 'chemicals', 'primerLibrary', 'paperExperimentLinks', 'sequences'];
const forbidden = () => Object.assign(new Error('Project viewing permission is required.'), { statusCode: 403 });
function validatePublication(payload) {
  if (payload?.protocol !== 1 || !/^[a-f0-9]{64}$/.test(payload.workspaceId || '')
    || typeof payload.project?.id !== 'string' || !payload.project.id.trim() || payload.project.id.length > 220
    || typeof payload.project.name !== 'string' || !payload.project.name.trim() || payload.project.name.length > 320
    || !payload.collections || typeof payload.collections !== 'object' || Array.isArray(payload.collections)
    || Object.keys(payload.collections).some(key => !PROJECT_COLLECTIONS.includes(key))
    || Object.values(payload.collections).some(records => !Array.isArray(records) || records.length > MAX_FILES)
    || !Array.isArray(payload.files) || payload.files.length > MAX_FILES
    || !Array.isArray(payload.unavailable) || payload.unavailable.length > MAX_FILES) throw new Error('Invalid project publication.');
  const seen = new Set();
  const files = payload.files.map(file => {
    const relative = relativePath(file?.path);
    if (seen.has(relative) || !/^[a-f0-9]{64}$/.test(file.hash) || !Number.isInteger(file.size) || file.size < 0 || file.size > MAX_FILE_BYTES) throw new Error('Invalid project file.');
    seen.add(relative); return { path: relative, hash: file.hash, size: file.size };
  });
  if (payload.unavailable.some(value => typeof value !== 'string' || value.length > 2000)) throw new Error('Invalid unavailable project file.');
  const result = { protocol: 1, workspaceId: payload.workspaceId, project: payload.project,
    collections: payload.collections, files, unavailable: payload.unavailable };
  if (Buffer.byteLength(JSON.stringify(result)) > 8 * 1024 * 1024) throw new Error('Project exceeds the 8 MiB record limit.');
  return result;
}

function createProjectStore(root) {
  const clients = createClientStore(root);
  const memberProfile = member => ({ id: member.id, name: member.name,
    avatar: /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(member.avatar || '') && member.avatar.length < 22000 ? member.avatar : '' });
  function withOwner(client, item, registry) {
    const owner = registry.clients.find(member => member.id === item.ownerId);
    return { ...publicProject(client, item), owner: owner ? memberProfile(owner) : { id: item.ownerId, name: item.ownerName || item.ownerId, avatar: '' } };
  }
  const base = path.join(root, 'projects');
  const indexFile = path.join(base, 'index.json');
  async function folder(...parts) {
    await rootDirectory(root);
    let current = base;
    for (const part of ['', ...parts]) {
      if (part) current = path.join(current, part);
      await fs.mkdir(current, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
      await rootDirectory(current);
    }
    return current;
  }
  async function index() {
    await rootDirectory(root);
    try {
      await rootDirectory(base);
      const bytes = await readFile(base, 'index.json');
      const value = JSON.parse(bytes.bytes.toString('utf8'));
      if (value.version !== 1 || !Array.isArray(value.projects) || value.projects.length > MAX_FILES
        || value.projects.some(item => !/^[a-f0-9]{64}$/.test(item.key || '') || !/^[a-f0-9]{64}$/.test(item.revision || '')
          || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.ownerId || '')
          || (item.collaborators !== undefined && (!Array.isArray(item.collaborators) || item.collaborators.length > 1000
            || item.collaborators.some(id => !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id || '')))))) throw new Error('Invalid project registry.');
      return value;
    } catch (error) { if (error.code === 'ENOENT') return { version: 1, projects: [] }; throw error; }
  }
  async function saveIndex(registry) {
    if (Buffer.byteLength(JSON.stringify(registry)) > MAX_FILE_BYTES) throw new Error('Project sharing registry exceeds its storage limit.');
    await atomicJson(indexFile, registry);
  }
  async function entry(client, key) {
    if (!/^[a-f0-9]{64}$/.test(key || '')) throw new Error('Invalid project key.');
    const value = (await index()).projects.find(item => item.key === key);
    if (!value) throw Object.assign(new Error('Project was not found.'), { statusCode: 404 });
    if (!canRead(client, value)) throw forbidden();
    return value;
  }
  async function load(client, key) {
    const item = await entry(client, key);
    const parent = path.join(base, item.ownerId, 'records');
    const saved = JSON.parse((await readFile(parent, `${item.key}-${item.revision}.json`)).bytes.toString('utf8'));
    validatePublication(saved);
    const registry = await clients.load();
    return { ...saved, ...withOwner(client, item, registry), participants: registry.clients.filter(member => member.enabled && (member.id === item.ownerId || item.collaborators?.includes(member.id))).map(memberProfile) };
  }
  return {
    async list(client) {
      const all = client.permissions?.some(permission => [READ_ALL_PROJECTS, 'projects:share'].includes(permission)) === true;
      const registry = await clients.load();
      return { protocol: 1, canViewAll: all, projects: (await index()).projects.filter(item => canRead(client, item)).map(item => withOwner(client, item, registry)) };
    },
    read: load,
    async participants(client, key, registry) {
      const item = await entry(client, key);
      return registry.clients.filter(member => member.enabled && (member.id === item.ownerId || item.collaborators?.includes(member.id)))
        .map(member => ({ id: member.id, name: member.name }));
    },
    async sharing(client, key, registry) { return sharing(client, await entry(client, key), registry); },
    async share(client, key, input, clients) {
      const registry = await index(), item = await entry(client, key);
      const members = sharingMembers(client, item, input, clients);
      const next = { ...item, collaborative: true, collaborators: members };
      registry.projects = registry.projects.map(project => project.key === key ? next : project);
      await folder(); await saveIndex(registry);
      return sharing(client, next, clients);
    },
    async publish(client, payload, targetKey = '') {
      const record = validatePublication(payload);
      const target = targetKey ? await entry(client, targetKey) : null;
      if (target && !canEdit(client, target)) throw forbidden();
      const ownerId = target?.ownerId || client.id;
      if (target && (record.workspaceId !== target.workspaceId || record.project.id !== target.projectId)) throw new Error('Shared project identity cannot change.');
      const blobs = await folder(ownerId, 'blobs');
      const allowed = target && client.id !== ownerId ? new Set((await load(client, targetKey)).files.map(file => file.hash)) : null;
      const scoped = allowed ? await folder(ownerId, 'shared-blobs', targetKey) : null;
      const missing = [], promote = new Set();
      for (const file of record.files) {
        const source = allowed && !allowed.has(file.hash) ? scoped : blobs;
        const stored = await readFile(source, file.hash).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
        if (!stored || stored.hash !== file.hash || stored.size !== file.size) missing.push(file.hash);
        else if (source === scoped) promote.add(file.hash);
      }
      if (payload.prepare === true) return { protocol: 1, missing: [...new Set(missing)] };
      if (missing.length) throw Object.assign(new Error('Upload all project files before publishing.'), { statusCode: 409 });
      const key = hash(`${ownerId}\0${record.workspaceId}\0${record.project.id}`);
      const registry = await index();
      const previous = registry.projects.find(item => item.key === key);
      if ((target || previous?.collaborative) && payload.baseRevision !== previous?.revision) throw Object.assign(new Error('Shared project changed. Sync before publishing.'), { statusCode: 409 });
      for (const digest of promote) {
        const source = await readFile(scoped, digest);
        if (source.hash !== digest) throw new Error('Shared project asset changed before commit.');
        const existing = await currentHash(blobs, digest);
        if (existing !== digest) await writeFile(blobs, digest, source.bytes, existing);
      }
      const revision = hash(JSON.stringify(record));
      const publishedAt = previous?.revision === revision ? previous.publishedAt : new Date().toISOString();
      const item = { ...(previous?.collaborative ? { collaborative: true, collaborators: previous.collaborators || [] } : {}),
        key, ownerId, ownerName: target?.ownerName || client.name || client.id, workspaceId: record.workspaceId,
        projectId: record.project.id, name: record.project.name, publishedAt, revision,
        recordCount: Object.values(record.collections).reduce((count, records) => count + records.length, 0), fileCount: record.files.length,
        unavailableCount: record.unavailable.length };
      const current = `${key}-${revision}.json`;
      const records = await folder(ownerId, 'records');
      // A timer republishes unchanged projects; those runs write nothing.
      const unchanged = previous && JSON.stringify(previous) === JSON.stringify(item)
        && await fs.stat(path.join(records, current)).then(() => true, () => false);
      if (!unchanged) {
        await atomicJson(path.join(records, current), record);
        registry.projects = [...registry.projects.filter(value => value.key !== key), item];
        if (registry.projects.length > MAX_FILES) throw new Error('Server exceeds 20,000 published projects.');
        await saveIndex(registry);
      }
      // Only the indexed revision is readable, so superseded copies (including
      // those older servers left behind) are dead weight. Reads share this queue.
      // ponytail: blobs no longer referenced by any revision are kept; sweep them if storage matters.
      for (const name of await fs.readdir(records)) {
        if (name.startsWith(`${key}-`) && name !== current) await fs.rm(path.join(records, name), { force: true });
      }
      return { protocol: 1, project: publicProject(client, item) };
    },
    async upload(client, digest, bytes, targetKey = '') {
      if (!/^[a-f0-9]{64}$/.test(digest || '') || hash(bytes) !== digest) throw new Error('Project file failed its integrity check.');
      const target = targetKey ? await entry(client, targetKey) : null;
      if (target && !canEdit(client, target)) throw forbidden();
      const blobs = target && client.id !== target.ownerId ? await folder(target.ownerId, 'shared-blobs', targetKey) : await folder(target?.ownerId || client.id, 'blobs');
      const existing = await currentHash(blobs, digest);
      if (existing !== digest) await writeFile(blobs, digest, bytes, existing);
      return { hash: digest, size: bytes.length };
    },
    async file(client, key, relative, revision) {
      const project = await load(client, key);
      if (revision && project.revision !== revision) throw Object.assign(new Error('Project changed. Reopen it before viewing files.'), { statusCode: 409 });
      const file = project.files.find(file => file.path === relativePath(relative));
      if (!file) throw Object.assign(new Error('File is not part of this project.'), { statusCode: 404 });
      const result = await readFile(path.join(base, project.ownerId, 'blobs'), file.hash);
      if (result.hash !== file.hash || result.size !== file.size) throw new Error('Stored project file failed its integrity check.');
      return result;
    }
  };
}
module.exports = { READ_ALL_PROJECTS, PROJECT_COLLECTIONS, validatePublication, createProjectStore };
