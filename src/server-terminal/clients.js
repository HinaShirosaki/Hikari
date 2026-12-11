'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { atomicJson, hash, rootDirectory } = require('./files');
const { withAdminLock } = require('./admin-lock');
const { PERMISSIONS, clientId, memberName, memberList, manageMember } = require('./members');

function createClientStore(root) {
  const config = path.join(root, 'clients.json');
  async function load() {
    await rootDirectory(root);
    const value = JSON.parse(await fs.readFile(config, 'utf8'));
    if (value.version !== 1 || !Array.isArray(value.clients)) throw new Error('Invalid server client registry.');
    return value;
  }
  async function update(edit) {
    return withAdminLock(root, async () => {
      const value = await load(); const result = await edit(value); await atomicJson(config, value); return result;
    });
  }
  function authenticated(value, token) {
    if (typeof token !== 'string' || token.length < 32 || token.length > 128) return null;
    const candidate = Buffer.from(hash(token), 'hex');
    return value.clients.find(client => client.enabled && /^[a-f0-9]{64}$/.test(client.tokenHash)
      && timingSafeEqual(candidate, Buffer.from(client.tokenHash, 'hex'))) || null;
  }
  async function add(value, id, name) {
    clientId(id); name = memberName(name);
    if (value.clients.some(client => client.id === id)) throw new Error('Client already exists. Use client token to rotate access.');
    const token = randomBytes(32).toString('base64url');
    await fs.mkdir(path.join(root, 'clients', id), { mode: 0o700 });
    value.clients.push({ id, name, tokenHash: hash(token), enabled: true, createdAt: new Date().toISOString() });
    return { id, token };
  }
  return {
    setup: ({ id, name }) => withAdminLock(root, async () => {
      let value;
      try { value = await load(); }
      catch (error) { if (error.code !== 'ENOENT') throw error; value = { version: 1, clients: [] }; }
      // An upgrade must not create an administrator or change existing access.
      if (!id && value.clients.length) return { created: false };
      id = id || 'admin';
      if (value.clients.some(client => client.id === id)) return { id, created: false };
      await fs.mkdir(path.join(root, 'clients'), { recursive: true, mode: 0o700 });
      const credential = await add(value, id, name || 'Server administrator');
      value.clients.at(-1).permissions = ['members:manage'];
      await atomicJson(config, value);
      return { ...credential, created: true };
    }),
    permission: (id, permission, allowed) => update(value => {
      if (!PERMISSIONS.includes(permission)) throw new Error(`Unknown permission. Use ${PERMISSIONS.join(' or ')}.`);
      const client = value.clients.find(client => client.id === clientId(id));
      if (!client) throw new Error('Unknown client.');
      client.permissions = [...new Set(client.permissions || [])].filter(value => value !== permission);
      if (allowed) client.permissions.push(permission);
      return { id, permissions: client.permissions };
    }),
    async members(token) {
      const value = await load();
      return memberList(value, authenticated(value, token));
    },
    manageMember: (token, input) => update(value => manageMember(value, authenticated(value, token), input, (id, name) => add(value, id, name))),
    async init() {
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      await rootDirectory(root);
      await fs.writeFile(config, JSON.stringify({ version: 1, clients: [] }) + '\n', { flag: 'wx', mode: 0o600 });
      await fs.mkdir(path.join(root, 'clients'), { mode: 0o700 });
    },
    load,
    add: (id, name = id) => update(value => add(value, id, name)),
    revoke: id => update(value => {
      const client = value.clients.find(client => client.id === clientId(id));
      if (!client) throw new Error('Unknown client.');
      client.enabled = false;
    }),
    rotate: id => update(value => {
      const client = value.clients.find(client => client.id === clientId(id));
      if (!client) throw new Error('Unknown client.');
      const token = randomBytes(32).toString('base64url');
      client.tokenHash = hash(token); client.enabled = true;
      return { id, token };
    }),
    async authenticate(token) {
      return authenticated(await load(), token);
    },
    async folder(id) {
      const absolute = path.join(root, 'clients', clientId(id));
      await rootDirectory(absolute);
      return absolute;
    }
  };
}

module.exports = { clientId, createClientStore };
