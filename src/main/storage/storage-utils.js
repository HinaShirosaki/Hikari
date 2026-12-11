'use strict';

const fs = require('fs/promises');
const path = require('path');
const { SQLJS_WASM_JS_PATH, loadSqlJs } = require('../lib/sqlite.js');
const { asArray } = require('../lib/normalize.js');
const { sanitizeFolderName } = require('../../shared/storage-layout.mjs');

function toPosixRelative(rootPath, targetPath) {
  return path.relative(rootPath, targetPath).split(path.sep).join('/');
}

function cleanText(value) {
  return String(value || '');
}

function cloneJson(value, fallback) {
  try {
    if (!value || typeof value !== 'object') {
      return fallback;
    }
    return JSON.parse(JSON.stringify(value));
  } catch {
    return fallback;
  }
}

function ensureObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value;
  }
  return {};
}

function parseJsonObject(text) {
  try {
    const parsed = JSON.parse(String(text || ''));
    if (parsed && typeof parsed === 'object') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function readJsonFile(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = parseJsonObject(raw);
    if (!parsed) {
      return {
        exists: true,
        ok: false,
        error: `Invalid JSON object in ${filePath}`
      };
    }
    return {
      exists: true,
      ok: true,
      data: parsed
    };
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { exists: false, ok: false, error: '' };
    }
    return {
      exists: true,
      ok: false,
      error: String(error?.message || error)
    };
  }
}

// A record file that no longer parses was skipped on load, so the save that
// follows does not list it. Pruning it as "deleted" would turn a damaged file
// into a lost one; it stays on disk for the user to recover.
async function isUnreadableJsonFile(filePath) {
  const payload = await readJsonFile(filePath);
  return payload.exists && !payload.ok;
}

function normalizeFileTimestamp(stat) {
  const source = stat && typeof stat === 'object' ? stat : {};
  const time = source.mtime instanceof Date ? source.mtime : null;
  if (!time || !Number.isFinite(time.getTime())) {
    return '';
  }
  return time.toISOString();
}

function buildSearchText(parts) {
  return asArray(parts)
    .map((value) => cleanText(value))
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

// Reads a folder record file ({ [key]: record }) along with its mtime, for
// keepLatestById. A file without a record id is skipped, with a warning if it
// could not be parsed.
async function readRecordFile(filePath, key, warnings) {
  const payload = await readJsonFile(filePath);
  const record = ensureObject(payload.ok ? payload.data?.[key] : null);
  if (!cleanText(record.id, 220)) {
    if (payload.exists && payload.error) {
      warnings.push(payload.error);
    }
    return null;
  }
  const { mtimeMs } = await fs.stat(filePath).catch(() => ({ mtimeMs: 0 }));
  return { record, mtimeMs };
}

// Two folders can hold the same record: a root saved by an older build, or a
// save that crashed between writing a renamed record's new folder and pruning
// the old one. The file the latest save wrote wins; merging in folder-name
// order would let a stale copy override the current one.
function keepLatestById(byId, found, value = found.record) {
  const id = cleanText(found.record.id, 220);
  const current = byId.get(id);
  if (!current || found.mtimeMs > current.mtimeMs) {
    byId.set(id, { mtimeMs: found.mtimeMs, value });
  }
}

// ponytail: fixed batches overlap the file I/O of several records; a worker
// pool would only matter if one slow record holding up its batch ever does.
async function forEachInBatches(items, work, size = 8) {
  for (let start = 0; start < items.length; start += size) {
    await Promise.all(items.slice(start, start + size).map((item, offset) => work(item, start + offset)));
  }
}

// Two records that map to one file would overwrite each other, and the prune
// after the save would then lose one for good. Stop the save before writing.
// Case is ignored because APFS and NTFS ignore it.
function claimDestination(owners, name, id, label) {
  const key = name.toLowerCase();
  if (owners.has(key) && owners.get(key) !== id) {
    throw new Error(`Two ${label} records (${owners.get(key)} and ${id}) would both be saved as "${name}". Rename one of them.`);
  }
  owners.set(key, id);
}

module.exports = {
  SQLJS_WASM_JS_PATH,
  asArray,
  buildSearchText,
  claimDestination,
  cleanText,
  cloneJson,
  ensureObject,
  forEachInBatches,
  isUnreadableJsonFile,
  keepLatestById,
  loadSqlJs,
  normalizeFileTimestamp,
  parseJsonObject,
  readJsonFile,
  readRecordFile,
  sanitizeFolderName,
  toPosixRelative
};
