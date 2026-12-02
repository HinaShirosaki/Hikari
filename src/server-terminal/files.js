'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_FILES = 20000;
const SKIP_NAMES = new Set(['.git', 'node_modules', '.hikari-sync', '.DS_Store', '.ssh', '.aws', '.codex']);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const excluded = name => SKIP_NAMES.has(name) || /^\.env(?:\.|$)/.test(name)
  || /(?:\.(?:sqlite3?|db)(?:-(?:wal|shm))?|\.hikari-tmp-[\w-]+)$/i.test(name);

function relativePath(value) {
  if (typeof value !== 'string' || !value || value.length > 1800) throw new Error('Invalid file path.');
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[\\\x00-\x1f<>:"|?*]/.test(part)
    || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) || excluded(part))) {
    throw new Error('Unsafe or excluded file path.');
  }
  return parts.join('/');
}

async function rootDirectory(root) {
  const absolute = path.resolve(root);
  const stat = await fs.lstat(absolute);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Sync root must be a real directory.');
  if (await fs.realpath(absolute) !== absolute) throw new Error('Sync root cannot contain symbolic links.');
  return absolute;
}

async function targetPath(root, relative, createParents = false) {
  const parts = relativePath(relative).split('/');
  let current = await rootDirectory(root);
  for (const part of parts.slice(0, -1)) {
    current = path.join(current, part);
    if (createParents) await fs.mkdir(current).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const stat = await fs.lstat(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Symbolic links and non-directory parents are not supported.');
  }
  const target = path.join(current, parts.at(-1));
  const stat = await fs.lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
  if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw new Error('Only regular files can be synced.');
  return target;
}

async function readFile(root, relative) {
  const target = await targetPath(root, relative);
  const file = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size > MAX_FILE_BYTES) throw new Error('File exceeds the 64 MiB sync limit.');
    const bytes = await file.readFile();
    const after = await file.stat();
    if (bytes.length > MAX_FILE_BYTES || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
      throw new Error('File changed while reading; retry the next sync.');
    }
    return { bytes, hash: hash(bytes), size: bytes.length };
  } finally { await file.close(); }
}

async function currentHash(root, relative) {
  try { return (await readFile(root, relative)).hash; }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function conflictError() {
  return Object.assign(new Error('File changed during sync; retry the next sync.'), { statusCode: 409 });
}

async function writeFile(root, relative, bytes, expectedHash) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_FILE_BYTES) throw new Error('File exceeds the 64 MiB sync limit.');
  const target = await targetPath(root, relative, true);
  if (await currentHash(root, relative) !== expectedHash) throw conflictError();
  const temp = path.join(path.dirname(target), `.hikari-tmp-${randomUUID()}`);
  try {
    await fs.writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
    await targetPath(root, relative);
    if (await currentHash(root, relative) !== expectedHash) throw conflictError();
    await fs.rename(temp, target);
  } finally { await fs.rm(temp, { force: true }); }
  return { hash: hash(bytes), size: bytes.length };
}

async function manifest(root) {
  await rootDirectory(root);
  const files = [];
  const skipped = [];
  async function walk(prefix, depth) {
    if (depth > 50) throw new Error('Folder nesting exceeds 50 levels.');
    const directory = prefix ? path.join(root, prefix) : root;
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (excluded(entry.name)) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      try { relativePath(relative); } catch { skipped.push(relative); continue; }
      if (entry.isSymbolicLink()) { skipped.push(relative); continue; }
      if (entry.isDirectory()) {
        // Recheck directory entries rather than following a replaced symlink.
        await rootDirectory(path.join(root, relative));
        await walk(relative, depth + 1);
      } else if (entry.isFile()) {
        const stat = await fs.lstat(path.join(root, relative));
        if (stat.size > MAX_FILE_BYTES) { skipped.push(relative); continue; }
        const file = await readFile(root, relative);
        files.push({ path: relative, hash: file.hash, size: file.size });
        if (files.length > MAX_FILES) throw new Error('Folder exceeds the 20,000-file sync limit.');
      } else skipped.push(relative);
      if (skipped.length > MAX_FILES) throw new Error('Too many unsupported files.');
    }
  }
  await walk('', 0);
  return { files: files.sort((a, b) => a.path.localeCompare(b.path)), skipped };
}

async function atomicJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, file);
  } finally { await fs.rm(temp, { force: true }); }
}

module.exports = { MAX_FILE_BYTES, MAX_FILES, hash, relativePath, rootDirectory, readFile, currentHash, writeFile, manifest, atomicJson, conflictError };
