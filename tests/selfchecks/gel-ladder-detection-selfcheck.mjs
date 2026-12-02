import assert from 'node:assert/strict';
import { detectLadderBandRows, detectLadderBands, buildLanesFromManualSegmentation } from '../../src/plugins/gel/workspace/analysis/analysis-core.js';
import { buildQuantificationSignal } from '../../src/plugins/gel/workspace/analysis/image-processing.js';
import { createManualLadderBands } from '../../src/plugins/gel/workspace/manual/ladder-bands.js';
import { matchLadderBands } from '../../src/plugins/gel/workspace/analysis/ladder-fit.js';
import { DEFAULT_LADDER_STANDARDS as standards, LADDER_PRESETS } from '../../src/plugins/gel/workspace/constants.js';

function fixture({ height = 720, bands = [], noise = 0, rowNoise = 0, slope = 0, seed = 7, plateau = null, bright = true } = {}) {
  const width = 48;
  const signal = new Float32Array(width * height);
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32 - 0.5;
  };
  for (let y = 0; y < height; y++) {
    const value = 0.1 + y * slope + rowNoise * random()
      + bands.reduce((sum, [row, sigma, amplitude]) => sum + amplitude * Math.exp(-0.5 * ((y - row) / sigma) ** 2), 0)
      + (plateau && y >= plateau[0] && y <= plateau[1] ? plateau[2] : 0);
    for (let x = 0; x < width; x++) signal[y * width + x] = value + noise * random();
  }
  const gray = bright ? signal : Float32Array.from(signal, value => 1 - value);
  return { signal: buildQuantificationSignal(gray).signal, width, height, lane: { xStart: 0, xEnd: width - 1 } };
}

function expectBands(options, { tolerance = 2, count = options.bands.length } = {}) {
  const image = fixture(options);
  const rows = detectLadderBandRows({ ...image, count });
  const expected = options.bands.map(band => band[0]);
  assert.equal(rows.length, expected.length, `Detected ${rows} instead of ${expected}`);
  expected.forEach((row, index) => assert.ok(Math.abs(rows[index] - row) <= tolerance, `Band at ${row} detected at ${rows[index]}`));
  return { image, rows };
}

// Compressed bands and broad bands coexist; no single smoothing width or
// minimum gap works for both. Both image polarities take the production path.
const variable = [[50, 1.6, .4], [58, 1.6, .18], [66, 1.6, .3], [120, 3, .4],
  [205, 7, .3], [310, 11, .2], [460, 6, .4], [620, 9, .3]];
for (const bright of [true, false]) {
  expectBands({ bands: variable, bright, noise: .012, rowNoise: .0003, slope: .0001 }, { tolerance: 3 });
}

// A shallow trough that the old height-based smoothing erased, and a faint
// neighbor more than twenty times weaker than the nearby strong band.
expectBands({ bands: [[100, 3, .25], [107, 3, .25], [280, 2, .6], [289, 2, .025]], noise: .003 });

// The image can contain fewer real bands than the preset: never fill its count
// with noise, nor split a saturated/flat-topped band into several detections.
for (let seed = 1; seed <= 20; seed++) {
  const blank = fixture({ noise: .02, rowNoise: .002, seed });
  assert.deepEqual(detectLadderBandRows({ ...blank, count: 12 }), [], `Blank noise became ladder bands (seed ${seed})`);
  assert.deepEqual(detectLadderBands({ ...blank, standards }).bands, [], `MW matching labeled blank noise (seed ${seed})`);
  const flat = fixture({ height: 300, noise: .01, rowNoise: .001, plateau: [100, 125, .4], seed });
  const rows = detectLadderBandRows({ ...flat, count: 10 });
  assert.equal(rows.length, 1, `A single plateau split into ${rows}`);
  assert.ok(rows[0] >= 100 && rows[0] <= 125);
}
// Correlated row noise resembles real narrow bands after scanning/resizing.
// Estimate noise over several row lags, rather than assuming pixel independence.
let noiseSeed = 14;
for (let trial = 0; trial < 10; trial++) {
  const height = 720, width = 30;
  const values = Float32Array.from({ length: height }, () => {
    noiseSeed = (Math.imul(noiseSeed, 1664525) + 1013904223) >>> 0;
    return .1 + (noiseSeed / 2 ** 32 - .5) * .02;
  });
  const profile = Float32Array.from(values, (_, row) => {
    let sum = 0;
    for (let offset = -3; offset <= 3; offset++) sum += values[Math.max(0, Math.min(height - 1, row + offset))];
    return sum / 7;
  });
  const signal = Float32Array.from({ length: width * height }, (_, index) => profile[Math.floor(index / width)]);
  const image = { signal, width, height, lane: { xStart: 0, xEnd: width - 1 } };
  assert.deepEqual(detectLadderBandRows({ ...image, count: 10 }), [], `Correlated blank noise became bands (trial ${trial})`);
  assert.deepEqual(detectLadderBands({ ...image, standards }).bands, [], `MW matching labeled correlated noise (trial ${trial})`);
}
expectBands({ bands: [[100, 2, .4], [280, 4, .2], [480, 7, .15]], noise: .01 }, { count: 10, tolerance: 3 });
const broad = expectBands({ height: 300, bands: [[100, 12, .008]], noise: .015 }, { tolerance: 6, count: 10 });
assert.equal(detectLadderBandRows({ ...broad.image, count: 1 }).length, 1);

// The production divider geometry must still be used by the new detector.
const tilted = fixture({ bands: variable });
const lane = buildLanesFromManualSegmentation({ laneSegmentation: { gelLeft: 4, gelRight: 40, dividers: [] } }, tilted.width, tilted.height)[0];
assert.deepEqual(detectLadderBandRows({ ...tilted, lane, count: variable.length }), variable.map(band => band[0]));
assert.deepEqual(detectLadderBandRows({ ...tilted, count: 0 }), []);
assert.deepEqual(detectLadderBandRows({ ...tilted, count: Infinity }), []);
assert.deepEqual(detectLadderBandRows({ ...tilted, lane: null, count: 10 }), []);
assert.deepEqual(detectLadderBandRows({ ...tilted, signal: new Float32Array(2), count: 10 }), []);

// Detect and Set MW must preserve closely separated markers in the actual
// controller, including changing one label and moving an existing MW.
const logRange = Math.log10(standards[0] / standards[standards.length - 1]);
const expectedRow = (mw, curve = 0, span = 600, offset = 50) => {
  const t = Math.log10(standards[0] / mw) / logRange;
  return offset + span * (t + curve * t * (1 - t));
};
for (const curve of [0, -.75, .65]) {
  for (const missing of [[], [3, 6], [0, 5, 9]]) {
    const peaks = standards.flatMap((mw, index) => missing.includes(index) ? []
      : [{ row: Math.round(expectedRow(mw, curve)), score: index === 4 ? 5 : 12 }]);
    peaks.push({ row: 12, score: 200 }, { row: 705, score: 200 }, { row: 380, score: 100 });
    const matched = matchLadderBands(peaks, standards, 720);
    assert.deepEqual(matched.bands.map(band => band.mw), standards.filter((_, index) => !missing.includes(index)), `Wrong MW assignment with curve ${curve}, missing ${missing}`);
    assert.ok(matched.fit.rmse < 1, `Poor fit with curve ${curve}: ${matched.fit.rmse}`);
    if (curve === 0) assert.equal(matched.fit.kind, 'linear-log-mw', 'Linear data should not require a flexible curve');
  }
}
assert.deepEqual(matchLadderBands([{ row: 30, score: 12 }, { row: 100, score: 12 }], standards, 720).bands, [], 'Two bands do not establish the identities of a ten-band preset');
for (const preset of LADDER_PRESETS) for (const curve of [0, -.7, .7]) {
  const weights = preset.bands;
  const range = Math.log10(weights[0] / weights[weights.length - 1]);
  const candidates = weights.map(mw => {
    const t = Math.log10(weights[0] / mw) / range;
    return { row: Math.round(40 + 620 * (t + curve * t * (1 - t))), score: 12 };
  });
  assert.deepEqual(matchLadderBands(candidates, weights, 720).bands.map(band => band.mw), weights, `${preset.id}, curve ${curve}`);
}

const compressed = standards.map(mw => [Math.round(expectedRow(mw, -.8, 140, 80)), 1, .3]);
const image = fixture({ bands: compressed });
const runtime = { currentImage: { ...image, gray: image.signal }, manualOverrides: {
  ladderLane: 1, laneSegmentation: { gelLeft: 0, gelRight: image.width - 1, dividers: [] }, ladderBands: []
} };
let analyses = 0;
const controller = createManualLadderBands({ runtime, elements: { gelLadderPresetSelect: { value: 'biorad-precision-plus' } },
  deps: { setStatus() {}, renderCanvas() {}, onRunAnalysis() { analyses++; } }, renderOverrideStatus() {} });
controller.onDetectLadderBands();
assert.equal(analyses, 1);
assert.deepEqual(runtime.manualOverrides.ladderBands, compressed.map((band, index) => ({ pixelY: band[0], mw: standards[index] })));
controller.upsertLadderBandMw(compressed[1][0], 155);
assert.equal(runtime.manualOverrides.ladderBands.length, standards.length, 'Editing a label deleted a neighboring compressed band');
assert.equal(runtime.manualOverrides.ladderBands.find(band => band.pixelY === compressed[0][0]).mw, 250);
controller.upsertLadderBandMw(compressed[1][0] + 1, 155);
assert.equal(runtime.manualOverrides.ladderBands.length, standards.length, 'Moving a molecular weight duplicated its band');

// Missing interior peaks and strong off-pattern artifacts go through the full
// signal detector and retain the identities of all remaining ladder bands.
const missing = new Set([3, 6]);
const expected = standards.filter((_, index) => !missing.has(index));
const fittedImage = fixture({ bands: [...standards.flatMap((mw, index) => missing.has(index) ? []
  : [[expectedRow(mw, .65), 2, index === 5 ? .015 : .3]]), [20, 2, .6], [700, 2, .6]], noise: .004 });
const fitted = detectLadderBands({ ...fittedImage, standards });
assert.deepEqual(fitted.bands.map(band => band.mw), expected, 'A missing interior band shifted the MW labels');
assert.ok(fitted.fit.rmse < 1);

console.log('gel-ladder-detection-selfcheck: passed (compressed doublets, variable widths, weak neighbors, noise, plateaus, polarity, baseline slope, linear/curved MW fits, missing bands, artifacts, controller and close-label edits)');
