'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

test('a status poll during conflict resolution cannot retain the obsolete conflict controls', { skip: !require('node:fs').existsSync(require('node:path').resolve(__dirname, '../../plugins/server-sync')) && 'plugins/server-sync is not checked out' }, async () => {
  const listeners = new Map(), contents = [];
  const project = { key: 'shared-key', projectId: 'p1', ownerId: 'owner', collaborative: true, canEdit: true, owner: { id: 'owner', name: 'Member' } };
  const conflict = { key: project.key, state: 'conflict' };
  const status = { configured: true, nativeProjectViewingSupported: true, settings: { url: 'http://localhost', clientId: 'editor' }, collaboration: conflict };
  const ui = { module: 'notebook', selection: { projectId: 'p1', entryId: 'n1' }, search: '', workspaceRevision: 1, activeView: 'biology-notebook-view' };
  // The plugin learns the active checkout after its first catalog read, as with a recovered workspace.
  let catalogRead = false, resolveRequest;
  const hikari = {
    on: (event, handler) => listeners.set(event, handler),
    async call(verb, value) {
      if (verb === 'serverSync.status') return structuredClone(status);
      if (verb === 'app.readModuleContext') return structuredClone(ui);
      if (verb === 'serverSync.workspaceContext') return { projectIds: ['p1'], context: catalogRead ? { ...project, readOnly: false } : null };
      if (verb === 'serverSync.projectCatalog') { catalogRead = true; return { currentClientId: 'editor', projects: [project] }; }
      if (verb === 'app.setModuleContent') { contents.push(structuredClone(value)); return { mounted: true }; }
      if (verb === 'serverSync.projectResolve') return new Promise(resolve => { resolveRequest = resolve; });
      throw new Error(`Unexpected API: ${verb}`);
    }
  };
  const window = { HikariPlugin: { hikari } };
  const context = vm.createContext({ window, document: { getElementById: () => null }, crypto: { randomUUID: () => 'form' }, structuredClone });
  const directory = path.resolve(__dirname, '../../plugins/server-sync');
  vm.runInContext(fs.readFileSync(path.join(directory, 'native-messages.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(directory, 'native-projects.js'), 'utf8'), context);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 10 && !contents.length; i++) await settle();
  assert.equal(JSON.stringify(contents.findLast(value=>value.module==='notebook')).includes('keepLocal'), true);
  listeners.get('app.moduleAction')({ module: 'notebook', id: 'keepLocal' });
  for (let i = 0; i < 10 && !resolveRequest; i++) await settle();
  assert.equal(typeof resolveRequest, 'function');
  // Replace the status object while the server operation awaits IO.
  window.ServerNativeProjects.update(structuredClone(status));
  resolveRequest({ key: project.key, state: 'synced' });
  for (let i = 0; i < 10; i++) await settle();
  assert.equal(contents.findLast(value=>value.module==='notebook').panel, null);
  assert.equal(JSON.stringify(contents.findLast(value=>value.module==='notebook')).includes('keepLocal'), false);
});
