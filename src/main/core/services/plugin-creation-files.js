'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { inspectPluginFolder } = require('../../lib/inspect-plugin-folder.js');
const { validateMcpToolArguments } = require('../../agent/mcp-contract/validation.js');
const { PLUGIN_CREATE_MCP_TOOL } = require('../../agent/mcp-contract/direct-tools/plugin-create.js');

const GENERATED_PLUGIN_ID_PATTERN = /^generated-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_PLUGIN_BYTES = 2 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.md', '.csv', '.tsv']);

function validatePluginSource(input) {
  const validation = validateMcpToolArguments(PLUGIN_CREATE_MCP_TOOL, input);
  if (!validation.ok) throw new Error(validation.error);
  if (input.action !== 'create' || !input.request_id || !input.manifest || !input.files) {
    throw new Error('Creation requires request_id, manifest and files.');
  }
  const { manifest, files } = input;
  // The lightweight shared validator checks types/lengths but not patterns.
  // Validate identity before using it to construct any filesystem path.
  // Generated ids live in their own generated- namespace, so they can never
  // take an id the app treats specially (gel, Figura's files folder,
  // flow-cytometry results, server-sync) or one a GitHub plugin ships under.
  if (!GENERATED_PLUGIN_ID_PATTERN.test(manifest.id)
    || !/^[A-Za-z0-9_-]+$/.test(input.request_id)) throw new Error('Invalid plugin id or request_id. Plugin ids are kebab-case and start with "generated-".');
  if (!manifest.name.trim()) throw new Error('Choose a nonempty plugin name.');
  let totalBytes = Buffer.byteLength(JSON.stringify(manifest), 'utf8');
  const names = new Set(['plugin.json', 'hikari.js']);
  for (const file of files) {
    const segments = file.path.split('/');
    if (!/^[A-Za-z0-9_-][A-Za-z0-9._/-]*$/.test(file.path)
      || segments.some(part => !part || part === '.' || part === '..' || part.startsWith('.') || part.endsWith('.'))
      || !TEXT_EXTENSIONS.has(path.posix.extname(file.path).toLowerCase())) {
      throw new Error(`Invalid plugin text-file path: ${file.path}`);
    }
    const key = file.path.toLowerCase();
    if (names.has(key)) throw new Error(`Duplicate or host-supplied file: ${file.path}`);
    names.add(key);
    if (file.content.includes('\0')) throw new Error('Plugin text files must not contain NUL bytes.');
    totalBytes += Buffer.byteLength(file.content, 'utf8');
  }
  if (!files.some(file => file.path === 'index.html' && file.content.trim())) throw new Error('Include a nonempty index.html.');
  if (totalBytes > MAX_PLUGIN_BYTES) throw new Error('Plugin source exceeds 2 MiB UTF-8.');
  return input;
}

// A plugin gets a named folder beneath the app-selected destination. Reserve
// that folder exclusively before writing; never replace or clean up an existing
// folder. An invalid new manifest is removed before anything is registered.
async function writeGeneratedPlugin({ input, root }) {
  validatePluginSource(input);
  if (!root || !path.isAbsolute(root)) throw new Error('Plugin creation storage is unavailable.');
  const folderPath = path.join(root, input.manifest.id);
  await fs.mkdir(root, { recursive: true });
  try { await fs.mkdir(folderPath); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error(`A plugin folder named "${input.manifest.id}" already exists in Generated Plugin. Choose another id.`);
    throw error;
  }
  try {
    await fs.writeFile(path.join(folderPath, 'plugin.json'), JSON.stringify(input.manifest, null, 2) + '\n', { flag: 'wx' });
    await fs.copyFile(path.join(__dirname, '../../lib/plugin-authoring/hikari.js'), path.join(folderPath, 'hikari.js'));
    for (const file of input.files) {
      const target = path.join(folderPath, file.path);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, file.content, { encoding: 'utf8', flag: 'wx' });
    }
    const inspected = await inspectPluginFolder({ fs, folderPath });
    if (!inspected.ok) throw new Error(inspected.error);
    return inspected;
  } catch (error) {
    await fs.rm(folderPath, { recursive: true, force: true });
    throw error;
  }
}

module.exports = { MAX_PLUGIN_BYTES, validatePluginSource, writeGeneratedPlugin };
