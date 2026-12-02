'use strict';

const { MAX_FILE_BYTES, MAX_FILES, relativePath, hash } = require('../../server-terminal/files');
const { createMemberRemote } = require('./member-remote');
const { createProjectCollaborationRemote } = require('./project-collaboration-remote');
const { createWorkflowRemote } = require('./workflow-remote');
const { createNotebookRemote } = require('./notebook-remote');

function serverUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 2000) throw new Error('Enter a server URL.');
  const url = new URL(raw);
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('Use HTTPS, or HTTP on localhost through an SSH tunnel.');
  if (url.username || url.password || url.search || url.hash) throw new Error('Server URL cannot include credentials, a query or a fragment.');
  url.pathname = url.pathname.replace(/\/+$/, '') + '/';
  return url.href;
}

async function boundedBody(response, limit) {
  const declared = response.headers.get('content-length');
  if (declared && Number(declared) > limit) { await response.body?.cancel(); throw new Error('Server response exceeds the sync limit.'); }
  const chunks = [];
  let size = 0;
  if (response.body) {
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) { await reader.cancel(); throw new Error('Server response exceeds the sync limit.'); }
        chunks.push(Buffer.from(value));
      }
    } finally { reader.releaseLock(); }
  }
  return Buffer.concat(chunks);
}

function createRemote({ url, token, clientId, fetchImpl = globalThis.fetch, signal }) {
  const base = serverUrl(url);
  async function request(route, { binary = false, ...options } = {}) {
    const timeout = AbortSignal.timeout(120000);
    const response = await fetchImpl(new URL(route, base), { ...options, redirect: 'error',
      headers: { ...options.headers, Authorization: `Bearer ${token}` },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) {
      if (route.startsWith('v1/notebook') && response.status === 404) {
        await response.body?.cancel();
        throw Object.assign(new Error('Notebook page or attachment is unavailable. Refresh its project.'), { statusCode: 404 });
      }
      if ((route.startsWith('v1/workflows') || route.startsWith('v1/notebook')) && [400, 409].includes(response.status)) {
        let detail;
        try { detail = JSON.parse((await boundedBody(response, 8192)).toString('utf8')).error; } catch { /* Use a safe fallback for malformed servers. */ }
        throw Object.assign(new Error(typeof detail === 'string' && detail.length <= 1000 ? detail : 'Workflow changed or the requested step is unavailable. Refresh and retry.'), { statusCode: response.status });
      }
      await response.body?.cancel();
      const members = route === 'v1/members';
      const collaboration = route.startsWith('v1/projects/sharing') || route === 'v1/projects/edit';
      const message = response.status === 401 ? 'Client token is invalid or revoked.'
        : response.status === 403 ? members ? 'This user is not authorized to manage members.' : 'This user is not authorized to view that project.'
        : response.status === 409 ? members ? 'Member changed. Refresh Members and reopen its editor before retrying.' : collaboration ? 'Project changed. Refresh and sync before retrying.' : 'A file changed during sync. Retry to reconcile it.' : `Sync server returned HTTP ${response.status}.`;
      throw Object.assign(new Error(message), { statusCode: response.status });
    }
    const body = await boundedBody(response, binary ? MAX_FILE_BYTES : 8 * 1024 * 1024);
    return binary ? body : JSON.parse(body.toString('utf8'));
  }
  return {
    ...createMemberRemote(request, clientId),
    ...createProjectCollaborationRemote(request),
    ...createWorkflowRemote(request),
    ...createNotebookRemote(request),
    async templateLibrary(changes = []) {
      const model = await import('../../server-terminal/workflow-templates.mjs');
      const result = await request('v1/workflow-templates/sync', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({protocol:1,changes})});
      if(result.protocol!==1 || !Array.isArray(result.conflicts) || !Array.isArray(result.participants)
        || result.participants.some(member=>!member || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(member.id||'') || typeof member.name!=='string' || member.name.length>160
          || typeof member.avatar!=='string' || member.avatar.length>22000 || (member.avatar && !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(member.avatar)))) throw new Error('Invalid shared workflow library.');
      return {...result,entries:model.templateEntries(result.entries)};
    },
    async projects() {
      const result = await request('v1/projects');
      if (result.protocol !== 1 || typeof result.canViewAll !== 'boolean' || !Array.isArray(result.projects)
        || result.projects.length > MAX_FILES || result.projects.some(project => !/^[a-f0-9]{64}$/.test(project.key || '')
          || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(project.ownerId || '') || typeof project.name !== 'string' || project.name.length > 320)) throw new Error('Invalid project catalog.');
      return result;
    },
    async project(key) {
      if (!/^[a-f0-9]{64}$/.test(key || '')) throw new Error('Invalid project key.');
      const result = await request(`v1/projects/view?key=${encodeURIComponent(key)}`);
      const { validatePublication } = require('../../server-terminal/projects');
      validatePublication(result);
      if (result.key !== key || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(result.ownerId || '')) throw new Error('Invalid project owner.');
      return result;
    },
    async projectFile(key, file, revision = '') {
      const bytes = await request(`v1/projects/file?key=${encodeURIComponent(key)}&path=${encodeURIComponent(file.path)}&revision=${encodeURIComponent(revision)}`, { binary: true });
      if (hash(bytes) !== file.hash || bytes.length !== file.size) throw new Error('Project file failed its integrity check.');
      return bytes;
    },
    async prepareProject(project) {
      const result = await request('v1/projects/publish', { method: 'POST', body: JSON.stringify({ ...project, prepare: true }), headers: { 'Content-Type': 'application/json' } });
      if (result.protocol !== 1 || !Array.isArray(result.missing) || result.missing.length > MAX_FILES
        || result.missing.some(hash => !/^[a-f0-9]{64}$/.test(hash))) throw new Error('Invalid project upload request.');
      return result;
    },
    async publishProject(project) {
      const result = await request('v1/projects/publish', { method: 'POST', body: JSON.stringify(project), headers: { 'Content-Type': 'application/json' } });
      if (result.protocol !== 1 || !/^[a-f0-9]{64}$/.test(result.project?.key || '')) throw new Error('Project publication was not confirmed.');
      return result;
    },
    async uploadProjectFile(digest, bytes) {
      const result = await request(`v1/projects/blob?hash=${encodeURIComponent(digest)}`, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'application/octet-stream' } });
      if (result.hash !== digest || result.size !== bytes.length) throw new Error('Project upload was not confirmed.');
    },
    async status() {
      const status = await request('v1/status');
      if (status.protocol !== 1 || status.clientId !== clientId) throw new Error('Server client identity does not match the configured client id.');
      return status;
    },
    async chemicals(changes, since = null) {
      const model = await import('../../server-terminal/chemical-records.mjs');
      const body = JSON.stringify({ protocol: 1, changes, ...(since ? { since } : {}) });
      if (Buffer.byteLength(body) > model.MAX_CHEMICAL_BODY_BYTES) throw new Error('Chemical changes exceed the 8 MiB sync limit.');
      const result = await request('v1/chemicals/sync', { method: 'POST', body, headers: { 'Content-Type': 'application/json' } });
      if (result.protocol !== 1 || !Array.isArray(result.conflicts) || result.conflicts.length > model.MAX_CHEMICALS
        || !Number.isInteger(result.uploaded) || result.uploaded < 0
        || (result.revision != null && !/^[a-f0-9]{32}$/.test(result.revision))
        || (result.baseKnown !== undefined && typeof result.baseKnown !== 'boolean')) throw new Error('Invalid shared chemical response.');
      const entries = model.chemicalEntries(result.entries);
      const aligned = model.alignChemicalLocations(entries.map(entry => entry.value).filter(Boolean), result.locationCodeMap);
      return { ...result, entries, locationCodeMap: aligned.locationCodeMap };
    },
    async manifest() {
      const result = await request('v1/manifest');
      if (result.protocol !== 1 || !Array.isArray(result.files) || result.files.length > MAX_FILES) throw new Error('Invalid server manifest.');
      const seen = new Set();
      const files = result.files.map(file => {
        const relative = relativePath(file.path);
        if (seen.has(relative) || !/^[a-f0-9]{64}$/.test(file.hash) || !Number.isInteger(file.size) || file.size < 0 || file.size > MAX_FILE_BYTES) throw new Error('Invalid server file metadata.');
        seen.add(relative);
        return { path: relative, hash: file.hash, size: file.size };
      });
      return { files, skipped: Array.isArray(result.skipped) ? result.skipped.length : 0 };
    },
    async download(file) {
      const bytes = await request(`v1/files?path=${encodeURIComponent(file.path)}`, { binary: true, headers: { 'If-Match': `"${file.hash}"` } });
      if (hash(bytes) !== file.hash || bytes.length !== file.size) throw new Error('Downloaded file failed its integrity check.');
      return bytes;
    },
    async upload(relative, bytes, expectedHash) {
      const result = await request(`v1/files?path=${encodeURIComponent(relative)}`, { method: 'PUT', body: bytes,
        headers: { 'Content-Type': 'application/octet-stream', ...(expectedHash ? { 'If-Match': `"${expectedHash}"` } : { 'If-None-Match': '*' }) } });
      if (result.hash !== hash(bytes) || result.size !== bytes.length) throw new Error('Server did not confirm the uploaded file.');
    }
  };
}

module.exports = { serverUrl, createRemote };
