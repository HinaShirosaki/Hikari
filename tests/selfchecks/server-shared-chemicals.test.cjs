'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const { createSyncServer } = require('../../src/server-terminal/server');
const { createClientStore } = require('../../src/server-terminal/clients');
const { createChemicalStore } = require('../../src/server-terminal/chemicals');
const { createRemote } = require('../../src/main/server-sync/remote');
const { syncSharedChemicals } = require('../../src/main/server-sync/chemical-sync');
const { syncSqliteBundleFromSnapshot } = require('../../src/main/storage');
const { readSqliteBundleIndex } = require('../../src/main/storage/storage-sql-read');
const { hash } = require('../../src/server-terminal/files');

const chemical = (id = 'ethanol', extra = {}) => ({ id, name: 'Ethanol', casNumber: '64-17-5', location: 'Stockroom',
  vendor: 'Vendor A', amountInStock: '5', updatedAt: '2026-11-23T12:00:00.000Z', ...extra });
async function fixture(t) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-shared-chemicals-')));
  const root = path.join(temp, 'server');
  const store = createClientStore(root); await store.init();
  const a = await store.add('user-a'), b = await store.add('user-b'), c = await store.add('user-c');
  const server = createSyncServer({ root });
  t.after(async () => { server.closeAllConnections(); if (server.listening) await new Promise(resolve => server.close(resolve)); await fs.rm(temp, { recursive: true, force: true }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  const { installChemicalServerSync } = await import(pathToFileURL(path.resolve(__dirname, '../../src/renderer/app/chemical-server-sync.js')));
  async function replica(client, records = []) {
    const local = path.join(temp, client.id); await fs.mkdir(local);
    const state = { settings: { storagePath: local, inventoryLocations: ['Stockroom'] }, samples: [],
      labInventory: { chemicals: structuredClone(records), blocks: [], locationCodeMap: {}, locationCodeNextByLocation: {}, lastLocationNumber: 0 } };
    let listener, reply, ready = true, editing = false, beforeApply = null, renders = 0;
    const api = {
      onServerChemicalSync: handler => { listener = handler; return () => {}; },
      respondToServerChemicalSync: async value => reply(value),
      syncSqliteBundle: async input => {
        await syncSqliteBundleFromSnapshot({ sqlitePath: path.join(local, 'hikari-chemicals.index.sqlite'), snapshot: input.snapshot });
        return { ok: true };
      }
    };
    installChemicalServerSync({ state, api, isReady: () => ready, isEditing: () => editing, persist: async () => {
      await fs.writeFile(path.join(local, 'state.json'), JSON.stringify(state)); return { ok: true };
    }, render: () => { renders++; } });
    const bridge = { request: (stage, payload) => new Promise((resolve, reject) => {
      reply = value => value.error ? reject(new Error(value.error)) : resolve(value.result);
      if (stage === 'apply' && beforeApply) { const edit = beforeApply; beforeApply = null; edit(); }
      Promise.resolve(listener({ id: 'request', stage, ...payload })).catch(reject);
    }) };
    const remote = createRemote({ url, token: client.token, clientId: client.id });
    const checkpointFile = path.join(local, 'checkpoint.json');
    return { state, local, remote, bridge, checkpointFile,
      setReady: value => { ready = value; }, beforeApply: edit => { beforeApply = edit; }, renders: () => renders,
      setEditing: value => { editing = value; },
      sync: () => syncSharedChemicals({ remote, bridge, checkpointFile, serverUrl: url, clientId: client.id }) };
  }
  return { temp, root, store, a, b, c, url, replica };
}

test('different users share chemical records and live SQLite inventory while file folders stay private', async t => {
  const f = await fixture(t), a = await f.replica(f.a, [chemical()]), b = await f.replica(f.b);
  assert.equal((await a.sync()).uploaded, 1);
  const result = await b.sync();
  assert.equal(result.records, 1); assert.equal(result.downloaded, 1);
  assert.equal(b.state.labInventory.chemicals[0].name, 'Ethanol'); assert.equal(b.renders(), 1);
  const saved = await readSqliteBundleIndex(path.join(b.local, 'hikari-chemicals.index.sqlite'));
  assert.equal(saved.inventoryChemicals[0].casNumber, '64-17-5');
  await a.remote.upload('private.txt', Buffer.from('A only'), null);
  assert.deepEqual((await b.remote.manifest()).files, []);
  assert.equal((await createChemicalStore(f.root).load()).entries.length, 1);
});

test('concurrent edits to different fields combine; same-field conflicts preserve proposals in server archives', async t => {
  const f = await fixture(t), a = await f.replica(f.a, [chemical()]), b = await f.replica(f.b);
  await a.sync(); await b.sync();
  a.state.labInventory.chemicals[0].amountInStock = '4';
  b.state.labInventory.chemicals[0].vendor = 'Vendor B';
  await a.sync(); assert.equal((await b.sync()).conflicts, 0); await a.sync();
  assert.equal(a.state.labInventory.chemicals[0].vendor, 'Vendor B');
  assert.equal(b.state.labInventory.chemicals[0].amountInStock, '4');
  a.state.labInventory.chemicals[0].amountInStock = '3';
  b.state.labInventory.chemicals[0].amountInStock = '2';
  await a.sync(); const conflict = await b.sync();
  assert.equal(conflict.conflicts, 1); assert.equal(b.state.labInventory.chemicals[0].amountInStock, '3');
  const archives = await createChemicalStore(f.root).conflicts(); assert.equal(archives.length, 1);
  const proposal = JSON.parse(await fs.readFile(path.join(f.root, 'shared', 'chemical-conflicts', archives[0]), 'utf8'));
  assert.equal(proposal.proposed.amountInStock, '2'); assert.deepEqual(proposal.fields, ['amountInStock']);
  assert.equal((await b.sync()).conflicts, 0);
});

test('chemical deletion reaches all users and stale first-time clients cannot resurrect it', async t => {
  const f = await fixture(t), a = await f.replica(f.a, [chemical()]), b = await f.replica(f.b);
  await a.sync(); await b.sync();
  b.state.samples = [{ id: 'sample', chemicalLinks: ['ethanol', 'other'] }];
  a.state.labInventory.chemicals = []; await a.sync(); await b.sync();
  assert.deepEqual(b.state.labInventory.chemicals, []); assert.deepEqual(b.state.samples[0].chemicalLinks, ['other']);
  const stale = await f.replica(f.c, [chemical()]); const result = await stale.sync();
  assert.equal(result.conflicts, 1); assert.deepEqual(stale.state.labInventory.chemicals, []);
  const shared = await createChemicalStore(f.root).load(); assert.equal(shared.entries[0].value, null);
});

test('local edits during an exchange survive and publish on the next interval', async t => {
  const f = await fixture(t), a = await f.replica(f.a, [chemical()]), b = await f.replica(f.b);
  await a.sync(); await b.sync();
  a.state.labInventory.chemicals[0].vendor = 'New server vendor'; await a.sync();
  b.beforeApply(() => { b.state.labInventory.chemicals[0].amountInStock = 'in-flight local edit'; });
  await b.sync();
  assert.equal(b.state.labInventory.chemicals[0].amountInStock, 'in-flight local edit');
  assert.equal(b.state.labInventory.chemicals[0].vendor, 'New server vendor');
  await b.sync(); await a.sync();
  assert.equal(a.state.labInventory.chemicals[0].amountInStock, 'in-flight local edit');
});

test('shared location maps converge when users start with conflicting local location letters', async t => {
  const f = await fixture(t), a = await f.replica(f.a, [chemical('ethanol', { locationCode: 'A1' })]),
    b = await f.replica(f.b, [chemical('other', { name: 'Methanol', casNumber: '67-56-1', location: 'Freezer', locationCode: 'A2' })]);
  await a.sync(); await b.sync(); await a.sync();
  assert.deepEqual(JSON.parse(JSON.stringify(a.state.labInventory.locationCodeMap)), { stockroom: 'A', freezer: 'B' });
  const sorted = records => [...records].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(sorted(a.state.labInventory.chemicals), sorted(b.state.labInventory.chemicals));
  assert.ok(b.state.settings.inventoryLocations.includes('Freezer'));
});

test('unhydrated workspaces are skipped and a workspace change rejects the old response without checkpointing', async t => {
  const f = await fixture(t), a = await f.replica(f.a, [chemical()]);
  a.setReady(false); assert.equal((await a.sync()).state, 'waiting');
  assert.deepEqual((await createChemicalStore(f.root).load()).entries, []);
  a.setReady(true);
  a.beforeApply(() => { a.state.settings.storagePath = path.join(f.temp, 'new-workspace'); });
  await assert.rejects(a.sync(), /workspace changed/);
  await assert.rejects(fs.readFile(a.checkpointFile), { code: 'ENOENT' });
});

test('chemical API validates batches atomically and revoked clients lose shared access', async t => {
  const f = await fixture(t), a = await f.replica(f.a);
  const model = await import('../../src/server-terminal/chemical-records.mjs');
  const change = { id: 'ethanol', base: null, baseHash: null, value: chemical() };
  await assert.rejects(a.remote.chemicals([change, { ...change, id: 'broken', value: { id: 'broken' } }]), /HTTP 400/);
  assert.deepEqual((await createChemicalStore(f.root).load()).entries, []);
  await a.remote.chemicals([change]);
  await assert.rejects(a.remote.chemicals([{ ...change, base: chemical(), baseHash: hash(model.canonical(chemical())) + 'wrong' }]), /HTTP 400/);
  await f.store.revoke(f.a.id);
  await assert.rejects(a.remote.chemicals([]), /invalid or revoked/);
});

test('same-field edits during a response retain their old base and are archived on retry', async t => {
  const f = await fixture(t), a = await f.replica(f.a, [chemical()]), b = await f.replica(f.b);
  await a.sync(); await b.sync();
  a.state.labInventory.chemicals[0].amountInStock = 'remote change'; await a.sync();
  b.beforeApply(() => { b.state.labInventory.chemicals[0].amountInStock = 'local concurrent change'; });
  assert.equal((await b.sync()).pendingConflicts, 1);
  assert.equal(b.state.labInventory.chemicals[0].amountInStock, 'local concurrent change');
  assert.equal((await b.sync()).conflicts, 1);
  assert.equal(b.state.labInventory.chemicals[0].amountInStock, 'remote change');
  const names = await createChemicalStore(f.root).conflicts();
  const archive = JSON.parse(await fs.readFile(path.join(f.root, 'shared', 'chemical-conflicts', names[0]), 'utf8'));
  assert.equal(archive.proposed.amountInStock, 'local concurrent change');
});

test('an open chemical editor defers capture or response application without advancing its base', async t => {
  const f = await fixture(t), a = await f.replica(f.a, [chemical()]);
  a.setEditing(true); assert.match((await a.sync()).reason, /Finish editing/);
  a.setEditing(false); a.beforeApply(() => a.setEditing(true));
  await assert.rejects(a.sync(), /Finish editing/);
  await assert.rejects(fs.readFile(a.checkpointFile), { code: 'ENOENT' });
  a.setEditing(false); assert.equal((await a.sync()).state, 'synced');
});

test('the user-selected timer repeats shared Chemicals sync alongside private folder sync', async t => {
  const { createServerSyncService } = require('../../src/main/server-sync/service');
  const f = await fixture(t), a = await f.replica(f.a, [chemical()]);
  const folder = path.join(f.temp, 'files'); await fs.mkdir(folder);
  const timers = new Map(); let nextId = 0;
  const service = createServerSyncService({ directory: path.join(f.temp, 'profile'), chemicalBridge: a.bridge,
    pickFolder: async () => folder, safeStorage: { isEncryptionAvailable: () => true,
      encryptString: value => Buffer.from(value), decryptString: value => value.toString() },
    setTimer: (callback, delay) => { const id = ++nextId; timers.set(id, { callback, delay }); return id; },
    clearTimer: id => timers.delete(id) });
  t.after(() => service.stop()); await service.ready;
  const idle = async () => {
    for (let i = 0; i < 200; i++) {
      const status = await service.call('server-sync', 'status');
      if (!status.running) return status;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('Timed sync did not finish.');
  };
  await service.call('server-sync', 'chooseFolder');
  await service.call('server-sync', 'configure', { url: f.url, clientId: f.a.id, token: f.a.token, localFolder: folder, intervalSeconds: 45 });
  assert.equal((await idle()).chemicals.state, 'synced');
  const [id, timer] = [...timers][0]; assert.equal(timer.delay, 45000);
  a.state.labInventory.chemicals[0].amountInStock = 'after scheduled run';
  timers.delete(id); timer.callback();
  const status = await idle(); assert.equal(status.chemicals.uploaded, 1);
  const shared = await createChemicalStore(f.root).load();
  assert.equal(shared.entries[0].value.amountInStock, 'after scheduled run');
});

test('a server restored from a backup gets confirmed edits back instead of reverting them on the client', async t => {
  const f = await fixture(t), a = await f.replica(f.a, [chemical()]), b = await f.replica(f.b);
  await a.sync(); await b.sync();
  const shared = path.join(f.root, 'shared'), backup = path.join(f.temp, 'backup');
  await fs.cp(shared, backup, { recursive: true });
  a.state.labInventory.chemicals[0] = { ...a.state.labInventory.chemicals[0], amountInStock: '1' };
  await a.sync(); await b.sync();
  await fs.rm(shared, { recursive: true }); await fs.cp(backup, shared, { recursive: true });
  // Another user's change to a different record after the restore survives.
  // Whichever client syncs first restores what it had confirmed.
  b.state.labInventory.chemicals.push(chemical('acetone', { name: 'Acetone', casNumber: '67-64-1' }));
  assert.equal((await b.sync()).restored, 1);
  assert.equal(b.state.labInventory.chemicals.find(item => item.id === 'ethanol').amountInStock, '1');
  const recovered = await a.sync();
  assert.equal(recovered.restored, 0); assert.equal(recovered.records, 2);
  assert.equal(a.state.labInventory.chemicals.find(item => item.id === 'ethanol').amountInStock, '1');
  const server = new Map((await createChemicalStore(f.root).load()).entries.map(entry => [entry.id, entry.value]));
  assert.equal(server.get('ethanol').amountInStock, '1'); assert.equal(server.get('acetone').name, 'Acetone');
});

test('a wiped server root is repopulated from clients that had synced with it', async t => {
  const f = await fixture(t), a = await f.replica(f.a, [chemical()]);
  await a.sync();
  await fs.rm(path.join(f.root, 'shared'), { recursive: true });
  assert.equal((await a.sync()).restored, 1);
  assert.equal((await createChemicalStore(f.root).load()).entries[0].value.amountInStock, '5');
  assert.equal(a.state.labInventory.chemicals.length, 1);
});
