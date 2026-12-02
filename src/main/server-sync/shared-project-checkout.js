'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { hash, atomicJson, rootDirectory, manifest, readFile, writeFile, currentHash, relativePath } = require('../../server-terminal/files');
const { prepareProject, addProjectSequences } = require('./project-sync');
const { importProjectSequences } = require('../../renderer/modules/sequence-viewer/main-process/sequence-library/shared-project-import');

function createSharedProjectCheckout({ directory, bridge }) {
  const identity = settings => hash(`${settings.url}\0${settings.clientId}\0${settings.localFolder}`);
  const checkpointFile = (settings, key) => path.join(directory, 'collaborations', identity(settings), key, 'checkpoint.json');
  const checkoutRoot = (settings, key) => path.join(settings.localFolder, '.hikari-sync', 'projects', identity(settings).slice(0, 16), key);
  const bindingFile = root => path.join(root, '.hikari-sync', 'shared-project.json');
  async function json(file) { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } }
  async function ensure(root, child) {
    let current = await rootDirectory(root);
    for (const name of child.split(path.sep)) {
      current = path.join(current, name); await fs.mkdir(current, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; }); await rootDirectory(current);
    }
    return current;
  }
  async function active(settings, captured) {
    if (!captured?.ready) return null;
    const binding = await json(bindingFile(captured.storagePath));
    if (!binding || binding.serverUrl !== settings.url || binding.clientId !== settings.clientId) return null;
    if (!/^[a-f0-9]{64}$/.test(binding.key || '') || captured.storagePath !== checkoutRoot(settings, binding.key)) throw new Error('Invalid shared project workspace binding.');
    return binding;
  }
  async function prepare(captured, base) {
    const snapshot = structuredClone(captured.projects.find(item => item.project.id === base.project.id));
    if (!snapshot) throw new Error('The shared project is missing from this workspace. Reopen its shared workspace.');
    const root = await rootDirectory(captured.storagePath);
    await addProjectSequences(root, [snapshot]);
    const model = await import('../../shared/shared-project-merge.mjs');
    return model.sharedPublication(prepareProject(snapshot, [root.replace(/\\/g, '/')], base.workspaceId, await manifest(root)));
  }
  async function archiveAsset(root, side, file, bytes) {
    const backup = await ensure(root, path.join('.hikari-sync', 'conflict-assets'));
    await fs.writeFile(path.join(backup, `${side}-${hash(file.path)}-${file.hash}`), bytes, { flag: 'wx', mode: 0o600 })
      .catch(error => { if (error.code !== 'EEXIST') throw error; });
  }
  async function stageFiles({ root, local, latest, project, remote, key, signal }) {
    const directory = await ensure(root, path.join('.hikari-sync', 'incoming', randomUUID())), files = new Map();
    try {
      for (const file of project.files) {
        signal?.throwIfAborted();
        if (local.files.some(item => item.path === file.path && item.hash === file.hash)) continue;
        const source = latest.files.find(item => item.path === file.path && item.hash === file.hash);
        if (!source) throw new Error('Shared project asset changed. Retry sync.');
        const name = path.join(directory, hash(file.path));
        await fs.writeFile(name, await remote.projectFile(key, source, latest.revision), { flag: 'wx', mode: 0o600 }); files.set(file.path, name);
      }
      return { files, remove: () => fs.rm(directory, { recursive: true, force: true }) };
    } catch (error) { await fs.rm(directory, { recursive: true, force: true }); throw error; }
  }
  async function copyFiles({ root, local, baseline, project, staged, signal }) {
    const here = new Map(local.files.map(file => [file.path, file]));
    for (const file of project.files) {
      signal?.throwIfAborted();
      if (here.get(file.path)?.hash === file.hash) continue;
      const bytes = await fs.readFile(staged.get(file.path));
      if (hash(bytes) !== file.hash || bytes.length !== file.size) throw new Error('Staged project asset failed its integrity check.');
      const existing = here.get(file.path);
      if (existing && baseline.files.find(item => item.path === file.path)?.hash !== existing.hash) {
        const content = await readFile(root, file.path);
        if (content.hash !== existing.hash) throw new Error('A project asset changed during conflict resolution.');
        await archiveAsset(root, 'local', existing, content.bytes);
      }
      await writeFile(root, file.path, bytes, here.get(file.path)?.hash || null);
    }
    for (const file of local.files) if (!project.files.some(item => item.path === file.path)) {
      signal?.throwIfAborted();
      if (await currentHash(root, file.path) !== file.hash) throw new Error('A project asset changed during sync. Retry.');
      const backup = await ensure(root, path.join('.hikari-sync', 'removed-assets'));
      await fs.rename(path.join(root, relativePath(file.path)), path.join(backup, `${hash(file.path)}-${file.hash}`));
    }
  }
  async function open({ remote, settings, key, signal, context }) {
    if (!bridge || !/^[a-f0-9]{64}$/.test(key || '')) throw new Error('Shared project workspaces require updated Hikari.');
    const project = await remote.project(key);
    if (!project.canEdit || !project.collaborative) throw new Error('Ask the owner to share this project with your account first.');
    const captured = await bridge.request('capture', {}, signal);
    if (!captured?.ready) throw new Error('Open a saved Hikari workspace first.');
    const root = await ensure(settings.localFolder, path.relative(settings.localFolder, checkoutRoot(settings, key)));
    let saved = await json(checkpointFile(settings, key)), initialize = !saved;
    if (saved && (saved.version !== 1 || saved.key !== key || saved.base?.project?.id !== project.project.id
      || saved.base?.workspaceId !== project.workspaceId)) throw new Error('Invalid shared project checkpoint. Your local work was kept.');
    if (!saved && (await json(bindingFile(root)) || captured.storagePath === root)) throw new Error('The shared workspace has no checkpoint. Your local work was kept; restore its checkpoint before reconnecting.');
    if (saved?.initialized === false && captured.storagePath !== root) {
      const stored = await require('../storage').importStorageRoot({ storagePath: root });
      initialize = !stored.statePatch?.projects?.some(item => item.id === project.project.id);
    }
    let publication;
    if (initialize) {
      const model = await import('../../shared/shared-project-merge.mjs'), publication = model.sharedPublication(project);
      for (const file of publication.files) {
        signal?.throwIfAborted();
        const current = await currentHash(root, file.path);
        const previous = saved?.base?.files.find(item => item.path === file.path)?.hash;
        if (current && current !== file.hash && current !== previous) throw new Error('The shared workspace has local changes. Keep them before reopening this project.');
        if (current !== file.hash) await writeFile(root, file.path, await remote.projectFile(key, file, project.revision), current);
      }
      for (const previous of saved?.base.files || []) if (!publication.files.some(file => file.path === previous.path)) {
        const current = await currentHash(root, previous.path);
        if (!current) continue;
        if (current !== previous.hash) throw new Error('The unfinished shared workspace has local asset changes. Keep them before reopening.');
        const backup = await ensure(root, path.join('.hikari-sync', 'removed-assets'));
        await fs.rename(path.join(root, relativePath(previous.path)), path.join(backup, `${hash(previous.path)}-${previous.hash}`));
      }
      await importProjectSequences(root, publication);
      saved = { version: 1, key, base: publication, revision: project.revision, initialized: false };
      await atomicJson(checkpointFile(settings, key), saved);
    }
    // Record the binding before switching Hikari, so a crash cannot turn an
    // unfinished shared checkout into an independent private publication.
    await atomicJson(bindingFile(root), { version: 1, key, serverUrl: settings.url, clientId: settings.clientId, ...(context ? { context: { homePath: context.homePath } } : {}) });
    if (initialize) publication = saved.base;
    if (initialize || captured.storagePath !== root) {
      const opened = await bridge.request('open', { sourceStoragePath: captured.storagePath, storagePath: root, ...(publication ? { publication } : {}), ...(context ? { context: { ...context, storagePath: root } } : {}) }, signal);
      if (!opened?.applied) throw new Error('Hikari could not open the shared workspace.');
    }
    if (context) await bridge.request('setContext', { context: { ...context, storagePath: root } }, signal);
    if (saved.initialized === false) await atomicJson(checkpointFile(settings, key), { ...saved, initialized: true });
    return { opened: true, key, storagePath: root };
  }
  async function sync({ remote, settings, signal, resolution, projectKey, captured: snapshot }) {
    const captured = snapshot || await bridge.request('capture', {}, signal), binding = await active(settings, captured);
    if (!binding) return null;
    if (projectKey && projectKey !== binding.key) throw new Error('Open that shared workspace before resolving its conflict.');
    const key = binding.key, file = checkpointFile(settings, key), saved = await json(file);
    if (!saved?.base || saved.key !== key) throw new Error('Shared project checkpoint is unavailable.');
    const model = await import('../../shared/shared-project-merge.mjs'), local = await prepare(captured, saved.base);
    for (let attempt = 0; attempt < 3; attempt++) {
      const server = await remote.project(key);
      if (!server.canEdit) throw new Error('Project editing access was revoked. Your local files were kept.');
      const remoteRecord = model.sharedPublication(server), merged = model.mergeSharedProject(saved.base, local, remoteRecord, resolution || 'remote');
      if (merged.conflicts.length) {
        await atomicJson(path.join(path.dirname(file), 'conflict.json'), { version: 1, key, local, remote: remoteRecord, revision: server.revision, conflicts: merged.conflicts });
        if (!resolution) return { state: 'conflict', key, conflicts: merged.conflicts.length, conflictPaths: merged.conflicts.slice(0, 100), reason: 'Review the shared project conflict in Server projects. Both versions were kept.' };
        for (const asset of server.files) if (merged.conflicts.some(location => location.startsWith(`project.files[${asset.path}]`))) {
          await archiveAsset(captured.storagePath, 'server', asset, await remote.projectFile(key, asset, server.revision));
        }
      }
      const next = merged.value;
      if (model.same(next, local) && model.same(next, remoteRecord) && saved.revision === server.revision) {
        if (saved.initialized === false) await atomicJson(file, { ...saved, initialized: true });
        return { state: 'synced', key, revision: server.revision, conflicts: 0, storagePath: captured.storagePath };
      }
      try {
        if (!model.same(next, remoteRecord)) {
          const prepared = await remote.editProject(key, next, server.revision, true);
          for (const digest of prepared.missing) {
            signal?.throwIfAborted();
            const asset = next.files.find(asset => asset.hash === digest), source = local.files.find(file => file.hash === digest);
            if (!asset || !source) throw new Error('Missing shared project asset. Retry sync.');
            const content = await readFile(captured.storagePath, source.path);
            if (content.hash !== digest) throw new Error('Shared project asset changed during upload.');
            await remote.uploadSharedProjectFile(key, digest, content.bytes);
          }
          await remote.editProject(key, next, server.revision);
        }
        const latest = await remote.project(key);
        if (!model.same(model.sharedPublication(latest), next)) continue;
        const staged = await stageFiles({ root: captured.storagePath, local, latest, project: next, remote, key, signal });
        let lease;
        try {
          lease = await bridge.request('beginApply', { storagePath: captured.storagePath, projectId: next.project.id,
            expected: captured.projects.find(item => item.project.id === next.project.id) }, signal);
          if (!lease?.lease) throw new Error('Finish editing the shared project before applying updates.');
          await copyFiles({ root: captured.storagePath, local, baseline: saved.base, project: next, staged: staged.files, signal });
          if (!model.same(local.collections.sequences, next.collections.sequences)
            || !model.same(local.files.filter(file => file.path.startsWith('DNA/')), next.files.filter(file => file.path.startsWith('DNA/')))) await importProjectSequences(captured.storagePath, next);
          const result = await bridge.request('apply', { storagePath: captured.storagePath, lease: lease.lease, publication: next }, signal);
          if (!result?.applied) throw new Error('Shared project updates could not be saved.');
          await atomicJson(file, { version: 1, key, base: next, revision: latest.revision, initialized: true });
        } finally { if (lease?.lease) await bridge.request('endApply', { lease: lease.lease }).catch(() => {}); await staged.remove(); }
        return { state: 'synced', key, revision: latest.revision, conflicts: 0, storagePath: captured.storagePath };
      } catch (error) { if (error.statusCode !== 409 || attempt === 2) throw error; }
    }
    throw new Error('Shared project is changing quickly. Retry the next sync.');
  }
  return { open, sync };
}
module.exports = { createSharedProjectCheckout };
