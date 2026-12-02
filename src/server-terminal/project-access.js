'use strict';
const { hash } = require('./files');
const { clientId } = require('./members');
const SHARE_PROJECTS = 'projects:share';
const forbidden = () => Object.assign(new Error('Project sharing permission is required.'), { statusCode: 403 });
const canShare = (client, item) => client.id === item.ownerId || client.permissions?.includes(SHARE_PROJECTS) === true;
const canEdit = (client, item) => client.id === item.ownerId || item.collaborators?.includes(client.id) === true;
const canRead = (client, item) => canEdit(client, item) || client.permissions?.includes('projects:read-all') === true || canShare(client, item);
const sharingRevision = item => hash(JSON.stringify(item.collaborators || []));
function publicProject(client, item) {
  const { collaborators: _collaborators, ...publicItem } = item;
  return { ...publicItem, canShare: canShare(client, item), canEdit: canEdit(client, item),
    access: client.id === item.ownerId ? 'owner' : canEdit(client, item) ? 'editor' : 'viewer' };
}
function sharing(client, item, registry) {
  if (!canShare(client, item)) throw forbidden();
  return { protocol: 1, key: item.key, revision: sharingRevision(item), ownerId: item.ownerId,
    members: (item.collaborators || []).map(id => {
      const member = registry.clients.find(member => member.id === id);
      return { id, name: member?.name || id, enabled: member?.enabled === true };
    }) };
}
function sharingMembers(client, item, input, registry) {
  if (!canShare(client, item)) throw forbidden();
  if (!input || input.revision !== sharingRevision(item)) throw Object.assign(new Error('Project sharing changed. Refresh and retry.'), { statusCode: 409 });
  if (!Array.isArray(input.members) || input.members.length > 1000 || new Set(input.members).size !== input.members.length) throw new Error('Invalid project collaborators.');
  return input.members.map(id => {
    clientId(id);
    const member = registry.clients.find(member => member.id === id);
    if (id === item.ownerId || !member || (!member.enabled && !item.collaborators?.includes(id))) throw new Error('Choose an enabled account other than the project owner.');
    return id;
  }).sort();
}
module.exports = { SHARE_PROJECTS, canShare, canEdit, canRead, publicProject, sharing, sharingMembers };
