import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { resolveCloningNotebookProject } from '../../src/renderer/modules/sequence-viewer/cloning-notebook-context.js';
import { createSequenceViewerCloningDesignController } from '../../src/renderer/modules/sequence-viewer/cloning-design.js';
import { createSequenceViewerCloningDesignNotebookPage } from '../../src/renderer/modules/sequence-viewer/cloning-design-notebook.js';
import { createProteinBuilderCloningNotebookPage } from '../../src/renderer/modules/sequence-viewer/protein-builder-cloning-notebook.js';
import { createEntryListRenderer } from '../../src/renderer/modules/biology-notebook/entry/entry-list-renderer.js';
import { getSequenceViewerElements } from '../../src/renderer/modules/sequence-viewer/dom.js';
import { MAX_NAME_LENGTH, notebookPageFolderPath } from '../../src/shared/storage-layout.mjs';
import { buildNotebookFolderPath } from '../../src/renderer/lib/storage-paths.js';
import { escapeHtml } from '../../src/renderer/lib/html.js';
import { createMockDocument, trigger } from '../support/runtime.js';

const require = createRequire(import.meta.url);
const { syncBundleFromSnapshot } = require('../../src/main/storage/storage-sidecars');
const { hydrateSnapshotFromBundle } = require('../../src/main/storage/storage-hydration');
const project = { id: 'project-a', name: 'Target expression' };
const other = { id: 'project-b', name: 'Donor library' };
const tick = () => new Promise(setImmediate);
function dna(length, seed) {
  let s = seed;
  return Array.from({ length }, () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return 'ACGT'[s % 4]; }).join('');
}
function fixture() {
  let id = 0;
  const original = dna(900, 511), insert = dna(20, 861);
  const record = { name: 'Tagged target', sequence: original.slice(0, 300) + insert + original.slice(300), topology: 'circular', features: [] };
  const source = { parentEntryId: 'parent', donorEntryId: '', recordName: record.name,
    originalSequence: original, editedSequence: record.sequence, defaultStrategy: 'q5-kld',
    originalRange: { start: 300, end: 300 }, editedRange: { start: 300, end: 320 },
    editRequest: { type: 'insertion', start: 301, end: 300, editedSequence: insert } };
  const state = { records: [record], selectedRecordIndex: 0, cloningDesign: {},
    libraryEntries: [{ id: 'parent', folderId: `project:${project.id}` }, { id: 'donor', folderId: `project:${other.id}` }] };
  const appState = { projects: [structuredClone(project), structuredClone(other)], protocols: [], notebookEntries: [] };
  const document = createMockDocument();
  const elements = getSequenceViewerElements(document);
  const config = { state, appState, elements, createId: () => `cloning-${++id}`, persist() {},
    getSelectedRecord: () => record, getCloningDesignSource: () => source, getBridge: () => null, getStoragePath: () => '/isolated' };
  return { state, appState, document, elements, source, record, config };
}

test('project identity comes from the DNA folder ID, with explicit choice and historical ownership taking precedence', () => {
  const projects = [project, other];
  assert.equal(resolveCloningNotebookProject({ projects, sourceEntry: { folderId: `project:${project.id}` } }), project);
  assert.equal(resolveCloningNotebookProject({ projects, sourceEntry: { folderId: project.name } }), null);
  assert.equal(resolveCloningNotebookProject({ projects, sourceEntry: { folderId: 'project:deleted' } }), null);
  assert.equal(resolveCloningNotebookProject({ projects, entry: { projectId: project.id }, sourceEntry: { folderId: `project:${other.id}` } }), project);
  assert.equal(resolveCloningNotebookProject({ projects, projectId: other.id, entry: { projectId: project.id } }), other);
});

test('Sequence Viewer inherits the parent DNA project and groups all reaction pages there', () => {
  const f = fixture();
  const controller = createSequenceViewerCloningDesignController(f.config);
  controller.render(); controller.designPrimers();
  assert.equal(f.elements.cloningDesignProjectSelect.value, project.id);
  assert.equal(f.appState.projects.length, 2);
  assert.equal(f.appState.notebookEntries.length, 2);
  const group = f.appState.notebookEntries[0].cloningContext;
  for (const page of f.appState.notebookEntries) {
    assert.equal(page.projectId, project.id);
    assert.equal(page.cloningContext.designId, group.designId);
    assert.equal(page.cloningContext.sourceEntryId, 'parent');
    assert.match(notebookPageFolderPath(page), /^Project\/Target_expression\/Notebook\/Cloning\/Tagged_target_cloning__/);
  }
});

test('a template outside the visible library filter is hydrated before automatic notebook creation', async () => {
  const f = fixture();
  f.state.libraryEntries = [];
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const reads = [];
  f.config.getBridge = () => ({ sequenceLibraryGet: async args => { reads.push(args); return pending; } });
  const controller = createSequenceViewerCloningDesignController(f.config);
  controller.open();
  assert.equal(f.appState.notebookEntries.length, 0);
  assert.equal(f.elements.cloningDesignRunBtn.disabled, true);
  release({ ok: true, entry: { id: 'parent', folderId: `project:${project.id}` } });
  await tick();
  assert.deepEqual(reads, [{ storagePath: '/isolated', id: 'parent', includeGbk: false, includeAlignments: false }]);
  assert.equal(f.appState.notebookEntries[0].projectId, project.id);
  // A later folder move cannot silently move a recorded experiment.
  f.appState.projects[0].name = 'Renamed research';
  controller.designPrimers();
  assert.equal(f.appState.notebookEntries[0].projectName, 'Renamed research');
  assert.equal(f.appState.notebookEntries.length, 2);
});

test('unfiled DNA requires a project; an explicit destination change leaves the first saved set intact', () => {
  const f = fixture();
  f.state.libraryEntries[0].folderId = 'custom-folder';
  const controller = createSequenceViewerCloningDesignController(f.config);
  controller.render(); controller.designPrimers();
  assert.equal(f.appState.notebookEntries.length, 0);
  assert.equal(f.elements.cloningDesignConfirmBtn.disabled, true);
  f.elements.cloningDesignProjectSelect.value = project.id;
  trigger(f.elements.cloningDesignProjectSelect, 'change');
  const first = structuredClone(f.appState.notebookEntries);
  assert.equal(first.length, 2);
  f.elements.cloningDesignProjectSelect.value = other.id;
  trigger(f.elements.cloningDesignProjectSelect, 'change');
  assert.deepEqual(f.appState.notebookEntries.slice(0, 2), first);
  assert.ok(f.appState.notebookEntries.slice(2).every(entry => entry.projectId === other.id));
  assert.notEqual(f.appState.notebookEntries[2].cloningContext.designId, first[0].cloningContext.designId);
});

test('Protein Builder uses the same destination and preserves notes, attachments and completed records on regeneration', () => {
  let id = 0;
  const state = { notebookEntries: [], protocols: [] };
  const backbone = { entryId: 'parent', hostVectorName: 'Backbone', variantMode: 'gibson', topology: 'circular', backboneSequence: dna(700, 3) };
  const dnaConstruct = { sequence: dna(240, 7), parts: [] };
  const args = { state, project, createId: () => `builder-${++id}`, backbone, dnaConstruct, constructName: 'Target',
    assembledRecord: { name: 'Tagged target', sequence: backbone.backboneSequence + dnaConstruct.sequence } };
  const first = createProteinBuilderCloningNotebookPage(args);
  assert.ok(first);
  first.entry.result = 'My observations';
  first.entry.resultFiles = ['gel.png']; first.entry.resultFileRecords = [{ name: 'gel.png', path: '/original/gel.png' }];
  first.entry.storageFolder = '/original/page';
  const second = createProteinBuilderCloningNotebookPage({ ...args, entryId: first.entry.id });
  assert.equal(second.entry.result, 'My observations');
  assert.deepEqual(second.entry.resultFiles, ['gel.png']);
  assert.deepEqual(second.entry.resultFileRecords, first.entry.resultFileRecords);
  assert.equal(second.entry.storageFolder, '/original/page');
  assert.ok(second.stepEntries.every(entry => entry.projectId === project.id && entry.cloningContext.sourceEntryId === 'parent'));
  const recorded = state.notebookEntries.find(entry => entry.id === second.entry.id);
  recorded.notebookState = 'executed';
  const snapshot = JSON.stringify(recorded);
  const third = createProteinBuilderCloningNotebookPage({ ...args, entryId: second.entry.id });
  assert.notEqual(third.entry.id, second.entry.id);
  assert.equal(JSON.stringify(state.notebookEntries.find(entry => entry.id === second.entry.id)), snapshot);
});

test('route changes retain planned reaction pages containing notes or attachments', () => {
  const f = fixture();
  const controller = createSequenceViewerCloningDesignController(f.config);
  controller.render(); controller.designPrimers();
  const old = f.appState.notebookEntries[1];
  old.result = 'Pilot reaction notes'; old.resultFiles = ['gel.png'];
  f.state.cloningDesign.strategy = 'whole-plasmid';
  controller.designPrimers();
  assert.equal(f.appState.notebookEntries.find(entry => entry.id === old.id), old);
  assert.equal(old.result, 'Pilot reaction notes');
});

test('same-name, same-sequence templates have distinct cloning notebook identities', () => {
  const f = fixture();
  const controller = createSequenceViewerCloningDesignController(f.config);
  controller.render(); controller.designPrimers();
  const first = f.appState.notebookEntries[0].id;
  const result = createSequenceViewerCloningDesignNotebookPage({ state: f.appState, project,
    source: { ...f.source, parentEntryId: 'another-template' }, record: f.record,
    displayPlan: f.state.cloningDesign.displayPlan, createId: () => 'distinct-template-page' });
  assert.notEqual(result.entry.id, first);
});

test('Markdown-only reload preserves the project, cloning group and adjacent attachments; the Notebook rail renders that group', async () => {
  const f = fixture();
  const controller = createSequenceViewerCloningDesignController(f.config);
  controller.render(); controller.designPrimers();
  const root = await fs.mkdtemp('/private/tmp/hikari-cloning-project-');
  try {
    f.appState.settings = { storagePath: root };
    const page = f.appState.notebookEntries[0];
    const folder = path.join(root, notebookPageFolderPath(page));
    await fs.mkdir(folder, { recursive: true }); await fs.writeFile(path.join(folder, 'gel.txt'), 'attachment');
    page.resultFiles = ['gel.txt']; page.resultFileRecords = [{ name: 'gel.txt', path: path.join(folder, 'gel.txt') }];
    const saved = await syncBundleFromSnapshot({ storagePath: root, snapshot: f.appState });
    assert.deepEqual(saved.sidecarPaths.skippedRecords, []);
    const reloaded = await hydrateSnapshotFromBundle({ snapshot: { settings: { storagePath: root } } });
    const entries = reloaded.snapshot.notebookEntries;
    assert.equal(entries.length, 2);
    assert.ok(entries.every(entry => entry.projectId === project.id && entry.cloningContext.designId === page.id));
    const reopened = entries.find(entry => entry.id === page.id);
    assert.equal(reopened.storageFolder, folder);
    assert.equal(buildNotebookFolderPath({ storagePath: root, projectName: project.name,
      protocolName: page.protocolName, entryId: page.id, cloningContext: page.cloningContext }), folder);
    assert.equal(await fs.readFile(reopened.resultFileRecords[0].path, 'utf8'), 'attachment');
    const listEl = createMockDocument().getElementById('notebook-project-pages');
    createEntryListRenderer({ listEl, notebookType: 'biology', safeText: escapeHtml,
      getProjects: () => [project], getNotebookEntries: () => entries, getEditingEntryId: () => page.id }).renderEntries();
    assert.ok(listEl.innerHTML.includes(`__cloning__:${project.id}:${page.id}`));
    assert.ok(listEl.innerHTML.indexOf(`data-notebook-entry-id="${page.id}"`) < listEl.innerHTML.indexOf(`data-notebook-entry-id="${entries.find(entry => entry.id !== page.id).id}"`));
    assert.ok(listEl.innerHTML.includes('Tagged target cloning'));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('long CJK design and protocol names still fit one 255-character folder name and save', async () => {
  const name = '発現ベクター'.repeat(30);
  // The page belongs to the fixture project; a 180-character Japanese project
  // name on top would pass macOS's 1024-byte path limit with these long ids.
  const page = { id: `page-${'x'.repeat(170)}`, projectId: project.id, projectName: project.name, protocolName: name,
    cloningContext: { designId: `design-${'y'.repeat(170)}`, name } };
  // APFS and NTFS count UTF-16 units, not bytes.
  for (const segment of notebookPageFolderPath(page).split('/')) assert.ok(segment.length <= MAX_NAME_LENGTH, segment);
  const root = await fs.mkdtemp('/private/tmp/hikari-cloning-bytes-');
  try {
    const saved = await syncBundleFromSnapshot({ storagePath: root,
      snapshot: { settings: { storagePath: root }, projects: [project], protocols: [], notebookEntries: [page] } });
    assert.deepEqual(saved.sidecarPaths.skippedRecords, []);
    await fs.access(path.join(root, notebookPageFolderPath(page), 'page.md'));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
