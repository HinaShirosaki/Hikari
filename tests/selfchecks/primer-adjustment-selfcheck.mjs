import assert from 'node:assert/strict';
import test from 'node:test';
import { adjustedPrimerFeature, primerAdjustmentWindow, primerEndAlignment, primerSiteAlignment } from '../../src/renderer/modules/sequence-viewer/primer-adjustment-model.js';
import { clampPrimerEnd, resizePrimerInterval } from '../../src/renderer/modules/sequence-viewer/cloning-design/primer-annealing-model.js';
import { reverseComplementIupac } from '../../src/renderer/modules/sequence-viewer/shared.js';
import { buildRecordGenbankText } from '../../src/renderer/modules/sequence-viewer/storage.js';
import { parseInputRecords } from '../../src/renderer/modules/sequence-viewer/parsing.js';

function dna(length, seed = 513) {
  let state = seed >>> 0;
  return Array.from({ length }, () => {
    state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0;
    return 'ACGT'[state % 4];
  }).join('');
}
const record = (sequence, topology = 'linear') => ({ name: 'Template', sequence, topology, features: [] });
const site = (start, end, strand = 1) => ({ id: 'test', name: 'Primer', type: 'primer_bind', strand, segments: [{ start, end }] });
function session(feature, template, five = template, three = template) {
  const alignment = primerSiteAlignment(feature, template);
  const primer = { name: feature.name, sequence: feature.primerSequence || alignment.columns.map(column => column.base).join('') };
  const templates = { '5': five, '3': three };
  const alignments = Object.fromEntries(['5', '3'].map(side => [side,
    primerEndAlignment(primer.sequence, templates[side], side, templates[side] === template ? alignment : null)]));
  return { primer, alignment, window: primerAdjustmentWindow(primer, templates, alignments) };
}

test('both ends extend and reduce on both strands, updating the footprint and stored oligo', () => {
  const template = record(dna(240));
  for (const strand of [1, -1]) {
    const feature = site(80, 110, strand);
    const s = session(feature, template);
    const range = { start: -4, end: 35 };
    const updated = adjustedPrimerFeature(feature, template, range, s.window, s.alignment);
    assert.deepEqual(updated.segments, strand === 1 ? [{ start: 76, end: 115 }] : [{ start: 75, end: 114 }]);
    assert.equal(updated.primerSequence, strand === 1 ? template.sequence.slice(76, 115) : reverseComplementIupac(template.sequence.slice(75, 114)));
    const shorter = adjustedPrimerFeature(feature, template, { start: 3, end: 26 }, s.window, s.alignment);
    assert.equal(shorter.primerSequence, s.primer.sequence.slice(3, 26));
    assert.equal(shorter.locationText, '');
    assert.equal(feature.primerSequence, undefined);
  }
});

test('a 5′ donor tail and 3′ host binding region extend from their own DNA templates', () => {
  const host = record(dna(240, 90));
  const donor = record(dna(190, 22));
  const tail = donor.sequence.slice(70, 94), binding = host.sequence.slice(90, 118);
  const feature = { ...site(90, 118), primerSequence: tail + binding };
  const s = session(feature, host, donor, host);
  const range = { start: -5, end: s.primer.sequence.length + 7 };
  const changed = adjustedPrimerFeature(feature, host, range, s.window, s.alignment);
  assert.equal(changed.primerSequence, donor.sequence.slice(65, 94) + host.sequence.slice(90, 125));
  assert.deepEqual(changed.segments, [{ start: 90, end: 125 }]);
  assert.equal(changed.qualifiers.primer_binding_offset, '29');
  const localOnly = session(feature, host);
  assert.equal(localOnly.window.minStart, 0, 'an unpaired tail cannot read extension bases from the host underneath it');
});

test('different source strands and circular-origin templates preserve oligo orientation', () => {
  const host = record(dna(200, 65), 'circular');
  const donor = record(dna(180, 79), 'circular');
  const tail = reverseComplementIupac(donor.sequence.slice(0, 24));
  const binding = host.sequence.slice(-15) + host.sequence.slice(0, 15);
  const feature = { ...site(185, 200), segments: [{ start: 185, end: 200 }, { start: 0, end: 15 }], primerSequence: tail + binding };
  const s = session(feature, host, donor, host);
  const changed = adjustedPrimerFeature(feature, host, { start: -3, end: tail.length + binding.length + 4 }, s.window, s.alignment);
  assert.equal(changed.primerSequence, reverseComplementIupac(donor.sequence.slice(0, 27)) + binding + host.sequence.slice(15, 19));
  assert.deepEqual(changed.segments, [{ start: 185, end: 200 }, { start: 0, end: 19 }]);
});

test('a selected repeated annotation stays at its own site and uses its local flanks', () => {
  const repeated = dna(30, 120);
  const template = record(dna(25, 1) + repeated + dna(35, 2) + repeated + dna(30, 3));
  const feature = site(90, 120);
  const s = session(feature, template);
  assert.equal(resizePrimerInterval(s.primer, { start: -2, end: 33 }, s.window).sequence, template.sequence.slice(88, 123));
  assert.equal(primerEndAlignment(repeated, template, '5'), null, 'foreign repeated sites require an explicit unique end');
});

test('missing templates, internal matches, ambiguous bases and linear boundaries cannot invent extension', () => {
  const template = record(dna(80, 418));
  for (const feature of [site(0, 24), site(56, 80, -1)]) {
    const s = session(feature, template);
    assert.equal(s.window.minStart, 0);
    assert.equal(clampPrimerEnd({ start: 0, end: 24 }, '5', -10, s.window).start, 0);
  }
  const feature = { ...site(25, 49), primerSequence: 'NNNNNNNN' + template.sequence.slice(25, 49) };
  const s = session(feature, template, record(''), template);
  assert.equal(s.window.minStart, 0);
  assert.equal(primerEndAlignment(feature.primerSequence, record(feature.primerSequence.slice(8)), '5'), null);
  assert.throws(() => adjustedPrimerFeature(feature, template, { start: 0, end: 10 }, s.window, s.alignment), /eight bases/);
});

test('a shortened donor tail, endpoint choices and unrelated qualifiers survive GenBank reload', () => {
  const template = record(dna(180, 619));
  const feature = { ...site(70, 100), primerSequence: dna(20, 818) + template.sequence.slice(70, 100),
    qualifiers: { experiment: 'unchanged', primer_5_template: 'donor', primer_3_template: 'host' } };
  const s = session(feature, template);
  const updated = adjustedPrimerFeature(feature, template, { start: 4, end: 47 }, s.window, s.alignment);
  const reloaded = parseInputRecords(buildRecordGenbankText({ ...template, features: [updated] })).records[0];
  assert.equal(reloaded.features[0].primerSequence, feature.primerSequence.slice(4, 47));
  assert.deepEqual(reloaded.features[0].qualifiers, { ...reloaded.features[0].qualifiers, experiment: 'unchanged', primer_5_template: 'donor', primer_3_template: 'host', primer_binding_offset: '16' });
  assert.deepEqual(primerSiteAlignment(reloaded.features[0], reloaded).columns.map(column => column.targetIndex), primerSiteAlignment(updated, template).columns.map(column => column.targetIndex));
});

test('an extension cannot wrap a small donor template more than once', () => {
  const host = record(dna(180, 321));
  const donor = record(dna(30, 711), 'circular');
  const feature = { ...site(70, 100), primerSequence: donor.sequence.slice(2, 26) + host.sequence.slice(70, 100) };
  const s = session(feature, host, donor, host);
  // This donor also matches the first host base, leaving five unused bases.
  assert.equal(s.window.minStart, -5);
});
