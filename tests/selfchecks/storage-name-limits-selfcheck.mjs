// Storage names on the platforms Hikari supports: APFS and NTFS cap a name at
// 255 UTF-16 units (not bytes), so a name a folder already has is kept, ids
// too long to keep whole stay distinct, collisions stop a save before it
// writes, and the writers' own temporary and companion names still fit.
// Run: node tests/selfchecks/storage-name-limits-selfcheck.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { MAX_NAME_LENGTH, folderIdPart, namedFolder, projectFolderPath } from '../../src/shared/storage-layout.mjs';

const require = createRequire(import.meta.url);
const { syncBundleFromSnapshot } = require('../../src/main/storage/storage-sidecars');
const { readSampleContainers, writeSampleContainers } = require('../../src/main/storage/sample-containers');
const { writeFileAtomic } = require('../../src/main/lib/shared-json-file');
const { getUniqueFilePath } = require('../../src/main/papers/download/paper-download/storage-paths');

const NOW = '2026-12-10T00:00:00.000Z';
async function withRoot(work) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-name-limits-'));
  try { await work(root); } finally { await fs.rm(root, { recursive: true, force: true }); }
}
const workspace = (root, extra = {}) => ({ settings: { storagePath: root }, projects: [], protocols: [], notebookEntries: [], ...extra });

test('a project folder saved before keeps its name: a 264-byte name is only 88 units', async () => {
  const name = '発現ベクター構築'.repeat(11);
  assert.equal(projectFolderPath(name), `Project/${name}`);
  await withRoot(async (root) => {
    await fs.mkdir(path.join(root, 'Project', name), { recursive: true });
    await fs.writeFile(path.join(root, 'Project', name, 'kept.txt'), 'kept');
    await syncBundleFromSnapshot({ storagePath: root, snapshot: workspace(root, { projects: [{ id: 'p-long', name }] }) });
    assert.deepEqual(await fs.readdir(path.join(root, 'Project')), [name], 'no second project folder');
  });
});

test('ids too long to keep whole stay distinct, and both records reopen', async () => {
  const prefix = 'x'.repeat(200);
  const ids = [`${prefix}-a`, `${prefix}-b`];
  assert.notEqual(folderIdPart(ids[0]), folderIdPart(ids[1]));
  assert.ok(namedFolder('Box', 'Container', ids[0], 'container', '.json'.length).length <= MAX_NAME_LENGTH - '.json'.length);
  await withRoot(async (root) => {
    await writeSampleContainers(root, { inventory: { Freezer: ids.map((id) => ({ id, name: 'Box' })) } }, NOW);
    const reopened = await readSampleContainers(root);
    assert.deepEqual(reopened.inventory.Freezer.map((container) => container.id).sort(), ids);
  });
});

test('two records that would share one file stop the save before anything is written', async () => {
  await withRoot(async (root) => {
    const containers = [{ id: 'rack 1', name: 'Box' }, { id: 'rack_1', name: 'Box' }];
    await assert.rejects(writeSampleContainers(root, { inventory: { Freezer: containers } }, NOW), /would both be saved as/);
    assert.deepEqual(await fs.readdir(root), []);
  });
});

test('a file whose name fills the 255-unit limit is still written atomically', async () => {
  await withRoot(async (root) => {
    const file = path.join(root, `${'a'.repeat(MAX_NAME_LENGTH - '.json'.length)}.json`);
    await writeFileAtomic(fs, file, '{}');
    assert.deepEqual(await fs.readdir(root), [path.basename(file)], 'no temporary file left');
  });
});

test('a long paper title fits with its duplicate suffix and the record saved beside it', async () => {
  await withRoot(async (root) => {
    for (const title of ['長い論文タイトル'.repeat(40), 'L'.repeat(400)]) {
      for (let copy = 0; copy < 2; copy += 1) {
        const pdf = await getUniqueFilePath(root, `${title}.pdf`);
        await fs.writeFile(pdf, '%PDF');
        await fs.writeFile(`${pdf}.json`, '{}');
      }
    }
    assert.equal((await fs.readdir(root)).length, 8);
  });
});

test('a record saved again with reordered keys keeps its file and updated_at', async () => {
  await withRoot(async (root) => {
    const save = (assay) => syncBundleFromSnapshot({ storagePath: root, snapshot: workspace(root, { assays: [assay] }) });
    await save({ id: 'as1', name: 'Plate 1', wells: { A1: 1, B1: 2 }, notes: 'n' });
    const [folder] = await fs.readdir(path.join(root, 'Plates'));
    const file = path.join(root, 'Plates', folder, 'assay.json');
    const before = await fs.readFile(file, 'utf8');
    await new Promise((resolve) => setTimeout(resolve, 5));
    await save({ notes: 'n', wells: { B1: 2, A1: 1 }, name: 'Plate 1', id: 'as1' });
    assert.equal(await fs.readFile(file, 'utf8'), before);
  });
});
