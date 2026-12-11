'use strict';

// Tool hydration must read the request's active storage root, wherever the request
// put it, and never fall back to the default profile's data file (which belongs to
// whichever workspace used it last). Run: node tests/selfchecks/tool-snapshot-active-root-selfcheck.js
const assert = require('node:assert/strict');
const path = require('node:path');
const { hydrateToolSnapshot } = require(path.join(__dirname, '../../src/main/agent/mcp-contract/app-services/shared.js'));

const cleanText = (value, limit = 2400) => String(value ?? '').trim().slice(0, limit);
const DEFAULT_FILE = '/previous-workspace/hikari-data.json';

async function hydrate(snapshot, context = {}) {
  let received = null;
  await hydrateToolSnapshot({
    snapshot,
    context,
    cleanText,
    getDefaultDataFilePath: () => DEFAULT_FILE,
    hydrateSnapshotFromBundle: async (input) => { received = input; return { snapshot: input.snapshot }; }
  });
  return received;
}

(async () => {
  for (const [label, snapshot, context] of [
    ['snapshot.settings.storagePath', { settings: { storagePath: '/active' } }, {}],
    ['snapshot.storagePath', { storagePath: '/active' }, {}],
    ['context.storagePath', {}, { storagePath: '/active' }]
  ]) {
    const input = await hydrate(snapshot, context);
    assert.equal(input.snapshot.settings.storagePath, '/active', `${label}: hydrates the active root`);
    assert.equal(input.dataFilePath, '', `${label}: no default data file`);
    assert.equal(input.fallbackDataFilePath, '', `${label}: no default fallback`);
  }
  // With no root at all, the default profile's file is still the fallback.
  const noRoot = await hydrate({});
  assert.equal(noRoot.dataFilePath, DEFAULT_FILE);
  // A data file the request names itself is kept.
  const named = await hydrate({ settings: { storagePath: '/active' }, data_file_path: '/active/hikari-data.json' });
  assert.equal(named.dataFilePath, '/active/hikari-data.json');
  console.log('tool-snapshot-active-root-selfcheck: ok');
})().catch((error) => { console.error(error); process.exit(1); });
