'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createCredentialStorage, hasMockKeychainArgument } = require('../../src/main/server-sync/credential-storage');
const { createServerSyncService } = require('../../src/main/server-sync/service');

function vault() {
  return { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'test',
    encryptString: value => Buffer.from(`test:${value}`),
    decryptString: bytes => { assert.ok(bytes.toString().startsWith('test:')); return bytes.toString().slice(5); } };
}
async function fixture(t, overrides = {}) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-credentials-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const localFolder = path.join(root, 'local'), directory = path.join(root, 'profile');
  await fs.mkdir(localFolder); await fs.mkdir(directory);
  const settings = { version: 1, generation: 'original', url: 'http://127.0.0.1:8787/', clientId: 'test-client',
    localFolder, intervalSeconds: 30, enabled: true, encryptedToken: Buffer.from('legacy-mock-ciphertext').toString('base64'), ...overrides };
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify(settings));
  return { directory, settings, localFolder, read: async () => JSON.parse(await fs.readFile(path.join(directory, 'settings.json'), 'utf8')) };
}
async function idle(service) {
  for (let count = 0; count < 100; count++) {
    const status = await service.call('server-sync', 'status');
    if (!status.running) return status;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('Sync did not finish.');
}

test('mock Keychain is refused even when Electron reports encryption available', () => {
  assert.equal(hasMockKeychainArgument(['electron', '--use-mock-keychain']), true);
  assert.equal(hasMockKeychainArgument(['electron', '--use-mock-keychain=1']), true);
  assert.equal(hasMockKeychainArgument(['electron', '--use-mock-keychain-other']), false);
  const storage = createCredentialStorage({ safeStorage: { isEncryptionAvailable: () => true,
    encryptString() { assert.fail('must not encrypt'); }, decryptString() { assert.fail('must not decrypt'); } },
  platform: 'darwin', isMockKeychain: () => true });
  assert.equal(storage.available(), false);
  assert.throws(() => storage.encrypt('synthetic-token'), /Restart Hikari/);
  assert.throws(() => storage.decrypt({ encryptedToken: '' }), /Restart Hikari/);
});

test('OS storage works and the basic_text fallback is refused', () => {
  const safeStorage = vault();
  const storage = createCredentialStorage({ safeStorage, platform: 'darwin', isMockKeychain: () => false });
  assert.equal(storage.available(), true);
  assert.equal(storage.decrypt({ encryptedToken: storage.encrypt('synthetic-token') }), 'synthetic-token');
  safeStorage.getSelectedStorageBackend = () => 'basic_text';
  assert.equal(storage.available(), false);
  assert.throws(() => storage.encrypt('synthetic-token'), /Secure credential storage/);
});

test('macOS uses the mock Keychain until the Server Sync plugin asks for the real one', async t => {
  const source = await fs.readFile(path.join(__dirname, '../../src/main/main.js'), 'utf8');
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-keychain-'));
  t.after(() => fs.rm(userData, { recursive: true, force: true }));
  const launch = () => {
    const switches = [], entries = [];
    vm.runInNewContext(source, { process: { platform: 'darwin', argv: ['electron', '--hikari-mcp-stdio'] },
      require(name) {
        if (name === 'electron') return { app: { getPath: () => userData, commandLine: { appendSwitch: value => switches.push(value) } } };
        if (name === 'node:path') return path;
        if (name === './server-sync/credential-storage') return require('../../src/main/server-sync/credential-storage');
        if (name === './updater/app-code') return { loadNewerAppCode: () => false };
        if (name === './agent/mcp-contract/electron-stdio-entry') return { startElectronMcpStdio: () => entries.push('stdio') };
        throw new Error(`Unexpected module ${name}`);
      } });
    assert.deepEqual(entries, ['stdio']);
    return switches.includes('use-mock-keychain');
  };
  assert.equal(launch(), true, 'installs without Server Sync never prompt for the Keychain');

  const service = createServerSyncService({ directory: path.join(userData, 'server-sync'), safeStorage: vault(),
    platform: 'darwin', isMockKeychain: () => true, pickFolder: async () => '' });
  t.after(() => service.stop());
  const status = await service.call('server-sync', 'status');
  assert.equal(status.secureStorageAvailable, false);
  assert.match(status.error, /Restart Hikari/);
  assert.equal(launch(), false, 'the next launch uses the real Keychain');
});

test('legacy macOS credentials are cleared and paused; a replacement retains the folder checkpoint', async t => {
  const f = await fixture(t);
  const { hash } = require('../../src/server-terminal/files');
  await fs.writeFile(path.join(f.localFolder, 'record.txt'), 'original');
  const updated = Buffer.from('server changed while client was paused');
  await fs.writeFile(path.join(f.directory, 'checkpoint.json'), JSON.stringify({ version: 1, generation: 'original', baseline: { 'record.txt': hash('original') } }));
  const safeStorage = vault(); let requests = 0, timers = 0;
  safeStorage.decryptString = () => assert.fail('must not decrypt an old mock token');
  const service = createServerSyncService({ directory: f.directory, safeStorage, platform: 'darwin', isMockKeychain: () => false,
    setTimer: () => { timers++; return 1; }, clearTimer() {},
    fetchImpl: async url => {
      requests++;
      if (url.pathname.endsWith('/files')) return new Response(updated);
      return Response.json(url.pathname.endsWith('/status') ? { protocol: 1, clientId: 'test-client' }
        : { protocol: 1, files: [{ path: 'record.txt', hash: hash(updated), size: updated.length }], skipped: [] });
    } });
  t.after(() => service.stop());
  const initial = await service.ready;
  assert.equal(initial.state, 'paused'); assert.equal(initial.requiresTokenReset, true);
  assert.match(initial.error, /Rotate/); assert.equal(initial.settings.enabled, false);
  assert.equal(requests, 0); assert.equal(timers, 0);
  const saved = await f.read();
  assert.equal(saved.version, 2); assert.equal(saved.credentialProtection, 'os'); assert.equal(saved.encryptedToken, '');
  for (const action of ['sync', 'resume', 'projects']) await assert.rejects(service.call('server-sync', action), /replacement|Rotate/);
  await assert.rejects(service.call('server-sync', 'configure', { ...f.settings, token: '' }), /Rotate/);
  assert.equal(requests, 0);
  const replacement = 'r'.repeat(43);
  safeStorage.decryptString = bytes => { assert.equal(bytes.toString(), `test:${replacement}`); return replacement; };
  await service.call('server-sync', 'configure', { ...f.settings, token: replacement });
  const final = await idle(service);
  assert.equal(final.error, ''); assert.equal(final.requiresTokenReset, false);
  assert.equal(final.result.conflicts, 0); assert.equal(final.result.downloaded, 1);
  assert.equal(await fs.readFile(path.join(f.localFolder, 'record.txt'), 'utf8'), updated.toString());
  const replaced = await f.read();
  assert.equal(replaced.generation, 'original'); assert.equal(replaced.localFolder, f.localFolder);
  assert.equal(Buffer.from(replaced.encryptedToken, 'base64').toString(), `test:${replacement}`);
  assert.ok(requests > 0);
});

test('legacy macOS ciphertext is cleared even if the selected folder is no longer available', async t => {
  const f = await fixture(t); await fs.rmdir(f.localFolder);
  const service = createServerSyncService({ directory: f.directory, safeStorage: vault(), platform: 'darwin' });
  t.after(() => service.stop()); await service.ready;
  assert.equal((await f.read()).encryptedToken, '');
  assert.equal((await f.read()).requiresTokenReset, true);
});

test('legacy Windows and Linux credentials upgrade without losing the OS-protected token', async t => {
  for (const platform of ['win32', 'linux']) {
    const f = await fixture(t, { enabled: false });
    const service = createServerSyncService({ directory: f.directory, safeStorage: vault(), platform });
    t.after(() => service.stop());
    const status = await service.ready;
    assert.equal(status.requiresTokenReset, false);
    assert.equal((await f.read()).encryptedToken, f.settings.encryptedToken);
    assert.equal((await f.read()).version, 2);
  }
});

test('a mock-Keychain runtime blocks saved connections, reads, saves and timers', async t => {
  const f = await fixture(t, { version: 2, credentialProtection: 'os' });
  const service = createServerSyncService({ directory: f.directory, safeStorage: vault(), platform: 'darwin', isMockKeychain: () => true,
    setTimer: () => assert.fail('must not schedule'), fetchImpl: () => assert.fail('must not send a token') });
  t.after(() => service.stop());
  const status = await service.ready;
  assert.equal(status.secureStorageAvailable, false); assert.match(status.error, /Restart Hikari/);
  for (const action of ['sync', 'resume', 'projects']) await assert.rejects(service.call('server-sync', action), /Restart Hikari/);
  await assert.rejects(service.call('server-sync', 'configure', { ...f.settings, token: 'r'.repeat(43) }), /Restart Hikari/);
  assert.equal((await f.read()).encryptedToken, f.settings.encryptedToken);
});
