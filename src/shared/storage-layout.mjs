// Folder layout of the storage root. Renderer and main both name folders
// here, so the folder the renderer files a record under is the one main
// hydrates, indexes and hands to Codex. Paths are relative and '/'-separated:
// main joins them with path.join, the renderer appends them to the root.

export const PROJECT_ROOT_FOLDER_NAME = 'Project';
export const PROTOCOL_ROOT_FOLDER_NAME = 'Protocol';
export const WORKFLOW_ROOT_FOLDER_NAME = 'Workflow';
export const PAPERS_ROOT_FOLDER_NAME = 'Papers';
export const PLATES_ROOT_FOLDER_NAME = 'Plates';
export const GENERATED_PLUGIN_ROOT_FOLDER_NAME = 'Generated Plugin';

// APFS and NTFS cap one name at 255 UTF-16 code units, a JS string's length,
// not at 255 bytes: a 255-character Japanese name (765 bytes) saves on APFS
// and 256 do not. Every cut is in those units, so a name that fits on disk
// is never shortened and a folder already saved is always found again.
export const MAX_NAME_LENGTH = 255;
const NAME_LENGTH = 180;

// Cut at a whole character, never between the halves of a surrogate pair.
function fitLength(value, maxLength) {
  let end = 0;
  for (const char of value) {
    if (end + char.length > maxLength) break;
    end += char.length;
  }
  return value.slice(0, end);
}

// FNV-1a, so the renderer and main compute the same digest without a library.
function digest(value) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function sanitizeFolderName(value, fallback = 'item', maxLength = NAME_LENGTH) {
  const cleaned = fitLength(String(value || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, ''), maxLength);
  // Separators are already gone, but a name of nothing but dots survives them
  // and still walks: path.join(root, 'Project', '..') is the storage root.
  return !cleaned || /^\.+$/.test(cleaned) ? fallback : cleaned;
}

// The id half of <name>__<id>. An id too long to keep whole keeps its start
// plus a digest of all of it, so ids that share a long prefix stay apart.
export function folderIdPart(id, fallback = 'item') {
  const whole = sanitizeFolderName(id, fallback, Infinity);
  return whole.length <= NAME_LENGTH ? whole : `${fitLength(whole, NAME_LENGTH - 9)}~${digest(String(id))}`;
}

// <name>__<id>: the id keeps two records with the same name apart. The name
// gives way so the whole name fits, `reserve` characters short of the limit
// when the caller appends an extension (sample containers add '.json').
export function namedFolder(name, nameFallback, id, idFallback, reserve = 0) {
  const idPart = folderIdPart(id, idFallback);
  const nameLength = Math.min(NAME_LENGTH, MAX_NAME_LENGTH - reserve - 2 - idPart.length);
  return `${sanitizeFolderName(name, nameFallback, nameLength)}__${idPart}`;
}

export function projectFolderPath(projectName) {
  return `${PROJECT_ROOT_FOLDER_NAME}/${sanitizeFolderName(projectName, 'Untitled_Project')}`;
}

// Project/<project>/Notebook/<protocol>__<entryId>
export function notebookPageFolderPath(entry) {
  const pageName = entry?.protocolName || entry?.experimentName;
  const cloning = entry?.cloningContext;
  const group = cloning?.designId
    ? `/Cloning/${namedFolder(cloning.name, 'Cloning', cloning.designId, 'design')}` : '';
  return `${projectFolderPath(entry?.projectName)}/Notebook${group}/${namedFolder(pageName, 'Notebook_Page', entry?.id, 'page')}`;
}

export function protocolFolderPath(protocol) {
  return `${PROTOCOL_ROOT_FOLDER_NAME}/${namedFolder(protocol?.name, 'Protocol', protocol?.id, 'protocol')}`;
}

// Literature-search and journal-club papers get top-level collections; any
// other link files the PDF under its project.
export function paperFolderPath({ linkedType, linkedName } = {}) {
  const type = String(linkedType || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  const name = sanitizeFolderName(linkedName, 'Uncategorized');
  return type === 'journal-club' || type === 'literature-search'
    ? `${PAPERS_ROOT_FOLDER_NAME}/${name}`
    : `${PROJECT_ROOT_FOLDER_NAME}/${name}/Papers`;
}

// Plate (assay) and gel record folders.
export function recordFolderName(record, label) {
  return namedFolder(record?.name || record?.assayNumber || record?.id, label, record?.id, label.toLowerCase());
}

export function workflowTemplateFolderName(template) {
  return namedFolder(template?.name, 'Untitled_Template', template?.id, 'template');
}

export function workflowFolderName(workflow) {
  return namedFolder(workflow?.name, 'Untitled_Workflow', workflow?.id, 'workflow');
}

export function workflowEntryFolderName(entryName, entryId) {
  return namedFolder(entryName, 'Entry', entryId, 'entry');
}

export function workflowBlockFolderName(blockName, blockId) {
  return namedFolder(blockName, 'Step', blockId, 'step');
}

export function workflowNotebookPageFolderName(notebookEntryId) {
  return namedFolder('Notebook_Page', 'Notebook_Page', notebookEntryId, 'page');
}
