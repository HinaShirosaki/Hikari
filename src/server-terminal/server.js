'use strict';

const http = require('node:http');
const https = require('node:https');
const { MAX_FILE_BYTES, readFile, writeFile, manifest, relativePath } = require('./files');
const { createClientStore } = require('./clients');
const { createChemicalStore } = require('./chemicals');
const { createProjectStore } = require('./projects');
const { withAdminLock } = require('./admin-lock');
const { createWorkflowStore } = require('./workflows');
const { createWorkflowTemplateStore } = require('./workflow-template-store');
const { createNotebookStream } = require('./notebook-stream');

async function readBody(request, limit = MAX_FILE_BYTES) {
  if (Number(request.headers['content-length']) > limit) throw Object.assign(new Error('Request exceeds the sync limit.'), { statusCode: 413 });
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Request exceeds the sync limit.'), { statusCode: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function createSyncServer({ root, tls, log = () => {} }) {
  const clients = createClientStore(root);
  const chemicals = createChemicalStore(root);
  const projects = createProjectStore(root);
  const workflows = createWorkflowStore(projects, clients);
  const templates = createWorkflowTemplateStore(root);
  const notebook = createNotebookStream(projects);
  const queues = new Map();
  const run = (id, operation) => {
    const pending = (queues.get(id) || Promise.resolve()).then(operation);
    const tail = pending.catch(() => {});
    queues.set(id, tail);
    void tail.finally(() => { if (queues.get(id) === tail) queues.delete(id); });
    return pending;
  };
  function json(response, status, body) {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(JSON.stringify(body));
  }
  async function handle(request, response) {
    try {
      const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.authorization || '')?.[1];
      const client = await clients.authenticate(token);
      if (!client) return json(response, 401, { error: 'Invalid or revoked client token.' });
      const url = new URL(request.url, 'http://sync.local');
      const currentClient = async () => {
        const current = await clients.authenticate(token);
        if (!current) throw Object.assign(new Error('Client access was revoked.'), { statusCode: 401 });
        return current;
      };
      if (request.method === 'GET' && url.pathname === '/v1/status') {
        return json(response, 200, { protocol: 1, clientId: client.id, name: client.name,
          permissions: client.permissions || [], capabilities: { sharedChemicals: 1, sharedWorkflowTemplates: 1, notebookStreaming: 1, projectViewing: 1, memberManagement: 1, projectCollaboration: 1, workflowCollaboration: 1 } });
      }
      if (request.method === 'GET' && ['/v1/notebook', '/v1/notebook/page', '/v1/notebook/assets'].includes(url.pathname)) {
        const method = url.pathname.endsWith('/page') ? 'page' : url.pathname.endsWith('/assets') ? 'assets' : 'list';
        return json(response, 200, await run('shared:projects', async () => notebook[method](await currentClient(), url.searchParams)));
      }
      if (request.method === 'POST' && url.pathname === '/v1/workflow-templates/sync') {
        const payload = JSON.parse((await readBody(request, 8 * 1024 * 1024)).toString('utf8'));
        return json(response, 200, await run('shared:workflow-templates', () => withAdminLock(root, async () =>
          templates.exchange(await currentClient(), payload, (await clients.load()).clients))));
      }
      if (request.method === 'GET' && ['/v1/workflows', '/v1/workflows/view'].includes(url.pathname)) {
        return json(response, 200, await run('shared:projects', async () => {
          const actor = await currentClient(), key = url.searchParams.get('projectKey');
          return url.pathname === '/v1/workflows' ? workflows.list(actor, key) : workflows.view(actor, key, url.searchParams.get('workflowId'));
        }));
      }
      if (request.method === 'POST' && url.pathname === '/v1/workflows/change') {
        const payload = JSON.parse((await readBody(request, 1024 * 1024)).toString('utf8'));
        return json(response, 200, await run('shared:projects', () => withAdminLock(root, async () => workflows.change(await currentClient(), payload))));
      }
      if (request.method === 'GET' && url.pathname === '/v1/projects/sharing') {
        return json(response, 200, await run('shared:projects', async () => projects.sharing(await currentClient(), url.searchParams.get('key'), await clients.load())));
      }
      if (request.method === 'POST' && ['/v1/projects/sharing', '/v1/projects/edit'].includes(url.pathname)) {
        const payload = JSON.parse((await readBody(request, 8 * 1024 * 1024)).toString('utf8'));
        const result = await run('shared:projects', () => withAdminLock(root, async () => {
          const actor = await currentClient();
          if (!/^[a-f0-9]{64}$/.test(payload.key || '')) throw new Error('Invalid project key.');
          return url.pathname.endsWith('/sharing') ? projects.share(actor, payload.key, payload, await clients.load())
            : projects.publish(actor, payload, payload.key);
        }));
        return json(response, 200, result);
      }
      if (request.method === 'GET' && url.pathname === '/v1/members') return json(response, 200, await clients.members(token));
      if (request.method === 'POST' && url.pathname === '/v1/members') {
        if (!client.permissions?.includes('members:manage')) return json(response, 403, { error: 'Not authorized to manage members.' });
        const payload = JSON.parse((await readBody(request, 4096)).toString('utf8'));
        // The actor is checked again under the same lock as the registry edit.
        const result = await run('shared:members', () => clients.manageMember(token, payload));
        log({ clientId: client.id, action: `members.${payload.action}`, memberId: result.member.id });
        return json(response, 200, result);
      }
      if (request.method === 'GET' && url.pathname === '/v1/projects') return json(response, 200, await run('shared:projects', async () => projects.list(await currentClient())));
      if (request.method === 'GET' && url.pathname === '/v1/projects/view') return json(response, 200, await run('shared:projects', async () => projects.read(await currentClient(), url.searchParams.get('key'))));
      if (request.method === 'POST' && url.pathname === '/v1/projects/publish') {
        const payload = JSON.parse((await readBody(request, 8 * 1024 * 1024)).toString('utf8'));
        const result = await run('shared:projects', async () => {
          const current = await clients.authenticate(token);
          if (!current) throw Object.assign(new Error('Client access was revoked.'), { statusCode: 401 });
          return projects.publish(current, payload);
        });
        return json(response, 200, result);
      }
      if (request.method === 'PUT' && url.pathname === '/v1/projects/blob') {
        const bytes = await readBody(request);
        const result = await run('shared:projects', async () => {
          const current = await clients.authenticate(token);
          if (!current) throw Object.assign(new Error('Client access was revoked.'), { statusCode: 401 });
          const key = url.searchParams.get('key') || '';
          return key ? withAdminLock(root, async () => projects.upload(await currentClient(), url.searchParams.get('hash'), bytes, key))
            : projects.upload(current, url.searchParams.get('hash'), bytes);
        });
        return json(response, 200, result);
      }
      if (request.method === 'GET' && url.pathname === '/v1/projects/file') {
        const file = await run('shared:projects', async () => projects.file(await currentClient(), url.searchParams.get('key'), url.searchParams.get('path'), url.searchParams.get('revision')));
        response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': file.size,
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); response.end(file.bytes); return;
      }
      if (request.method === 'POST' && url.pathname === '/v1/chemicals/sync') {
        const payload = JSON.parse((await readBody(request, 8 * 1024 * 1024)).toString('utf8'));
        const result = await run('shared:chemicals', async () => {
          if (!await clients.authenticate(token)) throw Object.assign(new Error('Client access was revoked.'), { statusCode: 401 });
          return chemicals.exchange(client.id, payload);
        });
        log({ clientId: client.id, action: 'shared-chemicals', changed: result.uploaded, conflicts: result.conflicts.length });
        return json(response, 200, result);
      }
      const folder = await clients.folder(client.id);
      if (request.method === 'GET' && url.pathname === '/v1/manifest') {
        return json(response, 200, { protocol: 1, ...await run(client.id, () => manifest(folder)) });
      }
      if (url.pathname !== '/v1/files' || !['GET', 'PUT'].includes(request.method)) return json(response, 404, { error: 'Unknown endpoint.' });
      const relative = relativePath(url.searchParams.get('path'));
      if (request.method === 'GET') {
        const file = await run(client.id, () => readFile(folder, relative));
        if (request.headers['if-match'] !== `"${file.hash}"`) return json(response, 409, { error: 'Server file changed; retry sync.' });
        response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': file.size,
          ETag: `"${file.hash}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end(file.bytes);
        return;
      }
      const match = /^"([a-f0-9]{64})"$/.exec(request.headers['if-match'] || '');
      if (!match && request.headers['if-none-match'] !== '*') return json(response, 428, { error: 'A file precondition is required.' });
      const bytes = await readBody(request);
      // Revocation takes effect even for an upload already in progress.
      if (!await clients.authenticate(token)) return json(response, 401, { error: 'Client access was revoked.' });
      const result = await run(client.id, () => writeFile(folder, relative, bytes, match?.[1] || null));
      log({ clientId: client.id, action: 'upload', path: relative, size: result.size });
      json(response, 200, result);
    } catch (error) {
      const status = error.statusCode || (error.code === 'ENOENT' ? 404 : 400);
      if (!response.headersSent) json(response, status, { error: status === 409 ? error.message : 'File operation failed. Check the path, size and server permissions.' });
      else response.destroy();
    }
  }
  const server = tls ? https.createServer(tls, handle) : http.createServer(handle);
  server.requestTimeout = 120000;
  server.headersTimeout = 15000;
  server.maxConnections = 64;
  return server;
}

module.exports = { createSyncServer };
