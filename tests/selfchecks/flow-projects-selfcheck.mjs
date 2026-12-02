import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProjectStore, emptyWorkspace, validateWorkspace, workspaceSignature } from '../../plugins/flow-cytometry/project-data.mjs';
import { populationStatistics, statisticsCsv } from '../../plugins/flow-cytometry/statistics.mjs';

function host() {
  const disk = new Map();
  const calls = [];
  let saved = null;
  let rejectWrite = false;
  let rejectIndex = false;
  return {
    disk, calls,
    get saved() { return saved; },
    set rejectWrite(value) { rejectWrite = value; },
    set rejectIndex(value) { rejectIndex = value; },
    async call(verb, params = {}) {
      calls.push([verb, params]);
      if (verb === 'storage.get') return { value: structuredClone(saved) };
      if (verb === 'storage.set') {
        if (rejectIndex) throw new Error('Storage unavailable');
        saved = structuredClone(params.value);
        return {};
      }
      if (verb === 'files.write') {
        if (rejectWrite) throw new Error('Disk unavailable');
        disk.set(params.path, params.dataBase64);
        return { path: params.path };
      }
      if (verb === 'files.read') {
        if (!disk.has(params.path)) throw new Error('Missing file');
        return { dataBase64: disk.get(params.path) };
      }
      throw new Error('Unexpected call');
    }
  };
}

function workspace(file = new File(['FSC-A,SSC-A\n1,2\n3,4'], 'Events.csv', { lastModified: 1000 })) {
  return {
    ...emptyWorkspace(),
    folders: [{
      id: '1', name: 'Panel', axes: { x: { channel: 0, scale: 'linear', min: 0, max: 4 } },
      definitions: [], aliases: [['SSC-A', 'Granularity']], nextGate: 0, layouts: []
    }],
    samples: [{
      id: 1, name: file.name, file, folderId: '1',
      settings: { axes: { x: { channel: 0, scale: 'linear', min: 0, max: 4 } } },
      groups: [], overlay: null
    }]
  };
}

const measurements = columns => ({
  count: columns[0].length,
  channels: columns.map((_, index) => ({ name: 'Channel ' + index })),
  reader: channel => row => columns[channel][row]
});

test('Projects retain original source bytes, settings, aliases, and file dates', async () => {
  const api = host();
  const store = createProjectStore(api);
  await store.load();
  const original = workspace();
  await store.save('run-1', 'Run 1', original);
  const reopened = await createProjectStore(api).load();
  assert.equal(reopened.activeId, 'run-1');
  const nextStore = createProjectStore(api);
  await nextStore.load();
  const result = await nextStore.open('run-1');
  assert.equal(await result.samples[0].file.text(), await original.samples[0].file.text());
  assert.equal(result.samples[0].file.lastModified, 1000);
  assert.deepEqual(result.samples[0].settings, original.samples[0].settings);
  assert.deepEqual(result.folders[0].aliases, original.folders[0].aliases);
});

test('Saving another revision reuses source files and plot images', async () => {
  const api = host();
  const store = createProjectStore(api);
  const snapshot = workspace();
  snapshot.folders[0].layouts.push({
    id: '1', name: 'Review', columns: 2,
    tiles: [{ id: 1, name: 'Events', figure: { tag: 'figure', children: [] } }]
  });
  await store.save('run-1', 'Run 1', snapshot);
  const writes = api.calls.filter(([verb]) => verb === 'files.write').length;
  const previous = api.saved.projects[0].snapshot.parts[0];
  snapshot.folders[0].aliases.push(['FSC-A', 'Size']);
  await store.save('run-1', 'Run 1', snapshot);
  assert.equal(api.calls.filter(([verb]) => verb === 'files.write').length - writes, 1);
  assert.notEqual(api.saved.projects[0].snapshot.parts[0], previous);
  const result = await store.open('run-1');
  assert.equal(result.folders[0].layouts[0].tiles[0].figure.tag, 'figure');
});

test('A failed file save retains the last committed project', async () => {
  const api = host();
  const store = createProjectStore(api);
  await store.save('run-1', 'Run 1', workspace());
  const before = structuredClone(api.saved);
  api.rejectWrite = true;
  await assert.rejects(store.save('run-1', 'Run 1', workspace(new File(['new'], 'New.csv'))), /Disk unavailable/);
  assert.deepEqual(api.saved, before);
  api.rejectWrite = false;
  assert.equal((await store.open('run-1')).samples[0].name, 'Events.csv');
});

test('A failed index publication preserves the prior snapshot and supports retry', async () => {
  const api = host();
  const store = createProjectStore(api);
  const snapshot = workspace();
  await store.save('run-1', 'Before', snapshot);
  const before = structuredClone(api.saved);
  api.rejectIndex = true;
  await assert.rejects(store.save('run-1', 'After', snapshot), /Storage unavailable/);
  assert.deepEqual(api.saved, before);
  assert.deepEqual(store.index, before);
  api.rejectIndex = false;
  await store.save('run-1', 'After', snapshot);
  assert.equal(api.saved.projects[0].name, 'After');
});

test('Large sources cross the bridge in bounded chunks and reopen exactly', async () => {
  const api = host();
  const bytes = new Uint8Array(8 * 1024 * 1024 + 3);
  bytes[0] = 11;
  bytes[bytes.length - 1] = 254;
  const store = createProjectStore(api);
  await store.save('large', 'Large run', workspace(new File([bytes], 'Large.fcs')));
  const result = await store.open('large');
  const restored = new Uint8Array(await result.samples[0].file.arrayBuffer());
  assert.deepEqual(restored, bytes);
  assert.ok(api.calls.filter(([verb]) => verb === 'files.write').every(([, params]) => params.dataBase64.length < 24_000_000));
});

test('A truncated saved file is rejected before loading the workspace', async () => {
  const api = host();
  const store = createProjectStore(api);
  await store.save('run', 'Run', workspace());
  const [, fileCall] = api.calls.find(([verb]) => verb === 'files.write');
  api.disk.set(fileCall.path, 'AA==');
  await assert.rejects(store.open('run'), /incomplete/);
});

test('Projects keep distinct names and active project selection', async () => {
  const api = host();
  const store = createProjectStore(api);
  await store.save('a', 'First', workspace());
  await store.save('b', 'Second', emptyWorkspace());
  await store.select('a');
  assert.equal(api.saved.projects.length, 2);
  assert.equal(api.saved.activeId, 'a');
  assert.equal((await store.open('a')).samples.length, 1);
  assert.equal((await store.open('b')).samples.length, 0);
});

test('Snapshot validation rejects missing folder links and repeated samples', () => {
  const broken = workspace();
  broken.samples[0].folderId = 'missing';
  assert.throws(() => validateWorkspace(broken), /sample data is invalid/);
  const duplicate = workspace();
  duplicate.samples.push(duplicate.samples[0]);
  assert.throws(() => validateWorkspace(duplicate), /sample data is invalid/);
  assert.throws(() => validateWorkspace({ schema: 5 }), /unsupported format/);
  const original = workspace();
  assert.equal(workspaceSignature(original), workspaceSignature({ ...original, selection: { id: 1 } }));
});

test('Statistics use all population events, finite measurements, and explicit denominators', () => {
  const result = populationStatistics(measurements([[1, 2, 3, NaN]]), 8, 16, [0])[0];
  assert.deepEqual(result, {
    channel: 0, count: 4, parentPercent: 50, totalPercent: 25,
    valid: 3, missing: 1, median: 2, mean: 2, cv: 50
  });
});

test('Statistics handle zero counts, negative fluorescence, and unavailable CV', () => {
  const empty = populationStatistics(measurements([[]]), 0, 0, [0])[0];
  assert.equal(empty.parentPercent, null);
  assert.equal(empty.median, null);
  assert.equal(empty.cv, null);
  const negative = populationStatistics(measurements([[-10, -2, 2, 6]]), 4, 4, [0])[0];
  assert.equal(negative.median, 0);
  assert.equal(negative.mean, -1);
  assert.equal(negative.cv, null);
  const single = populationStatistics(measurements([[5, Infinity]]), 2, 2, [0])[0];
  assert.equal(single.valid, 1);
  assert.equal(single.missing, 1);
  assert.equal(single.cv, null);
  const absent = populationStatistics(measurements([[NaN, Infinity]]), 2, 2, [0])[0];
  assert.equal(absent.valid, 0);
  assert.equal(absent.mean, null);
});

test('Statistics CSV preserves numeric precision, missing values, and literal sample names', () => {
  const csv = statisticsCsv([['=A1', 'CD19+, live', 'CD19', 12, 100 / 3, null, 12, 0, -2.5, 1.25, 50, '']]);
  assert.ok(csv.startsWith('\uFEFFSample,Population'));
  assert.ok(csv.includes("'=A1"));
  assert.ok(csv.includes('"CD19+, live"'));
  assert.ok(csv.includes('33.333333333333336,,12,0,-2.5,1.25,50'));
});
