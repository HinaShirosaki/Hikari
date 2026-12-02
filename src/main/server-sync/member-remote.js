'use strict';

const { PERMISSIONS, clientId } = require('../../server-terminal/members');

function validateMember(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid server member.');
  clientId(value.id);
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 160 || typeof value.enabled !== 'boolean'
    || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))
    || !/^[a-f0-9]{64}$/.test(value.revision || '') || !Array.isArray(value.permissions)
    || value.permissions.length > PERMISSIONS.length || value.permissions.some(item => !PERMISSIONS.includes(item))
    || new Set(value.permissions).size !== value.permissions.length) throw new Error('Invalid server member.');
  return { id: value.id, name: value.name, enabled: value.enabled, createdAt: value.createdAt,
    permissions: value.permissions, revision: value.revision };
}
function createMemberRemote(request, expectedClientId) {
  return {
    async members() {
      const result = await request('v1/members');
      if (result.protocol !== 1 || !Array.isArray(result.members) || result.members.length > 20000) throw new Error('Invalid member list.');
      clientId(result.currentClientId);
      if (result.currentClientId !== expectedClientId) throw new Error('Server member identity mismatch.');
      const members = result.members.map(validateMember);
      if (new Set(members.map(member => member.id)).size !== members.length || !members.some(member => member.id === result.currentClientId)) throw new Error('Invalid member list.');
      return { protocol: 1, currentClientId: result.currentClientId, members };
    },
    async manageMember(input) {
      const result = await request('v1/members', { method: 'POST', body: JSON.stringify(input), headers: { 'Content-Type': 'application/json' } });
      if (result.protocol !== 1) throw new Error('Invalid member change response.');
      const member = validateMember(result.member);
      if (member.id !== input.id) throw new Error('Server member identity mismatch.');
      const response = { protocol: 1, member };
      if (['add', 'rotate'].includes(input.action)) {
        if (result.credential?.id !== member.id || !/^[A-Za-z0-9_-]{32,128}$/.test(result.credential?.token || '')) throw new Error('Invalid issued credential.');
        response.credential = { id: member.id, token: result.credential.token };
      }
      return response;
    }
  };
}
module.exports = { createMemberRemote };
