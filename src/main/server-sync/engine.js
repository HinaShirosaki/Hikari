'use strict';

const path = require('node:path');
const { manifest, readFile, writeFile, currentHash, conflictError, hash } = require('../../server-terminal/files');

function utf8Prefix(value, budget) {
  let result = '';
  for (const char of value) { if (Buffer.byteLength(result + char) > budget) break; result += char; }
  return result;
}

function conflictPath(relative, localHash, remoteHash) {
  const directory = path.posix.dirname(relative), name = path.posix.basename(relative);
  const originalExtension = path.posix.extname(name), extension = utf8Prefix(originalExtension, 64).replace(/[. ]+$/, '');
  const stem = name.slice(0, name.length - originalExtension.length);
  let suffix = `.conflict-${localHash.slice(0, 12)}-${remoteHash.slice(0, 12)}`;
  const budget = Math.min(255, 1800 - (directory === '.' ? 0 : directory.length + 1));
  if (Buffer.byteLength(stem + suffix + extension) > budget) suffix += `-${hash(relative).slice(0, 8)}`;
  if (budget <= Buffer.byteLength(suffix + extension)) return `conflict-${hash(relative).slice(0, 16)}-${localHash.slice(0, 12)}-${remoteHash.slice(0, 12)}${extension}`;
  const copy = utf8Prefix(stem, budget - Buffer.byteLength(suffix + extension)) + suffix + extension;
  return directory === '.' ? copy : `${directory}/${copy}`;
}

// Deletions are deliberately not propagated: a missing copy is restored. This
// also makes first sync and recovery from a lost checkpoint non-destructive.
async function syncFolder({ root, remote, baseline = {}, checkpoint = async () => {}, signal, progress = () => {} }) {
  await remote.status();
  const local = await manifest(root);
  const server = await remote.manifest();
  const localFiles = new Map(local.files.map(file => [file.path, file]));
  const remoteFiles = new Map(server.files.map(file => [file.path, file]));
  const paths = [...new Set([...localFiles.keys(), ...remoteFiles.keys()])].sort();
  const portableNames = new Map();
  const portablePrefixes = new Map();
  for (const relative of paths) {
    const parts = relative.split('/');
    for (let length = 1; length <= parts.length; length++) {
      const prefix = parts.slice(0, length).join('/');
      const portable = prefix.normalize('NFC').toLowerCase();
      if (portablePrefixes.has(portable) && portablePrefixes.get(portable) !== prefix) {
        throw new Error('File names differ only by case or Unicode normalization. Rename them before syncing.');
      }
      portablePrefixes.set(portable, prefix);
    }
    const portable = relative.normalize('NFC').toLowerCase();
    portableNames.set(portable, relative);
  }
  for (const relative of paths) {
    const parts = relative.split('/');
    while (parts.length > 1) {
      parts.pop();
      if (portableNames.has(parts.join('/').normalize('NFC').toLowerCase())) {
        throw new Error('A file and folder use the same path. Rename one before syncing.');
      }
    }
  }
  const next = Object.create(null);
  const current = Object.assign(Object.create(null), baseline);
  let dirty = false;
  async function remember(updates) {
    const changed = Object.create(null);
    for (const [name, digest] of Object.entries(updates)) {
      if (!Object.hasOwn(current, name) || current[name] !== digest) { current[name] = digest; changed[name] = digest; }
    }
    if (Object.keys(changed).length) { dirty = true; await checkpoint(current, { updates: changed, final: false }); }
  }
  const result = { uploaded: 0, downloaded: 0, conflicts: 0, skipped: local.skipped.length + server.skipped, files: paths.length };

  async function upload(relative, expectedLocalHash, expectedRemoteHash) {
    signal?.throwIfAborted();
    const file = await readFile(root, relative);
    if (file.hash !== expectedLocalHash) throw conflictError();
    await remote.upload(relative, file.bytes, expectedRemoteHash);
    result.uploaded++;
  }
  async function download(file, expectedLocalHash) {
    signal?.throwIfAborted();
    const bytes = await remote.download(file);
    await writeFile(root, file.path, bytes, expectedLocalHash);
    result.downloaded++;
  }
  for (const relative of paths) {
    signal?.throwIfAborted();
    const here = localFiles.get(relative);
    const there = remoteFiles.get(relative);
    const previous = Object.hasOwn(baseline, relative) ? baseline[relative] : null;
    if (!there) {
      await upload(relative, here.hash, null);
      next[relative] = here.hash;
    } else if (!here) {
      await download(there, null);
      next[relative] = there.hash;
    } else if (here.hash === there.hash) next[relative] = here.hash;
    else if (previous && here.hash === previous) {
      await download(there, here.hash);
      next[relative] = there.hash;
    } else if (previous && there.hash === previous) {
      await upload(relative, here.hash, there.hash);
      next[relative] = here.hash;
    } else {
      const copy = conflictPath(relative, here.hash, there.hash);
      const file = await readFile(root, relative);
      if (file.hash !== here.hash) throw conflictError();
      const existing = await currentHash(root, copy);
      if (existing && existing !== here.hash) throw new Error('A conflict copy was edited. Rename it before retrying sync.');
      if (!existing) await writeFile(root, copy, file.bytes, null);
      const savedRemote = remoteFiles.get(copy);
      if (savedRemote && savedRemote.hash !== here.hash) throw new Error('A server conflict copy was edited. Rename it before retrying sync.');
      if (!savedRemote) await upload(copy, here.hash, null);
      localFiles.set(copy, { path: copy, hash: here.hash, size: file.size });
      remoteFiles.set(copy, { path: copy, hash: here.hash, size: file.size });
      // Preserve the local version on both sides before replacing the original.
      await download(there, here.hash);
      next[copy] = here.hash;
      await remember({ [copy]: here.hash });
      next[relative] = there.hash;
      result.conflicts++;
    }
    await remember({ [relative]: next[relative] });
    progress({ ...result, currentPath: relative });
  }
  const removed = Object.keys(current).some(name => !Object.hasOwn(next, name));
  if (dirty || removed) await checkpoint(next, { final: true });
  return { ...result, baseline: next };
}

module.exports = { syncFolder, conflictPath };
