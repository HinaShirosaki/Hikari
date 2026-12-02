'use strict';

const { randomBytes } = require('node:crypto');
const { hash } = require('./files');

const PERMISSIONS = Object.freeze(['projects:read-all', 'members:manage', 'projects:share']);
const failure = (message, statusCode) => Object.assign(new Error(message), { statusCode });
function clientId(id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) throw new Error('Client id must use 1–64 lower-case letters, digits or hyphens.');
  return id;
}
function memberName(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 160) throw new Error('Client name needs 1–160 characters.');
  return name.trim();
}
function permissions(value) {
  if (!Array.isArray(value) || value.length > PERMISSIONS.length || value.some(item => !PERMISSIONS.includes(item))
    || new Set(value).size !== value.length) throw new Error('Invalid member permissions.');
  return [...value].sort();
}
function publicMember(client) {
  const value = { id: client.id, name: client.name, enabled: client.enabled, createdAt: client.createdAt,
    permissions: (client.permissions || []).filter(item => PERMISSIONS.includes(item)).sort() };
  return { ...value, revision: hash(JSON.stringify({ ...value, tokenHash: client.tokenHash })) };
}
function requireManager(actor) {
  if (!actor) throw failure('Client access was revoked.', 401);
  if (!actor.permissions?.includes('members:manage')) throw failure('Not authorized to manage members.', 403);
}
function memberList(registry, actor) {
  requireManager(actor);
  return { protocol: 1, currentClientId: actor.id, members: registry.clients.map(publicMember) };
}
async function manageMember(registry, actor, input, add) {
  requireManager(actor);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid member change.');
  const { action, id } = input;
  clientId(id);
  const fields = { add: ['name', 'permissions'], update: ['name', 'permissions', 'revision'], rotate: ['revision'], revoke: ['revision'] }[action];
  if (!fields || Object.keys(input).some(key => !['action', 'id', ...fields].includes(key))) throw new Error('Invalid member change.');
  let credential, member = registry.clients.find(client => client.id === id);
  if (action === 'add') {
    const name = memberName(input.name), access = permissions(input.permissions);
    if (member) throw failure('Client already exists.', 409);
    credential = await add(id, name);
    member = registry.clients.find(client => client.id === id);
    member.permissions = access;
  } else {
    if (!member) throw failure('Unknown member.', 404);
    if (input.revision !== publicMember(member).revision) throw failure('Member changed. Refresh Members and retry.', 409);
    if (action === 'update') {
      const name = memberName(input.name), access = permissions(input.permissions);
      if (id === actor.id && !access.includes('members:manage')) throw failure('You cannot remove your own member-management access.', 403);
      member.name = name; member.permissions = access;
    } else {
      if (id === actor.id) throw failure('Use the server CLI to rotate or revoke your own connection.', 403);
      if (action === 'revoke') member.enabled = false;
      else {
        const token = randomBytes(32).toString('base64url');
        member.tokenHash = hash(token); member.enabled = true; credential = { id, token };
      }
    }
  }
  return { protocol: 1, member: publicMember(member), ...(credential ? { credential } : {}) };
}
module.exports = { PERMISSIONS, clientId, memberName, publicMember, memberList, manageMember };
