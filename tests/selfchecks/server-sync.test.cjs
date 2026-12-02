'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createClientStore } = require('../../src/server-terminal/clients');
const { createSyncServer } = require('../../src/server-terminal/server');
const files = require('../../src/server-terminal/files');
const { createRemote, serverUrl } = require('../../src/main/server-sync/remote');
const { syncFolder, conflictPath } = require('../../src/main/server-sync/engine');
const { createServerSyncService } = require('../../src/main/server-sync/service');
const { inspectPluginFolder } = require('../../src/main/lib/inspect-plugin-folder');
const runFile = promisify(execFile);

async function fixture(t) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-sync-test-')));
  const root = path.join(temp, 'server');
  const local = path.join(temp, 'local');
  await fs.mkdir(local);
  const store = createClientStore(root);
  await store.init();
  const first = await store.add('client-a', 'First client');
  const second = await store.add('client-b', 'Second client');
  const server = createSyncServer({ root });
  t.after(async () => { server.closeAllConnections(); if (server.listening) await new Promise(resolve => server.close(resolve)); await fs.rm(temp, { recursive: true, force: true }); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  return { temp, root, local, store, first, second, server, url,
    remote: createRemote({ url, token: first.token, clientId: first.id }),
    remoteB: createRemote({ url, token: second.token, clientId: second.id }),
    serverFolder: await store.folder(first.id) };
}
const write = async (root, relative, text) => { await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true }); await fs.writeFile(path.join(root, relative), text); };
const read = (root, relative) => fs.readFile(path.join(root, relative), 'utf8');

async function idle(service) {
  for (let count = 0; count < 300; count++) {
    const status = await service.call('server-sync', 'status');
    if (!status.running) return status;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('Sync did not finish.');
}
function fakeVault() {
  return { isEncryptionAvailable: () => true, encryptString: text => Buffer.from(`encrypted:${text}`),
    decryptString: bytes => bytes.toString().slice(10), getSelectedStorageBackend: () => 'test-keychain' };
}

// These use the actual HTTP protocol and real temporary files on both sides.
test('two-way sync uploads, downloads, edits, empty/binary files and restores missing copies', async t => {
  const f = await fixture(t);
  await write(f.local, 'nested/local.txt', 'local 1');
  await write(f.serverFolder, 'remote.txt', 'server 1');
  await write(f.local, 'empty', Buffer.alloc(0));
  await write(f.serverFolder, 'binary', Buffer.from([0, 255, 13, 10, 128]));
  let baseline = {};
  const sync = () => syncFolder({ root: f.local, remote: f.remote, baseline,
    checkpoint: async value => { baseline = value; } });
  const first = await sync();
  assert.equal(first.uploaded, 2); assert.equal(first.downloaded, 2);
  assert.equal(await read(f.serverFolder, 'nested/local.txt'), 'local 1');
  assert.deepEqual(await fs.readFile(path.join(f.local, 'binary')), Buffer.from([0, 255, 13, 10, 128]));
  await write(f.local, 'nested/local.txt', 'local 2');
  await write(f.serverFolder, 'remote.txt', 'server 2');
  const edited = await sync();
  assert.equal(edited.uploaded, 1); assert.equal(edited.downloaded, 1); assert.equal(edited.conflicts, 0);
  assert.equal(await read(f.local, 'remote.txt'), 'server 2');
  await fs.rm(path.join(f.local, 'remote.txt'));
  await fs.rm(path.join(f.serverFolder, 'empty'));
  const restored = await sync();
  assert.equal(restored.uploaded, 1); assert.equal(restored.downloaded, 1);
  assert.equal(await read(f.local, 'remote.txt'), 'server 2');
  assert.equal((await fs.stat(path.join(f.serverFolder, 'empty'))).size, 0);
});

test('simultaneous edits and differing first-sync files preserve both versions on both sides', async t => {
  const f = await fixture(t);
  await write(f.local, 'record.md', 'base');
  let baseline = {};
  const sync = () => syncFolder({ root: f.local, remote: f.remote, baseline, checkpoint: async value => { baseline = value; } });
  await sync();
  await write(f.local, 'record.md', 'local edit');
  await write(f.serverFolder, 'record.md', 'remote edit');
  const result = await sync();
  const copy = conflictPath('record.md', files.hash('local edit'), files.hash('remote edit'));
  assert.equal(result.conflicts, 1);
  assert.equal(await read(f.local, 'record.md'), 'remote edit');
  assert.equal(await read(f.serverFolder, copy), 'local edit');
  assert.equal(await read(f.local, copy), 'local edit');
  assert.equal((await sync()).conflicts, 0);
  await write(f.local, 'first.txt', 'first local'); await write(f.serverFolder, 'first.txt', 'first server');
  assert.equal((await sync()).conflicts, 1);
  assert.equal(await read(f.local, conflictPath('first.txt', files.hash('first local'), files.hash('first server'))), 'first local');
});

test('interrupted conflict transfer can retry without losing the original local content', async t => {
  const f = await fixture(t);
  await write(f.local, 'x.txt', 'local'); await write(f.serverFolder, 'x.txt', 'server');
  const interrupted = { ...f.remote, async download() { throw new Error('network interrupted'); } };
  await assert.rejects(syncFolder({ root: f.local, remote: interrupted }), /network interrupted/);
  assert.equal(await read(f.local, 'x.txt'), 'local');
  const copy = conflictPath('x.txt', files.hash('local'), files.hash('server'));
  assert.equal(await read(f.serverFolder, copy), 'local');
  const completed = await syncFolder({ root: f.local, remote: f.remote });
  assert.equal(completed.conflicts, 1);
  assert.equal(await read(f.local, 'x.txt'), 'server');
});

test('client tokens isolate namespaces, rotation invalidates old tokens, revocation retains files', async t => {
  const f = await fixture(t);
  await f.remote.upload('private.txt', Buffer.from('private A'), null);
  assert.deepEqual((await f.remoteB.manifest()).files, []);
  await assert.rejects(f.remoteB.download({ path: 'private.txt', hash: files.hash('private A'), size: 9 }), /404/);
  await assert.rejects(createRemote({ url: f.url, token: f.first.token, clientId: f.second.id }).status(), /identity/);
  const rotated = await f.store.rotate(f.first.id);
  await assert.rejects(f.remote.status(), /invalid or revoked/);
  const remote = createRemote({ url: f.url, token: rotated.token, clientId: f.first.id });
  await remote.status();
  await f.store.revoke(f.first.id);
  await assert.rejects(remote.manifest(), /invalid or revoked/);
  assert.equal(await read(f.serverFolder, 'private.txt'), 'private A');
  const registry = await fs.readFile(path.join(f.root, 'clients.json'), 'utf8');
  assert.ok(!registry.includes(f.first.token) && !registry.includes(rotated.token));
});

test('server rejects traversal, missing preconditions, stale writes and symlink destinations', async t => {
  const f = await fixture(t);
  const request = (relative, extra = {}) => fetch(new URL(`v1/files?path=${encodeURIComponent(relative)}`, f.url),
    { method: 'PUT', body: 'replace', headers: { Authorization: `Bearer ${f.first.token}`, ...extra } });
  for (const relative of ['../clients.json', '/absolute', 'folder/../../outside', 'x\\secret', '.hikari-sync/state', '.env', 'a:b']) {
    assert.equal((await request(relative, { 'If-None-Match': '*' })).status, 400, relative);
  }
  assert.equal((await request('file')).status, 428);
  await f.remote.upload('file', Buffer.from('first'), null);
  assert.equal((await request('file', { 'If-None-Match': '*' })).status, 409);
  assert.equal((await request('file', { 'If-Match': `"${files.hash('wrong')}"` })).status, 409);
  const outside = path.join(f.temp, 'outside'); await fs.mkdir(outside);
  await fs.symlink(outside, path.join(f.serverFolder, 'link'));
  assert.equal((await request('link/secret', { 'If-None-Match': '*' })).status, 400);
  await fs.symlink(path.join(f.serverFolder, 'file'), path.join(f.serverFolder, 'file-link'));
  assert.equal((await request('file-link', { 'If-None-Match': '*' })).status, 400);
  assert.equal(await read(f.serverFolder, 'file'), 'first');
});

test('local writer refuses changed destinations and manifests skip links, credentials and live databases', async t => {
  const f = await fixture(t);
  await write(f.local, 'keep', 'latest');
  await assert.rejects(files.writeFile(f.local, 'keep', Buffer.from('stale'), files.hash('old')), /changed during/);
  assert.equal(await read(f.local, 'keep'), 'latest');
  for (const relative of ['.env', '.env.production', '.ssh/id', '.aws/config', 'live.sqlite', 'live.sqlite-wal', '.git/config', 'node_modules/x']) await write(f.local, relative, 'excluded');
  await fs.symlink(path.join(f.local, 'keep'), path.join(f.local, 'link'));
  const big = await fs.open(path.join(f.local, 'too-big'), 'w'); await big.truncate(files.MAX_FILE_BYTES + 1); await big.close();
  const scan = await files.manifest(f.local);
  assert.deepEqual(scan.files.map(file => file.path), ['keep']);
  assert.ok(scan.skipped.includes('link') && scan.skipped.includes('too-big'));
});

test('download integrity and hostile server manifests are checked before local writes', async t => {
  const f = await fixture(t);
  const bad = createRemote({ url: f.url, token: f.first.token, clientId: f.first.id,
    fetchImpl: async () => new Response('corrupt', { status: 200 }) });
  await assert.rejects(bad.download({ path: 'x', hash: files.hash('correct'), size: 7 }), /integrity/);
  for (const entries of [
    [{ path: '../outside', hash: files.hash('x'), size: 1 }],
    [{ path: 'x', hash: 'invalid', size: 1 }],
    [{ path: 'x', hash: files.hash('x'), size: 1 }, { path: 'x', hash: files.hash('x'), size: 1 }]
  ]) {
    const hostile = createRemote({ url: f.url, token: f.first.token, clientId: f.first.id,
      fetchImpl: async () => Response.json({ protocol: 1, files: entries }) });
    await assert.rejects(hostile.manifest(), /path|metadata/);
  }
  for (const url of ['http://example.org', 'ftp://localhost', 'https://user:password@example.org', 'https://example.org/?token=bad']) assert.throws(() => serverUrl(url));
  assert.equal(serverUrl('https://example.org/sync'), 'https://example.org/sync/');
});

test('service uses chosen intervals, secure tokens, picker grants, pause, resume and durable checkpoints', async t => {
  const f = await fixture(t);
  const timers = new Map(); let timerId = 0;
  const options = { directory: path.join(f.temp, 'settings'), pickFolder: async () => f.local, safeStorage: fakeVault(),
    setTimer: (callback, milliseconds) => { const id = ++timerId; timers.set(id, { callback, milliseconds }); return id; },
    clearTimer: id => timers.delete(id) };
  const service = createServerSyncService(options); t.after(() => service.stop());
  await service.ready;
  const input = { url: f.url, clientId: f.first.id, token: f.first.token, localFolder: f.local, intervalSeconds: 30 };
  await assert.rejects(service.call('unrelated', 'status'), /only/);
  await assert.rejects(service.call('server-sync', 'configure', input), /folder picker/);
  await service.call('server-sync', 'chooseFolder');
  await assert.rejects(service.call('server-sync', 'configure', { ...input, intervalSeconds: 0 }), /interval/);
  await write(f.local, 'saved.txt', 'base');
  await service.call('server-sync', 'configure', input);
  let state = await idle(service);
  assert.equal(state.state, 'waiting'); assert.equal(state.result.uploaded, 1);
  assert.equal([...timers.values()][0].milliseconds, 30000);
  assert.ok(!JSON.stringify(state).includes(f.first.token));
  const saved = JSON.parse(await fs.readFile(path.join(options.directory, 'settings.json'), 'utf8'));
  assert.equal(saved.token, undefined); assert.ok(saved.encryptedToken);
  await write(f.local, 'scheduled.txt', 'scheduled transfer');
  const [id, timer] = [...timers][0]; timers.delete(id); timer.callback();
  state = await idle(service);
  assert.equal(await read(f.serverFolder, 'scheduled.txt'), 'scheduled transfer');
  assert.equal(state.result.uploaded, 1);
  await service.call('server-sync', 'configure', { ...input, token: '', intervalSeconds: 90 }); await idle(service);
  assert.equal([...timers.values()][0].milliseconds, 90000);
  await service.call('server-sync', 'pause');
  assert.equal(timers.size, 0);
  service.stop();
  const restored = createServerSyncService(options); t.after(() => restored.stop()); await restored.ready;
  assert.equal((await restored.call('server-sync', 'status')).state, 'paused');
  await write(f.serverFolder, 'saved.txt', 'new remote');
  await restored.call('server-sync', 'resume');
  state = await idle(restored);
  assert.equal(state.result.conflicts, 0); assert.equal(await read(f.local, 'saved.txt'), 'new remote');
  await restored.call('server-sync', 'suspend'); assert.equal(timers.size, 0);
  await restored.call('server-sync', 'disconnect');
  assert.equal((await restored.call('server-sync', 'status')).configured, false);
  assert.equal(await read(f.local, 'saved.txt'), 'new remote');
});

test('unavailable secure storage and failed authentication leave configuration unwritten', async t => {
  const f = await fixture(t);
  const directory = path.join(f.temp, 'settings');
  const vault = fakeVault(); vault.isEncryptionAvailable = () => false;
  const service = createServerSyncService({ directory, safeStorage: vault, pickFolder: async () => f.local });
  t.after(() => service.stop()); await service.ready; await service.call('server-sync', 'chooseFolder');
  const input = { url: f.url, clientId: f.first.id, token: f.first.token, localFolder: f.local, intervalSeconds: 10 };
  await assert.rejects(service.call('server-sync', 'configure', input), /Secure credential/);
  vault.isEncryptionAvailable = () => true;
  await assert.rejects(service.call('server-sync', 'configure', { ...input, token: 'x'.repeat(43) }), /invalid or revoked/);
  await assert.rejects(fs.readFile(path.join(directory, 'settings.json')), { code: 'ENOENT' });
});

test('CLI initializes, provisions, lists, inspects and revokes clients without exposing stored tokens', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-sync-cli-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, 'server');
  const cli = path.resolve(__dirname, '../../src/server-terminal/cli.js');
  const call = args => runFile(process.execPath, [cli, ...args, '--root', root]);
  await call(['init']);
  const added = JSON.parse((await call(['client', 'add', 'computer', '--name', 'Lab computer'])).stdout);
  assert.ok(added.token.length >= 32);
  const listed = (await call(['client', 'list'])).stdout;
  assert.ok(listed.includes('Lab computer')); assert.ok(!listed.includes(added.token) && !listed.includes('tokenHash'));
  assert.deepEqual(JSON.parse((await call(['client', 'files', 'computer'])).stdout).files, []);
  await call(['client', 'revoke', 'computer']);
  assert.equal(JSON.parse((await call(['client', 'list'])).stdout)[0].enabled, false);
  await assert.rejects(call(['serve', '--host', '0.0.0.0']), /require TLS/);
});

// The server-sync plugin lives in its own repo; this check runs where it is checked out.
test('plugin manifest and bridge enforce the new permission and owning plugin', { skip: !require('node:fs').existsSync(path.resolve(__dirname, '../../plugins/server-sync')) && 'plugins/server-sync is not checked out' }, async () => {
  const manifest = await inspectPluginFolder({ fs, folderPath: path.resolve(__dirname, '../../plugins/server-sync') });
  assert.equal(manifest.ok, true, manifest.error); assert.deepEqual(manifest.permissions, ['server:sync', 'layout']);
  const { createPluginBridge } = await import(pathToFileURL(path.resolve(__dirname, '../../src/renderer/app/plugin-bridge.js')));
  const replies = [], frame = { postMessage: reply => replies.push(reply) };
  let calls = 0;
  const bridge = createPluginBridge({ state: { settings: {} }, windowObject: { addEventListener() {} },
    api: { serverSync: async () => { calls++; return { ok: true, result: { configured: false } }; } } });
  const send = async () => {
    bridge.handleMessage({ source: frame, origin: 'http://127.0.0.1:1234', data: { hikari: 1, id: 'test', verb: 'serverSync.status' } });
    await new Promise(resolve => setImmediate(resolve));
    return replies.at(-1);
  };
  bridge.register(frame, { id: 'server-sync', permissions: [] }, 'http://127.0.0.1:1234');
  assert.equal((await send()).ok, false); assert.equal(calls, 0);
  bridge.register(frame, { id: 'other', permissions: ['server:sync'] }, 'http://127.0.0.1:1234');
  assert.equal((await send()).ok, false); assert.equal(calls, 0);
  bridge.register(frame, { id: 'server-sync', permissions: ['server:sync'] }, 'http://127.0.0.1:1234');
  assert.equal((await send()).ok, true); assert.equal(calls, 1);
  bridge.disconnectLocale();
});

test('case and file/folder collisions stop before any transfer', async t => {
  const f = await fixture(t);
  await write(f.local, 'Case/a.txt', 'local'); await write(f.serverFolder, 'case/b.txt', 'remote');
  await assert.rejects(syncFolder({ root: f.local, remote: f.remote }), /case or Unicode/);
  assert.deepEqual((await files.manifest(f.local)).files.map(file => file.path), ['Case/a.txt']);
  await fs.rm(path.join(f.local, 'Case'), { recursive: true });
  await write(f.local, 'case', 'file where server has a folder');
  await assert.rejects(syncFolder({ root: f.local, remote: f.remote }), /file and folder/);
  assert.equal(await read(f.local, 'case'), 'file where server has a folder');
});

test('edits during a download stop replacement and preserve newer content', async t => {
  const f = await fixture(t);
  await write(f.local, 'x', 'base'); await write(f.serverFolder, 'x', 'remote update');
  const remote = { ...f.remote, async download(file) {
    const bytes = await f.remote.download(file);
    await write(f.local, 'x', 'edit during download');
    return bytes;
  } };
  await assert.rejects(syncFolder({ root: f.local, remote, baseline: { x: files.hash('base') } }), /changed during/);
  assert.equal(await read(f.local, 'x'), 'edit during download');
  const staleRemote = { ...f.remote, async manifest() {
    const result = await f.remote.manifest(); await write(f.serverFolder, 'x', 'server changed again'); return result;
  } };
  await assert.rejects(syncFolder({ root: f.local, remote: staleRemote }), /changed during/);
  assert.equal(await read(f.local, 'x'), 'edit during download');
  assert.equal(await read(f.serverFolder, 'x'), 'server changed again');
});

test('active syncs never overlap, pause aborts requests, and authentication errors retain retry schedule', { timeout: 10000 }, async t => {
  const f = await fixture(t);
  let block = false, entered = 0;
  let markEntered;
  const blocked = new Promise(resolve => { markEntered = resolve; });
  const service = createServerSyncService({ directory: path.join(f.temp, 'service'), pickFolder: async () => f.local, safeStorage: fakeVault(),
    fetchImpl: async (url, options) => {
      if (block && new URL(url).pathname === '/v1/status') {
        entered++; markEntered();
        return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
      }
      return fetch(url, options);
    } });
  t.after(() => service.stop()); await service.ready; await service.call('server-sync', 'chooseFolder');
  await service.call('server-sync', 'configure', { url: f.url, clientId: f.first.id, token: f.first.token, localFolder: f.local, intervalSeconds: 30 });
  await idle(service); block = true;
  await service.call('server-sync', 'sync'); await blocked;
  await service.call('server-sync', 'sync'); await service.call('server-sync', 'sync');
  assert.equal(entered, 1);
  await service.call('server-sync', 'pause');
  assert.equal((await service.call('server-sync', 'status')).running, false);
  block = false; await f.store.revoke(f.first.id);
  await service.call('server-sync', 'resume'); const state = await idle(service);
  assert.equal(state.state, 'error'); assert.match(state.error, /invalid or revoked/); assert.ok(state.nextSyncAt);
});

test('IPC denies subframes and other documents, and a cancelled quit does not stop sync service', async t => {
  const { EventEmitter } = require('node:events');
  const { registerServerSyncIpc } = require('../../src/main/ipc/register-server-sync-ipc');
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-sync-ipc-')));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const app = new EventEmitter(); app.whenReady = () => Promise.resolve(); app.getPath = () => temp;
  let handler;
  const ipcMain = { handle(_channel, callback) { handler = callback; } };
  const service = registerServerSyncIpc({ app, ipcMain, dialog: { showOpenDialog: async () => ({ canceled: true }) }, safeStorage: fakeVault(), projectRoot: temp });
  t.after(() => service.stop());
  const frame = { url: pathToFileURL(path.join(temp, 'index.html')).href };
  const event = { senderFrame: frame, sender: { mainFrame: frame } };
  const payload = { pluginId: 'server-sync', action: 'status' };
  assert.equal((await handler({ senderFrame: { url: frame.url }, sender: event.sender }, payload)).ok, false);
  assert.equal((await handler(event, { ...payload, pluginId: 'unrelated' })).ok, false);
  const original = frame.url; frame.url = 'https://example.org'; assert.equal((await handler(event, payload)).ok, false); frame.url = original;
  assert.equal((await handler(event, payload)).ok, true);
  app.emit('before-quit', { preventDefault() {} });
  assert.equal((await handler(event, { ...payload, action: 'chooseFolder' })).ok, true);
  app.emit('will-quit');
  assert.equal((await handler(event, { ...payload, action: 'chooseFolder' })).ok, false);
});
