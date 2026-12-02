'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { hash, rootDirectory, readFile, writeFile, atomicJson } = require('../../server-terminal/files');

function createStreamCache(directory) {
  const root = path.join(directory, 'stream-cache'), config = path.join(directory, 'stream-cache-settings.json');
  let limitBytes = 256 * 1024 * 1024, queue = Promise.resolve();
  const ready = fs.readFile(config, 'utf8').then(JSON.parse).then(value => {
    if (!Number.isInteger(value.limitMiB) || value.limitMiB < 16 || value.limitMiB > 2048) throw new Error('Invalid streaming cache limit.');
    limitBytes = value.limitMiB * 1024 * 1024;
  }).catch(error => { if (error.code !== 'ENOENT') throw error; });
  const run = operation => {
    const next = queue.then(async () => { await ready; await fs.mkdir(root, { recursive: true, mode: 0o700 }); await rootDirectory(root); return operation(); });
    queue = next.catch(() => {}); return next;
  };
  async function entries() {
    const files = [];
    for (const name of await fs.readdir(root)) if (/^[a-f0-9]{64}$/.test(name)) {
      const stat = await fs.lstat(path.join(root, name));
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Streaming cache contains an unsafe file.');
      files.push({ name, size: stat.size, used: stat.mtimeMs });
    }
    return files.sort((a, b) => a.used - b.used || a.name.localeCompare(b.name));
  }
  async function trim(reserve = 0) {
    const files = await entries(); let bytes = files.reduce((sum, file) => sum + file.size, 0);
    for (const file of files) {
      if (bytes + reserve <= limitBytes) break;
      await fs.rm(path.join(root, file.name)); bytes -= file.size;
    }
  }
  return {
    status: () => run(async () => { const files = await entries(); return { limitMiB: limitBytes / 1024 / 1024, bytes: files.reduce((sum, file) => sum + file.size, 0), files: files.length }; }),
    configure: limitMiB => run(async () => {
      if (!Number.isInteger(limitMiB) || limitMiB < 16 || limitMiB > 2048) throw new Error('Cache limit must be 16–2048 MiB.');
      await atomicJson(config, { limitMiB }); limitBytes = limitMiB * 1024 * 1024; await trim();
      return { limitMiB };
    }),
    clear: () => run(async () => { for (const file of await entries()) await fs.rm(path.join(root, file.name)); return { cleared: true }; }),
    get: (identity, file, fetchBytes, signal) => run(async () => {
      signal?.throwIfAborted();
      const name = hash(`${identity}\0${file.hash}`);
      let cached = await readFile(root, name).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
      if (cached && (cached.hash !== file.hash || cached.size !== file.size)) { await fs.rm(path.join(root, name)); cached = null; }
      if (cached) { await fs.utimes(path.join(root, name), new Date(), new Date()); return { bytes: cached.bytes, cached: true }; }
      const bytes = await fetchBytes();
      signal?.throwIfAborted();
      if (hash(bytes) !== file.hash || bytes.length !== file.size) throw new Error('Streamed attachment failed its integrity check.');
      if (bytes.length <= limitBytes) { await trim(bytes.length); await writeFile(root, name, bytes, null); }
      return { bytes, cached: false };
    })
  };
}
module.exports = { createStreamCache };
