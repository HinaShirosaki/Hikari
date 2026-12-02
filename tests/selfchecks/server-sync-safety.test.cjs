'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { syncFolder, conflictPath } = require('../../src/main/server-sync/engine');
const { createCheckpointStore } = require('../../src/main/server-sync/checkpoint-store');
const { createClientStore } = require('../../src/server-terminal/clients');
const { OWNERLESS_GRACE_MS } = require('../../src/server-terminal/admin-lock');
const files = require('../../src/server-terminal/files');
async function temporary(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-sync-safety-')));
  t.after(() => fs.rm(root, { recursive: true, force: true })); return root;
}
function remoteFor(root) {
  return { status: async () => ({}), manifest: () => files.manifest(root),
    download: async file => (await files.readFile(root, file.path)).bytes,
    upload: (relative, bytes, expectedHash) => files.writeFile(root, relative, bytes, expectedHash) };
}

test('a 200-file unchanged sync makes zero checkpoint calls and leaves checkpoint files untouched', async t => {
  const root = await temporary(t), local = path.join(root, 'local'); await fs.mkdir(local);
  for (let i = 0; i < 200; i++) await fs.writeFile(path.join(local, `file-${i}.txt`), 'unchanged');
  const snapshot = await files.manifest(local), baseline = Object.fromEntries(snapshot.files.map(file => [file.path, file.hash]));
  const checkpoint = path.join(root, 'checkpoint.json'), store = createCheckpointStore(checkpoint);
  await store.reset('generation', baseline); await fs.utimes(checkpoint, new Date(1000), new Date(1000));
  let writes = 0;
  const result = await syncFolder({ root: local, baseline: await store.load('generation'), remote: remoteFor(local),
    checkpoint: async (value, change) => { writes++; await store.save(value, change); } });
  assert.equal(writes, 0); assert.equal(result.uploaded + result.downloaded, 0);
  assert.equal((await fs.stat(checkpoint)).mtimeMs, 1000);
  await assert.rejects(fs.stat(`${checkpoint}.journal`), { code: 'ENOENT' });
});

test('changed files use small journal patches and one final full snapshot', async t => {
  const root = await temporary(t), local = path.join(root, 'local'), remote = path.join(root, 'remote');
  await fs.mkdir(local); await fs.mkdir(remote);
  for (let i = 0; i < 200; i++) await fs.writeFile(path.join(local, `file-${i}.txt`), 'new file');
  const store = createCheckpointStore(path.join(root, 'checkpoint.json')); await store.reset('generation');
  let finalWrites = 0, patchBytes = 0, patches = 0;
  await syncFolder({ root: local, baseline: await store.load('generation'), remote: remoteFor(remote), checkpoint: async (value, change) => {
    if (change.final) finalWrites++; else { patches++; patchBytes += Buffer.byteLength(JSON.stringify(change.updates)); }
    await store.save(value, change);
  } });
  assert.equal(finalWrites, 1); assert.equal(patches, 200); assert.ok(patchBytes < 25000);
  assert.equal(Object.keys(await createCheckpointStore(path.join(root, 'checkpoint.json')).load('generation')).length, 200);
});

test('completed transfer checkpoints survive interruption and a truncated journal tail', async t => {
  const root = await temporary(t), local = path.join(root, 'local'), remote = path.join(root, 'remote');
  await fs.mkdir(local); await fs.mkdir(remote);
  await fs.writeFile(path.join(local, 'a.txt'), 'first'); await fs.writeFile(path.join(local, 'b.txt'), 'second');
  const file = path.join(root, 'checkpoint.json'), store = createCheckpointStore(file); await store.reset('generation');
  const network = remoteFor(remote), upload = network.upload;
  network.upload = (relative, ...args) => { if (relative === 'b.txt') throw new Error('interrupted'); return upload(relative, ...args); };
  await assert.rejects(syncFolder({ root: local, remote: network, baseline: await store.load('generation'),
    checkpoint: (value, change) => store.save(value, change) }), /interrupted/);
  await fs.appendFile(`${file}.journal`, '{"version":1,"generation":');
  const restored = createCheckpointStore(file), baseline = await restored.load('generation');
  assert.equal(baseline['a.txt'], files.hash('first')); assert.equal(baseline['b.txt'], undefined);
  assert.ok((await fs.readFile(`${file}.journal`, 'utf8')).endsWith('\n'));
  const result = await syncFolder({ root: local, remote: remoteFor(remote), baseline, checkpoint: (value, change) => restored.save(value, change) });
  assert.equal(result.uploaded, 1); assert.equal(result.conflicts, 0);
});

test('checkpoint watermarks ignore a compacted journal and pruning is not undone by replay', async t => {
  const root = await temporary(t), file = path.join(root, 'checkpoint.json'), store = createCheckpointStore(file);
  await store.reset('generation'); await store.load('generation');
  await store.save({ removed: files.hash('old') }, { updates: { removed: files.hash('old') } });
  const journal = await fs.readFile(`${file}.journal`);
  await store.save({}, { final: true }); await fs.writeFile(`${file}.journal`, journal);
  const restored = createCheckpointStore(file); assert.deepEqual(Object.keys(await restored.load('generation')), []);
  await restored.save({ kept: files.hash('new') }, { updates: { kept: files.hash('new') } });
  const replayed = await createCheckpointStore(file).load('generation');
  assert.equal(replayed.removed, undefined); assert.equal(replayed.kept, files.hash('new'));
});

test('255-byte names sync in both directions and conflicting long names keep both copies', async t => {
  const root = await temporary(t), local = path.join(root, 'local'), remote = path.join(root, 'remote');
  await fs.mkdir(local); await fs.mkdir(remote);
  const first = 'a'.repeat(251) + '.txt', second = 'b'.repeat(251) + '.txt';
  await fs.writeFile(path.join(local, first), 'local'); await fs.writeFile(path.join(remote, second), 'server');
  let baseline = {};
  const sync = () => syncFolder({ root: local, remote: remoteFor(remote), baseline, checkpoint: async value => { baseline = value; } });
  await sync(); assert.equal(await fs.readFile(path.join(remote, first), 'utf8'), 'local');
  assert.equal(await fs.readFile(path.join(local, second), 'utf8'), 'server');
  await fs.writeFile(path.join(local, first), 'local edit'); await fs.writeFile(path.join(remote, first), 'server edit');
  const result = await sync(); assert.equal(result.conflicts, 1);
  const copy = conflictPath(first, files.hash('local edit'), files.hash('server edit'));
  assert.ok(Buffer.byteLength(path.basename(copy)) <= 255);
  assert.equal(await fs.readFile(path.join(local, copy), 'utf8'), 'local edit');
  assert.equal(await fs.readFile(path.join(remote, copy), 'utf8'), 'local edit');
  assert.equal(await fs.readFile(path.join(local, first), 'utf8'), 'server edit');
  assert.ok((await fs.readdir(local)).every(name => !name.startsWith('.hikari-tmp-')));
  const unicode = conflictPath('é'.repeat(120) + '.txt', files.hash('a'), files.hash('b'));
  assert.ok(Buffer.byteLength(path.basename(unicode)) <= 255); assert.ok(!unicode.includes('\uFFFD'));
});

async function heldAdmin(t, root) {
  const modulePath = path.resolve(__dirname, '../../src/server-terminal/clients.js');
  const source = `const fs=require('node:fs/promises'),path=require('node:path');const read=fs.readFile;const root=process.argv[1];fs.readFile=async function(file,...args){if(file===path.join(root,'clients.json')){process.stdout.write('held\\n');await new Promise(()=>{});}return read.call(this,file,...args);};setInterval(()=>{},1000);require(${JSON.stringify(modulePath)}).createClientStore(root).revoke('client').catch(error=>{console.error(error.message);process.exit(1)});`;
  const child = spawn(process.execPath, ['-e', source, root], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  const exited = once(child, 'exit');
  await new Promise((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Admin lock acquisition timed out.')); }, 5000);
    child.stdout.on('data', bytes => { output += bytes; if (output.includes('held')) { clearTimeout(timeout); resolve(); } });
    child.once('error', reject);
  });
  return { child, exited };
}

test('a live admin lock rejects another writer; a killed owner is recovered automatically', async t => {
  const root = await temporary(t), store = createClientStore(root); await store.init(); await store.add('client');
  const { child, exited } = await heldAdmin(t, root);
  await assert.rejects(store.revoke('client'), /Another client administration/);
  assert.equal((await store.load()).clients.length, 1);
  child.kill('SIGKILL'); await exited;
  await store.revoke('client'); assert.equal((await store.load()).clients[0].enabled, false);
  await assert.rejects(fs.stat(path.join(root, '.admin-lock')), { code: 'ENOENT' });
});

test('legacy ownerless admin locks recover after the grace period without deleting unrelated contents', async t => {
  const root = await temporary(t), store = createClientStore(root); await store.init(); await store.add('client');
  const lock = path.join(root, '.admin-lock'); await fs.mkdir(lock);
  await assert.rejects(store.revoke('client'), /Another client administration/);
  const old = new Date(Date.now() - OWNERLESS_GRACE_MS - 1000); await fs.utimes(lock, old, old);
  await store.revoke('client');
  await fs.mkdir(lock); await fs.writeFile(path.join(lock, 'unrecognized.txt'), 'keep');
  await assert.rejects(store.rotate('client'), /Another client administration/);
  assert.equal(await fs.readFile(path.join(lock, 'unrecognized.txt'), 'utf8'), 'keep');
});
