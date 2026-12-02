'use strict';
function createProjectCollaborationRemote(request) {
  function key(value) { if (!/^[a-f0-9]{64}$/.test(value || '')) throw new Error('Invalid project key.'); return value; }
  function sharing(value, projectKey) {
    if (value.protocol !== 1 || value.key !== projectKey || !/^[a-f0-9]{64}$/.test(value.revision || '')
      || !Array.isArray(value.members) || value.members.length > 1000 || value.members.some(member => !/^[a-z0-9][a-z0-9-]{0,63}$/.test(member.id || '')
        || typeof member.name !== 'string' || member.name.length > 160 || typeof member.enabled !== 'boolean')) throw new Error('Invalid project sharing response.');
    return value;
  }
  return {
    async projectSharing(projectKey) { return sharing(await request(`v1/projects/sharing?key=${key(projectKey)}`), projectKey); },
    async shareProject(input) { return sharing(await request('v1/projects/sharing', { method: 'POST', body: JSON.stringify({ ...input, key: key(input.key) }), headers: { 'Content-Type': 'application/json' } }), input.key); },
    async editProject(projectKey, publication, revision, prepare = false) {
      const result = await request('v1/projects/edit', { method: 'POST', body: JSON.stringify({ ...publication, key: key(projectKey), baseRevision: revision, prepare }), headers: { 'Content-Type': 'application/json' } });
      if (result.protocol !== 1 || (prepare ? !Array.isArray(result.missing) || result.missing.some(digest => !/^[a-f0-9]{64}$/.test(digest))
        : result.project?.key !== projectKey || !/^[a-f0-9]{64}$/.test(result.project?.revision || ''))) throw new Error('Invalid shared project response.');
      return result;
    },
    async uploadSharedProjectFile(projectKey, digest, bytes) {
      const { hash } = require('../../server-terminal/files');
      const result = await request(`v1/projects/blob?key=${key(projectKey)}&hash=${encodeURIComponent(digest)}`, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'application/octet-stream' } });
      if (result.hash !== hash(bytes) || result.size !== bytes.length) throw new Error('Shared project upload was not confirmed.');
    }
  };
}
module.exports = { createProjectCollaborationRemote };
