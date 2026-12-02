#!/usr/bin/env node
// Self-check: the notebook protocol dropdown lists most-used protocols first,
// most recently used breaking ties, alphabetical for never-used ones.
// Run: node tests/selfchecks/protocol-usage-ranking-selfcheck.mjs
import assert from 'node:assert/strict';
import { filterProtocolsBySearch, rankProtocolsByUsage } from '../../src/renderer/modules/biology-notebook/entry/dropdown-renderer.js';

const protocols = [
  { id: 'pcr', name: 'PCR' },
  { id: 'minprep', name: 'Miniprep' },
  { id: 'gel', name: 'Agarose gel' },
  { id: 'blot', name: 'Western blot' }
];
const entries = [
  { protocolId: 'minprep', updatedAt: '2026-09-01T10:00:00Z' },
  { protocolId: 'gel', updatedAt: '2026-09-10T10:00:00Z' },
  { protocolId: 'gel', updatedAt: '2026-08-01T10:00:00Z' },
  { protocolId: 'minprep', updatedAt: '2026-09-11T10:00:00Z' },
  { protocolId: 'ghost', updatedAt: '2026-09-11T10:00:00Z' },
  { updatedAt: '2026-09-11T10:00:00Z' }
];

// gel and minprep tie on count (2); minprep used more recently; never-used sort by name.
assert.deepEqual(rankProtocolsByUsage(protocols, entries).map((p) => p.id), ['minprep', 'gel', 'pcr', 'blot']);
// no entries -> alphabetical; input untouched
assert.deepEqual(rankProtocolsByUsage(protocols, []).map((p) => p.id), ['gel', 'minprep', 'pcr', 'blot']);
assert.equal(protocols[0].id, 'pcr');
// executedAt wins over updatedAt for "last used"
assert.deepEqual(rankProtocolsByUsage(
  [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
  [{ protocolId: 'a', executedAt: '2026-01-01', updatedAt: '2026-09-11' }, { protocolId: 'b', executedAt: '2026-02-01', updatedAt: '2026-01-01' }]
).map((p) => p.id), ['b', 'a']);

// Real protocol names often mix scientific abbreviations, punctuation and accents.
const searchProtocols = [
  { id: 'tag', name: 'Avi–Tag Protein Biotinylation' },
  { id: 'gel', name: 'Agarose Gel Electrophoresis of DNA' },
  { id: 'enzyme', name: 'Café enzyme activity screen' },
  { id: 'jp', name: 'タンパク質 精製' }
];
assert.deepEqual(filterProtocolsBySearch(searchProtocols, 'protein AVI tag').map(p => p.id), ['tag']);
assert.deepEqual(filterProtocolsBySearch(searchProtocols, 'DNA   gel').map(p => p.id), ['gel']);
assert.deepEqual(filterProtocolsBySearch(searchProtocols, 'cafe screen').map(p => p.id), ['enzyme']);
assert.deepEqual(filterProtocolsBySearch(searchProtocols, '精製 タンパク質').map(p => p.id), ['jp']);
assert.equal(filterProtocolsBySearch(searchProtocols, 'no matching protocol').length, 0);
assert.equal(filterProtocolsBySearch(searchProtocols, ' ').length, searchProtocols.length);
assert.deepEqual(searchProtocols.map(p => p.id), ['tag', 'gel', 'enzyme', 'jp']);

console.log('protocol-usage-ranking selfcheck: ok');
