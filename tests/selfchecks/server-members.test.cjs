'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const { createClientStore } = require('../../src/server-terminal/clients');
const { createSyncServer } = require('../../src/server-terminal/server');
const { createRemote } = require('../../src/main/server-sync/remote');
const { createServerSyncService } = require('../../src/main/server-sync/service');

async function fixture(t) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-members-')));
  const root = path.join(temp, 'server'), store = createClientStore(root); await store.init();
  const manager = await store.add('manager', 'Manager'), user = await store.add('user', 'User');
  const server = createSyncServer({ root });
  t.after(async () => { server.closeAllConnections(); if (server.listening) await new Promise(resolve => server.close(resolve)); await fs.rm(temp, { recursive: true, force: true }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  const remote = credential => createRemote({ url, clientId: credential.id, token: credential.token });
  await store.permission(manager.id, 'members:manage', true);
  const admin = remote(manager);
  return { temp, root, store, manager, user, url, remote, admin,
    member: async id => (await admin.members()).members.find(member => member.id === id),
    raw: async input => fetch(new URL('v1/members', url), { method: 'POST', headers: { Authorization: `Bearer ${manager.token}` }, body: JSON.stringify(input) }) };
}
const denied = code => error => error.statusCode === code;

test('only explicitly authorized clients can list or manage server members; responses never expose stored credentials', async t => {
  const f = await fixture(t), remote = f.remote(f.user);
  assert.equal((await remote.status()).capabilities.memberManagement, 1);
  await assert.rejects(remote.members(), denied(403));
  await f.store.permission(f.user.id, 'projects:read-all', true);
  await assert.rejects(remote.members(), denied(403));
  await assert.rejects(remote.manageMember({ action: 'add', id: 'intruder', name: 'Intruder', permissions: [] }), denied(403));
  const list = await f.admin.members(); assert.equal(list.members.length, 2); assert.equal(list.currentClientId, f.manager.id);
  const text = JSON.stringify(list);
  assert.ok(!text.includes('tokenHash')); assert.ok(!text.includes(f.manager.token)); assert.ok(!text.includes(f.user.token));
  for (const member of list.members) assert.deepEqual(Object.keys(member).sort(), ['createdAt', 'enabled', 'id', 'name', 'permissions', 'revision']);
});

test('an authorized manager creates accounts and delegates project or member access with a one-time token', async t => {
  const f = await fixture(t);
  const result = await f.admin.manageMember({ action: 'add', id: 'new-user', name: 'New lab user', permissions: ['projects:read-all', 'members:manage'] });
  assert.match(result.credential.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(result.member.name, 'New lab user');
  const joined = f.remote(result.credential);
  assert.equal((await joined.status()).clientId, 'new-user');
  assert.equal((await joined.members()).members.length, 3);
  assert.equal((await fs.stat(await f.store.folder('new-user'))).isDirectory(), true);
  assert.ok(!JSON.stringify(await f.admin.members()).includes(result.credential.token));
  assert.ok(!JSON.stringify(await f.store.load()).includes(result.credential.token));
  await assert.rejects(f.admin.manageMember({ action: 'add', id: 'new-user', name: 'Duplicate', permissions: [] }), denied(409));
});

test('member edits validate fields and permissions and reject stale changes without losing newer access', async t => {
  const f = await fixture(t), original = await f.member('user');
  const changed = await f.admin.manageMember({ action: 'update', id: 'user', revision: original.revision, name: '<script>New name</script>', permissions: ['projects:read-all'] });
  assert.equal(changed.member.name, '<script>New name</script>');
  await assert.rejects(f.admin.manageMember({ action: 'update', id: 'user', revision: original.revision, name: 'Stale name', permissions: [] }), denied(409));
  const before = JSON.stringify(await f.store.load());
  for (const input of [
    { action: 'update', id: 'user', revision: changed.member.revision, name: 'User', permissions: ['root'] },
    { action: 'update', id: 'user', revision: changed.member.revision, name: 'User', permissions: [], tokenHash: 'forged' },
    { action: 'add', id: '../escape', name: 'Escape', permissions: [] },
    { action: 'add', id: 'invalid', name: '', permissions: [] }
  ]) assert.equal((await f.raw(input)).status, 400);
  assert.equal(JSON.stringify(await f.store.load()), before);
});

test('rotating, revoking and re-enabling access retains files and invalidates old tokens', async t => {
  const f = await fixture(t), folder = await f.store.folder('user');
  await fs.writeFile(path.join(folder, 'data.txt'), 'keep');
  const original = await f.member('user');
  const rotated = await f.admin.manageMember({ action: 'rotate', id: 'user', revision: original.revision });
  assert.notEqual(rotated.member.revision, original.revision);
  await assert.rejects(f.remote(f.user).status(), denied(401));
  await assert.rejects(f.admin.manageMember({ action: 'rotate', id: 'user', revision: original.revision }), denied(409));
  assert.equal((await f.remote(rotated.credential).status()).clientId, 'user');
  const revoked = await f.admin.manageMember({ action: 'revoke', id: 'user', revision: rotated.member.revision });
  assert.equal(revoked.member.enabled, false);
  await assert.rejects(f.remote(rotated.credential).status(), denied(401));
  assert.equal(await fs.readFile(path.join(folder, 'data.txt'), 'utf8'), 'keep');
  const restored = await f.admin.manageMember({ action: 'rotate', id: 'user', revision: revoked.member.revision });
  assert.equal(restored.member.enabled, true);
  assert.equal((await f.remote(restored.credential).manifest()).files.length, 1);
});

test('a manager cannot revoke their current connection, rotate its token or remove their own management access', async t => {
  const f = await fixture(t), self = await f.member('manager');
  for (const action of ['rotate', 'revoke']) await assert.rejects(f.admin.manageMember({ action, id: self.id, revision: self.revision }), denied(403));
  await assert.rejects(f.admin.manageMember({ action: 'update', id: self.id, revision: self.revision, name: 'Manager', permissions: [] }), denied(403));
  const edited = await f.admin.manageMember({ action: 'update', id: self.id, revision: self.revision, name: 'Renamed manager', permissions: ['members:manage', 'projects:read-all'] });
  assert.equal(edited.member.name, 'Renamed manager');
});

test('permission removed while a request body is uploading is checked again under the administration lock', { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const request = http.request(new URL('v1/members', f.url), { method: 'POST', headers: { Authorization: `Bearer ${f.manager.token}` } });
  request.on('error', () => {});
  const response = new Promise((resolve, reject) => { request.once('error', reject); request.once('response', result => { result.resume(); resolve(result.statusCode); }); });
  request.write('{"action":"add",');
  await f.store.permission(f.manager.id, 'members:manage', false);
  request.end('"id":"must-not-exist","name":"No","permissions":[]}');
  assert.equal(await response, 403);
  assert.ok(!(await f.store.load()).clients.some(member => member.id === 'must-not-exist'));
  await assert.rejects(f.admin.members(), denied(403));
});

test('the host and owning-plugin bridge expose member actions without leaking saved or issued tokens in status', async t => {
  const f = await fixture(t), local = path.join(f.temp, 'local'); await fs.mkdir(local);
  const service = createServerSyncService({ directory: path.join(f.temp, 'profile'), pickFolder: async () => local,
    safeStorage: { isEncryptionAvailable: () => true, encryptString: text => Buffer.from(`test:${text}`), decryptString: bytes => bytes.toString().slice(5) } });
  t.after(() => service.stop()); await service.ready; await service.call('server-sync', 'chooseFolder');
  await service.call('server-sync', 'configure', { url: f.url, clientId: f.manager.id, token: f.manager.token, localFolder: local, intervalSeconds: 30 });
  assert.equal((await service.call('server-sync', 'access')).canManageMembers, true);
  const { SERVER_SYNC_VERBS } = await import(pathToFileURL(path.resolve(__dirname, '../../src/renderer/app/plugin-bridge/server-sync-verbs.js')));
  const api = { serverSync: async payload => ({ ok: true, result: await service.call(payload.pluginId, payload.action, payload.params) }) };
  const context = { plugin: { id: 'server-sync', enabled: true }, api };
  const issued = await SERVER_SYNC_VERBS['serverSync.memberCreate'].handler({ id: 'bridge-user', name: 'Bridge user', permissions: [] }, context);
  assert.equal(issued.credential.id, 'bridge-user');
  const status = JSON.stringify(await service.call('server-sync', 'status'));
  assert.ok(!status.includes(issued.credential.token)); assert.ok(!status.includes(f.manager.token));
  await assert.rejects(SERVER_SYNC_VERBS['serverSync.members'].handler({}, { ...context, plugin: { id: 'other' } }), /Enable the Server Sync plugin/);
  await f.store.permission('manager', 'members:manage', false);
  assert.equal((await service.call('server-sync', 'access')).canManageMembers, false);
  await assert.rejects(service.call('server-sync', 'members'), /not authorized/);
});
