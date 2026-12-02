'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { hash } = require('../../src/server-terminal/files');
const { createStreamCache } = require('../../src/main/server-sync/stream-cache');

test('stream cache evicts least recently used content, preserves account isolation and retains its limit', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-stream-cache-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const original = path.join(directory, 'my-original.txt'); await fs.writeFile(original, 'Keep my original');
  const cache = createStreamCache(directory); await cache.configure(16);
  const blobs = ['a', 'b', 'c'].map(letter => Buffer.alloc(6 * 1024 * 1024, letter));
  const files = blobs.map(bytes => ({ hash: hash(bytes), size: bytes.length }));
  let fetched = 0;
  const get = (i, account = 'server/account-a') => cache.get(account, files[i], async () => { fetched++; return blobs[i]; });
  await get(0); await get(1); await get(0); await get(2);
  assert.ok((await cache.status()).bytes <= 16 * 1024 * 1024);
  assert.equal((await get(0)).cached, true); assert.equal((await get(1)).cached, false, 'The older unaccessed blob was evicted');
  assert.equal((await get(1, 'server/account-b')).cached, false, 'Another account cannot reuse the first account’s entry');
  assert.ok(fetched >= 5);
  assert.equal((await createStreamCache(directory).status()).limitMiB, 16);
  await cache.clear(); assert.equal((await cache.status()).files, 0); assert.equal(await fs.readFile(original, 'utf8'), 'Keep my original');
});

test('stream cache rejects corrupt content and unsafe symlinks', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-stream-cache-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const cache = createStreamCache(directory), bytes = Buffer.from('content'), file = { hash: hash(bytes), size: bytes.length };
  await assert.rejects(cache.get('account', file, async () => Buffer.from('corrupt')), /integrity/);
  await cache.get('account', file, async () => bytes);
  const location = path.join(directory, 'stream-cache', hash(`account\0${file.hash}`));
  await fs.writeFile(location, 'bad'); assert.equal((await cache.get('account', file, async () => bytes)).cached, false);
  await fs.rm(location); await fs.symlink(path.join(directory, 'outside'), location);
  await assert.rejects(cache.get('account', file, async () => bytes), /regular files/);
  await assert.rejects(cache.configure(0), /16–2048/);
});

test('cancelled streamed files never enter the cache', async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-stream-cache-')));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const cache = createStreamCache(directory), bytes = Buffer.from('cancelled'), controller = new AbortController();
  await assert.rejects(cache.get('account', { hash: hash(bytes), size: bytes.length }, async () => {
    controller.abort(); return bytes;
  }, controller.signal), { name: 'AbortError' });
  assert.equal((await cache.status()).files, 0);
});
