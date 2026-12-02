'use strict';

const fs = require('node:fs');
const path = require('node:path');

// macOS Hikari runs with Chromium's mock Keychain so updates never ask for the
// login password. Server Sync needs the real Keychain for its client token, so
// opening the plugin leaves this marker and the next launch skips the mock.
const OS_KEYCHAIN_MARKER = 'use-os-keychain';
const RESTART_MESSAGE = 'Restart Hikari to store the server token in your Keychain.';
function serverSyncUsesOsKeychain(directory) {
  return [OS_KEYCHAIN_MARKER, 'settings.json'].some(name => fs.existsSync(path.join(directory, name)));
}
function requestOsKeychain(directory) {
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, OS_KEYCHAIN_MARKER), '');
}
const MOCK_SWITCH = '--use-mock-keychain';
function hasMockKeychainArgument(argv = process.argv) {
  return argv.some(value => value === MOCK_SWITCH || value.startsWith(`${MOCK_SWITCH}=`));
}
function createCredentialStorage({ safeStorage, platform = process.platform, isMockKeychain = hasMockKeychainArgument }) {
  function available() {
    if (platform === 'darwin' && isMockKeychain()) return false;
    return !!safeStorage?.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  }
  function requireAvailable() {
    if (platform === 'darwin' && isMockKeychain()) throw new Error(RESTART_MESSAGE);
    if (!available()) throw new Error('Secure credential storage is unavailable. Unlock your system keychain and retry.');
  }
  function decrypt(settings) {
    if (settings.requiresTokenReset) throw new Error('Rotate the previously mock-encrypted client token in Server Terminal, then enter the new token to reconnect.');
    requireAvailable();
    return safeStorage.decryptString(Buffer.from(settings.encryptedToken, 'base64'));
  }
  function encrypt(token) {
    requireAvailable();
    return safeStorage.encryptString(token).toString('base64');
  }
  function upgrade(settings) {
    if (settings.version !== 1) return settings;
    // Every previous macOS build enabled Chromium's public mock key. Do not
    // recover and silently keep using an exposed credential under a new key.
    return { ...settings, version: 2, credentialProtection: 'os',
      ...(platform === 'darwin' ? { encryptedToken: '', enabled: false, requiresTokenReset: true } : {}) };
  }
  return { available, requireAvailable, decrypt, encrypt, upgrade };
}
module.exports = { createCredentialStorage, hasMockKeychainArgument, serverSyncUsesOsKeychain, requestOsKeychain, RESTART_MESSAGE };
