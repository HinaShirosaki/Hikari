'use strict';

// Native mock-Keychain regression probe. Synthetic tokens and a disposable
// profile only; deliberately enabling the mock here never accesses the OS vault.
const { app, safeStorage } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createCredentialStorage } = require('../../src/main/server-sync/credential-storage');
const { createServerSyncService } = require('../../src/main/server-sync/service');
const temp = fsSync.realpathSync(fsSync.mkdtempSync(path.join(os.tmpdir(), 'hikari-keychain-probe-')));
app.setPath('userData', path.join(temp, 'profile'));
app.setPath('sessionData', path.join(temp, 'session'));
app.commandLine.appendSwitch('use-mock-keychain');
let service;
app.whenReady().then(async () => {
  assert.equal(process.platform, 'darwin', 'This native probe exercises macOS mock Keychain');
  const isMockKeychain = () => app.commandLine.hasSwitch('use-mock-keychain');
  assert.equal(safeStorage.isEncryptionAvailable(), true, 'Electron reports mock encryption as available');
  const storage = createCredentialStorage({ safeStorage, isMockKeychain });
  assert.equal(storage.available(), false);
  assert.throws(() => storage.encrypt('synthetic-only'), /Restart Hikari/);
  const folder = path.join(temp, 'local'), directory = path.join(temp, 'sync');
  await fs.mkdir(folder); await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({ version: 1, generation: 'native-probe',
    url: 'http://127.0.0.1:8787/', clientId: 'synthetic-client', localFolder: folder, intervalSeconds: 30, enabled: true,
    encryptedToken: safeStorage.encryptString('synthetic-only-token-never-issued').toString('base64') }));
  service = createServerSyncService({ directory, safeStorage, isMockKeychain,
    fetchImpl: () => assert.fail('must never transmit a credential'), setTimer: () => assert.fail('must not schedule') });
  const status = await service.ready;
  assert.equal(status.requiresTokenReset, true); assert.equal(status.secureStorageAvailable, false);
  assert.equal(status.settings.enabled, false);
  const saved = JSON.parse(await fs.readFile(path.join(directory, 'settings.json'), 'utf8'));
  assert.equal(saved.encryptedToken, ''); assert.equal(saved.version, 2);
  await assert.rejects(service.call('server-sync', 'configure', { url: saved.url, clientId: saved.clientId,
    localFolder: folder, intervalSeconds: 30, token: 's'.repeat(43) }), /Restart Hikari/);
  console.log(JSON.stringify({ ok: true, electron: process.versions.electron,
    nativeMockEncryptionAvailable: true, serverSyncSecureStorageAvailable: false, legacyCredentialCleared: true }));
}).then(() => finish(0), error => { console.error(error); return finish(1); });
async function finish(code) {
  service?.stop(); await fs.rm(temp, { recursive: true, force: true }); app.exit(code);
}
