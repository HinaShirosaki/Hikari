'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { relativePath } = require('../../../../../server-terminal/files');

// Import metadata into the existing library under its normal lock. GenBank and
// alignment assets were already transferred; importing must not rewrite/delete
// those files through the normal "save a new sequence" path.
async function importProjectSequences(root, publication) {
  const entries = publication.collections.sequences || [], libraryPath = path.join(root, 'DNA', 'sequence-library.sqlite');
  if (!entries.length && !await fs.stat(libraryPath).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) return;
  const library = require('./index');
  const { withLibraryLock } = require('./operation-lock');
  const { openDatabase, persistDatabase, readRows } = require('./database');
  const { upsertEntryRow } = require('./entry-row-store');
  await library.listSequenceEntries({ storagePath: root, projects: [publication.project] });
  await withLibraryLock(root, async () => {
    const db = await openDatabase(libraryPath), folderId = `project:${publication.project.id}`, now = new Date().toISOString();
    try {
      const ids = new Set(entries.map(entry => entry.id));
      for (const old of readRows(db, 'SELECT id FROM sequence_entries WHERE folder_id = ?', [folderId])) if (!ids.has(old.id)) {
        db.run('DELETE FROM sequence_feature_occurrences WHERE host_vector_id = ?', [old.id]);
        db.run('DELETE FROM sequence_entries WHERE id = ?', [old.id]);
      }
      for (const entry of entries) {
        if (typeof entry.id !== 'string' || entry.id.length > 200 || !entry.id || entry.id.includes('/') || entry.id.includes('\\')
          || typeof entry.name !== 'string' || !entry.name || entry.name.length > 320) throw new Error('Invalid shared DNA identity.');
        const gbkRelPath = relativePath(entry.gbkRelPath);
        if (!gbkRelPath.startsWith(`entries/${entry.id}/`) || !publication.files.some(file => file.path === `DNA/${gbkRelPath}`)) throw new Error('Invalid shared DNA source.');
        if (entry.parentEntryId && !ids.has(entry.parentEntryId)) throw new Error('Shared DNA ancestor is unavailable.');
        db.run('DELETE FROM sequence_feature_occurrences WHERE host_vector_id = ?', [entry.id]);
        upsertEntryRow(db, { ...entry, normalizedName: entry.name.toLowerCase(), status: 'saved', sourceFormat: entry.sourceFormat || 'genbank',
          topology: entry.topology === 'circular' ? 'circular' : 'linear', sequenceLength: Number(entry.sequenceLength) || 0,
          featureCount: Number(entry.featureCount) || 0, featureIndexVersion: 0, gbkRelPath, htmlRelPath: '', folderId,
          parentEntryId: entry.parentEntryId || '', createdAt: now, updatedAt: now });
      }
      await persistDatabase(libraryPath, db);
    } finally { db.close(); }
  });
}
module.exports = { importProjectSequences };
