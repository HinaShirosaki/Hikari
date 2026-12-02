#!/usr/bin/env node
// Self-check for placeholder prefill: identity slots (samples) are never
// suggested; parameters are suggested only when every recent run agreed.
// Run: node tests/selfchecks/placeholder-prefill-selfcheck.mjs
import assert from 'node:assert/strict';
import { buildPlaceholderPrefill } from '../../src/renderer/modules/biology-notebook/protocol/placeholder-prefill.js';

const protocol = {
  id: 'ninta',
  steps: [
    { text: 'Load {{ph:p1}} onto the column', placeholders: [{ id: 'p1', name: 'protein' }] },
    { text: 'Wash with {{ph:p2}} of buffer at {{ph:p3}}', placeholders: [{ id: 'p2', name: 'volume' }, { id: 'p3', name: 'temperature' }] },
    { text: 'Elute with {{ph:p4}} imidazole', placeholders: [{ id: 'p4', name: 'imidazole conc' }] },
    { text: 'Note {{ph:p5}}', placeholders: [{ id: 'p5', name: 'operator' }] }
  ]
};
const resolveType = (name) => (name === 'protein' ? 'protein' : '');
const run = (id, when, values, sampleLinks = []) => ({ id, protocolId: 'ninta', updatedAt: when, values, sampleLinks });

const entries = [
  run('e1', '2026-09-01', { 'p1': 'EGFR-ECD lot 3', 'p2': '10 mL', 'p3': '4 °C', 'p4': '250 mM', 'p5': 'YS' }),
  run('e2', '2026-09-05', { 'p1': 'PD-1 lot 1', 'p2': '10 mL', 'p3': '4 °C', 'p4': '300 mM', 'p5': 'YS' },
    [{ placeholderKey: 'p5', placeholderName: 'operator', sampleId: 'x' }]),
  run('e3', '2026-09-10', { 'p1': 'HER2 lot 2', 'p2': '10 mL', 'p3': '', 'p4': '250 mM', 'p5': 'YS' }),
  { id: 'other', protocolId: 'pcr', updatedAt: '2026-09-11', values: { 'p2': '50 µL' } }
];

const prefill = buildPlaceholderPrefill({ protocol, entries, resolveType });

// protein: name resolves to a sample type -> identity, never suggested even though it had values
assert.deepEqual(prefill['p1'], { kind: 'identity', suggestion: '' });
// operator: a previous run linked a sample to it -> identity
assert.deepEqual(prefill['p5'], { kind: 'identity', suggestion: '' });
// volume: same in every run -> suggested
assert.deepEqual(prefill['p2'], { kind: 'parameter', suggestion: '10 mL' });
// temperature: agreed wherever it was filled (blanks are not disagreement) -> suggested
assert.deepEqual(prefill['p3'], { kind: 'parameter', suggestion: '4 °C' });
// imidazole: varied -> no suggestion
assert.deepEqual(prefill['p4'], { kind: 'parameter', suggestion: '' });

// history is per protocol: pcr sees only its own single run, never ninta's 10 mL
assert.equal(buildPlaceholderPrefill({ protocol: { id: 'pcr', steps: protocol.steps }, entries, resolveType })['p2'].suggestion, '50 µL');
// no history at all -> nothing suggested
assert.deepEqual(buildPlaceholderPrefill({ protocol, entries: [], resolveType })['p2'], { kind: 'parameter', suggestion: '' });

// only the most recent `history` runs count
const drift = [
  run('old1', '2026-01-01', { 'p2': '5 mL' }),
  run('old2', '2026-01-02', { 'p2': '5 mL' }),
  run('new1', '2026-09-01', { 'p2': '10 mL' }),
  run('new2', '2026-09-02', { 'p2': '10 mL' })
];
assert.equal(buildPlaceholderPrefill({ protocol, entries: drift, resolveType, history: 2 })['p2'].suggestion, '10 mL');
assert.equal(buildPlaceholderPrefill({ protocol, entries: drift, resolveType, history: 4 })['p2'].suggestion, '');

// an edited protocol with new ids still matches history by unambiguous placeholder name
const edited = { id: 'ninta', steps: [{ text: 'Wash with {{ph:z}}', placeholders: [{ id: 'z', name: 'volume' }] }] };
const withSnapshots = entries.slice(0, 3).map((entry) => ({ ...entry, protocolSnapshot: protocol }));
assert.equal(buildPlaceholderPrefill({ protocol: edited, entries: withSnapshots, resolveType })['z'].suggestion, '10 mL');

console.log('placeholder-prefill selfcheck: ok');
