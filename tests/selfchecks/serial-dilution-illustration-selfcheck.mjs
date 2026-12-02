import assert from 'node:assert/strict';
import { buildSerialDilutionIllustrationHtml } from '../../src/renderer/lib/serial-dilution-illustration.js';

const labels = {
  stock: 'Stock',
  firstWell: 'First well',
  perSample: 'Per sample',
  stockVolume: (volume) => `${volume} stock`,
  plusBuffer: (volume) => `+ ${volume} buffer`,
  stockAndBuffer: (stock, buffer) => `${stock} stock + ${buffer} buffer`,
  discard: (volume) => `Discard ${volume}`
};
const following = [
  { targetConcentration: '50 uM', fromPreviousWell: '100 uL', bufferVolume: '100 uL', transferOrDiscard: 'Transfer 100 uL' },
  { targetConcentration: '25 uM', fromPreviousWell: '100 uL', bufferVolume: '100 uL', transferOrDiscard: 'Discard 100 uL' }
];

// Every sample made the same way: one chain, volumes on the first arrow.
const shared = buildSerialDilutionIllustrationHtml({
  initialRows: [
    { sample: 'A', targetConcentration: '100 uM', stockVolume: '20 uL', bufferVolume: '180 uL' },
    { sample: 'B', targetConcentration: '100 uM', stockVolume: '20 uL', bufferVolume: '180 uL' }
  ],
  followingRows: following,
  labels
});
assert.equal((shared.match(/class="serial-dilution-node /g) || []).length, 4, 'stock + first well + two following wells');
assert.match(shared, /20 uL stock/);
assert.match(shared, /<strong>100 uM<\/strong>/, 'first well labelled with its concentration');
assert.match(shared, /is-discard[\s\S]*Discard 100 uL/, 'last well shows its discard');
assert.doesNotMatch(shared, /serial-dilution-initial-list/);

// Samples need different stock volumes: the first arrow defers to a per-sample list.
const perSample = buildSerialDilutionIllustrationHtml({
  initialRows: [
    { sample: 'A', stockVolume: '20 uL', bufferVolume: '180 uL' },
    { sample: 'B', stockVolume: '40 uL', bufferVolume: '160 uL' }
  ],
  followingRows: following,
  labels
});
assert.match(perSample, /Per sample/);
assert.match(perSample, /<strong>B<\/strong> 40 uL stock \+ 160 uL buffer/);
assert.match(perSample, /<strong>First well<\/strong>/, 'no shared concentration → generic first-well label');

// Saved plate summaries carry a message descriptor instead of English text.
const fromMessage = buildSerialDilutionIllustrationHtml({
  initialRows: [{ sample: 'A', stockVolume: '2 uL', bufferVolume: '198 uL' }],
  followingRows: [{ targetConcentration: '1 uM', fromPreviousWell: '100 uL', bufferVolume: '100 uL', transferMessage: { id: 'dilution.discardVolume', params: { volume: '99.8 uL' } } }],
  labels
});
assert.match(fromMessage, /Discard 99\.8 uL/);

assert.equal(buildSerialDilutionIllustrationHtml({ initialRows: [], followingRows: following, labels }), '', 'nothing to draw without an initial dilution');

console.log('[selfcheck] serial dilution illustration');
