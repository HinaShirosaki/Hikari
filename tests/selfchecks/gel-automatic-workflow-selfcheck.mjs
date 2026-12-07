import assert from 'node:assert/strict';
import { automaticGelFixture, automaticStandards as standards } from '../helpers/gel-automatic-fixture.mjs';
import { prepareAutomaticGel, targetRowForMw } from '../../src/plugins/gel/workspace/analysis/auto-setup.js';
import { rotateGelImage } from '../../src/plugins/gel/workspace/analysis/auto-geometry.js';
import { lookupTargetProteins, molecularWeightFromInfo } from '../../src/plugins/gel/workspace/analysis/antibody-target.js';

for (const dark of [false, true]) for (const angle of [0, 8, -12, 90, 180, -90, 98]) {
  const source = rotateGelImage(automaticGelFixture({ dark }), angle);
  const copy = source.gray.slice();
  const result = prepareAutomaticGel(source, { standards, targetMw: 50 });
  assert.equal(result.laneCount, 5, `Lane count, ${dark}/${angle}`);
  assert.equal(result.ladderLane, 1, `Ladder lane, ${dark}/${angle}`);
  assert.equal(result.ladderBandCount, 10, `All measured MWs, ${dark}/${angle}`);
  assert.deepEqual(result.overrides.ladderBands.map(band => band.mw), standards);
  assert.equal(result.target.windows.length, 4, `Targets, ${dark}/${angle}`);
  assert.ok(result.target.windows.every(window => window.bandBottom > window.bandTop && window.bandBottom - window.bandTop < 16));
  assert.equal(result.image.grayBitDepth, 16);
  assert.ok(result.image.gray.some(value => Math.abs(value * 255 - Math.round(value * 255)) > .01), 'Source float precision survives automatic transforms');
  assert.deepEqual(source.gray, copy, 'Preparation does not mutate source pixels');
  assert.ok(result.image.width < source.width || result.image.height < source.height, 'The blank margins are cropped');
}
const absent = prepareAutomaticGel(automaticGelFixture({ absentTarget: true }), { standards, targetMw: 50 });
const bounded = rotateGelImage(automaticGelFixture(), 45, 500);
assert.equal(Math.max(bounded.width, bounded.height), 500, 'Rotation honors the saved project image limit');
assert.equal(absent.target.windows.length, 3);
assert.deepEqual(absent.target.missing, [4], 'An absent target does not get a fabricated window');
const noLadder = prepareAutomaticGel(automaticGelFixture({ noLadder: true }), { standards, targetMw: 50 });
assert.equal(noLadder.ladderLane, null);
assert.equal(noLadder.target, null, 'No target placement without a measured calibration');
const ambiguous = prepareAutomaticGel(automaticGelFixture({ twoLadders: true }), { standards, targetMw: 50 });
assert.equal(ambiguous.ladderLane, null, 'Equivalent ladders require a lane selection');
const chosen = prepareAutomaticGel(automaticGelFixture({ twoLadders: true }), { standards, ladderLane: 1, targetMw: 50 });
assert.equal(chosen.ladderLane, 1);
const outside = prepareAutomaticGel(automaticGelFixture(), { standards, targetMw: 400 });
assert.deepEqual(outside.target.windows, []);
assert.equal(outside.target.outsideCalibration, true);
assert.throws(() => prepareAutomaticGel({ gray: new Float32Array(10000).fill(.5), width: 100, height: 100 }, { standards }), /orientation/);
assert.equal(targetRowForMw([{ pixelY: 20, mw: 100 }, { pixelY: 80, mw: 25 }], 50), 50);
assert.equal(molecularWeightFromInfo('anti-p53 #12345, expected 53 kDa'), 53);
assert.equal(molecularWeightFromInfo('anti-p53 #12345'), null);
assert.equal(molecularWeightFromInfo('53000 Da'), 53);
assert.equal(molecularWeightFromInfo('40–55 kDa'), null);
assert.equal(molecularWeightFromInfo('40 kDa / 55 kDa'), null);
let calls = [];
const fetchImpl = async (url, options) => {
  calls.push({ url, options }); return { ok: true, json: async () => ({ results: [{ primaryAccession: 'P04637', sequence: { molWeight: 43653 },
    proteinDescription: { recommendedName: { fullName: { value: 'Cellular tumor antigen p53' } } }, organism: { scientificName: 'Homo sapiens' } }] }) };
};
const proteins = await lookupTargetProteins('anti-TP53', '9606', { fetchImpl });
assert.equal(proteins[0].mw, 43.653);
assert.match(new URL(calls[0].url).searchParams.get('query'), /gene_exact:"TP53".*organism_id:9606/);
assert.equal(calls[0].options.credentials, 'omit');
await lookupTargetProteins('P04637', '', { fetchImpl });
assert.equal(new URL(calls.at(-1).url).searchParams.get('query'), 'accession:P04637');
await lookupTargetProteins('TP53', '', { fetchImpl });
assert.equal(new URL(calls.at(-1).url).searchParams.get('query'), '(gene_exact:"TP53" OR protein_name:"TP53") AND reviewed:true');
await assert.rejects(lookupTargetProteins('TP53', '9606', { fetchImpl: async () => ({ ok: false }) }), /unavailable/);
console.log('gel-automatic-workflow-selfcheck: passed (14 polarity/rotation cases, crop, measured ladder identities, float precision, absent targets, absent/ambiguous ladders, override, calibration range, antibody MW parsing and protein lookup)');
