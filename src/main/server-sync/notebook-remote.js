'use strict';
const { relativePath, MAX_FILES, MAX_FILE_BYTES } = require('../../server-terminal/files');
const digest = value => /^[a-f0-9]{64}$/.test(value || '');
function createNotebookRemote(request) {
  async function read(route, input) {
    if (!digest(input.key) || (input.revision && !digest(input.revision))) throw new Error('Invalid streamed project.');
    const params = new URLSearchParams();
    for (const key of ['key', 'revision', 'id', 'path', 'query', 'cursor', 'limit']) if (input[key] !== undefined) params.set(key, String(input[key]));
    const result = await request(`${route}?${params}`);
    if (result.protocol !== 1 || result.key !== input.key || !digest(result.revision)
      || (input.revision && result.revision !== input.revision)) throw new Error('Invalid online notebook response.');
    if (result.items && (!Array.isArray(result.items) || result.items.length > 200 || !Number.isInteger(result.total) || result.total > MAX_FILES
      || typeof result.nextCursor !== 'string' || !/^\d*$/.test(result.nextCursor))) throw new Error('Invalid online notebook index.');
    if (result.entry && result.entry.id !== input.id) throw new Error('Invalid online notebook page.');
    const files = [result.file, ...(result.files || []), ...(route.endsWith('/assets') ? result.items || [] : [])].filter(Boolean);
    for (const file of files) if (relativePath(file.path) !== file.path || !digest(file.hash) || !Number.isInteger(file.size) || file.size < 0 || file.size > MAX_FILE_BYTES) throw new Error('Invalid online attachment.');
    return result;
  }
  return { notebook: input => read('v1/notebook', input), notebookPage: input => read('v1/notebook/page', input), notebookAssets: input => read('v1/notebook/assets', input) };
}
module.exports = { createNotebookRemote };
