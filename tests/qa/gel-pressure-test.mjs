import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { prepareAutomaticGel } from '../../src/plugins/gel/workspace/analysis/auto-setup.js';
import { analyzeGelImage } from '../../src/plugins/gel/workspace/analysis/analysis-core.js';
import { getLadderPresetBands } from '../../src/plugins/gel/workspace/constants.js';
import { createEmptyManualOverrides } from '../../src/plugins/gel/workspace/shared.js';
import { assessGel } from './gel-pressure-assess.mjs';
import { writeOverlay, writeReport } from './gel-pressure-artifacts.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// Node lacks the browser's passive pixel container. Keep the real JS
// preprocessing and quantification; Electron below validates native ImageData.
globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
};
const outputArgument = process.argv.indexOf('--output');
const output = path.resolve(outputArgument >= 0 ? process.argv[outputArgument + 1] : path.join(root, 'artifacts/gel-pressure-test'));
if (process.argv.includes('--generate')) execFileSync('python3', [path.join(root, 'tests/qa/gel-pressure-generate.py'), '--output', output], { stdio: 'inherit' });
const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
assert.equal(manifest.cases.length, 100, 'Pressure set contains exactly 100 images');
assert.equal(new Set(manifest.cases.map(row => row.seed)).size, 100, 'Every case has a distinct seed');
const sourceFiles = ['auto-setup.js', 'auto-geometry.js', 'auto-lanes.js', 'ladder-detection.js', 'ladder-fit.js', 'analysis-core.js', 'lane-signal.js'];
const currentSourceHash = crypto.createHash('sha256').update(sourceFiles.map(file => fs.readFileSync(path.join(root, 'src/plugins/gel/workspace/analysis', file))).join('\n')).digest('hex');
const savedReport = process.argv.includes('--report-only') ? JSON.parse(fs.readFileSync(path.join(output, 'results.json'), 'utf8')) : null;
const sourceHash = savedReport?.sourceHash || currentSourceHash;
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function imageFor(truth) {
  const raw = fs.readFileSync(path.join(output, 'cases', truth.id, 'input.f32'));
  assert.equal(raw.length, truth.width * truth.height * 4);
  const gray = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4).slice();
  const data = Uint8ClampedArray.from({ length: gray.length * 4 }, (_, i) => i % 4 === 3 ? 255 : Math.round(gray[Math.floor(i / 4)] * 255));
  return { name: `${truth.id}.png`, width: truth.width, height: truth.height, gray, grayBitDepth: 8, imageData: { width: truth.width, height: truth.height, data } };
}

// Validate the scoring harness against exact truth, then deliberately corrupt
// labels and target positions. A no-op or always-success workflow cannot pass.
function auditOracle() {
  const truth = manifest.cases[0], image = imageFor(truth), overrides = createEmptyManualOverrides();
  const centers = truth.lanes.map(lane => lane.center.x).sort((a, b) => a - b), spacing = centers[1] - centers[0];
  Object.assign(overrides.laneSegmentation, { gelLeft: Math.floor(centers[0] - spacing / 2), gelRight: Math.ceil(centers.at(-1) + spacing / 2),
    dividers: centers.slice(1).map((center, index) => Math.round((center + centers[index]) / 2)), dividerDone: true, perLaneBandEnabled: true });
  overrides.ladderLane = truth.ladderIds[0] + 1;
  overrides.ladderBands = truth.bands.filter(band => band.kind === 'ladder').map(band => ({ mw: band.mw, pixelY: Math.round(band.center.y) }));
  overrides.laneSegmentation.laneBandWindows = truth.bands.filter(band => band.kind === 'target').map(band => ({ laneIndex: band.laneId + 1,
    bandTop: Math.floor(Math.min(...band.support.map(point => point.y))), bandBottom: Math.ceil(Math.max(...band.support.map(point => point.y))) }));
  const result = { image, overrides, rotation: 0, crop: { left: 0, top: 0 }, ladderLane: overrides.ladderLane, warnings: [] };
  assert.equal(assessGel(truth, result).status, 'pass', 'Exact oracle geometry passes');
  const wrongMw = { ...result, overrides: structuredClone(overrides) }; wrongMw.overrides.ladderBands[0].mw *= 1.5;
  assert.equal(assessGel(truth, wrongMw).status, 'fail', 'Wrong marker identity fails');
  const wrongBand = { ...result, overrides: structuredClone(overrides) };
  wrongBand.overrides.laneSegmentation.laneBandWindows[0].bandTop += 40;
  wrongBand.overrides.laneSegmentation.laneBandWindows[0].bandBottom += 40;
  assert.equal(assessGel(truth, wrongBand).status, 'fail', 'An incorrect target fails');
  const noOp = { ...result, overrides: createEmptyManualOverrides(), ladderLane: null };
  assert.notEqual(assessGel(truth, noOp).status, 'pass', 'No-op result cannot pass');
}
auditOracle();
const results = [];
for (const truth of manifest.cases) {
  if (process.argv.includes('--report-only')) {
    results.push(JSON.parse(fs.readFileSync(path.join(output, 'cases', truth.id, 'result.json'), 'utf8')));
    continue;
  }
  const image = imageFor(truth), sourceDigest = digest(new Uint8Array(image.gray.buffer));
  const start = performance.now();
  let result = null, analysis = null, error = null;
  try {
    result = prepareAutomaticGel(image, { standards: getLadderPresetBands(truth.inputPreset), targetMw: truth.targetMw,
      ...(truth.explicitLadderLane ? { ladderLane: truth.explicitLadderLane } : {}) });
    analysis = analyzeGelImage({ gray: result.image.gray, imageName: image.name, width: result.image.width, height: result.image.height,
      params: { analysisType: 'western', ladderPreset: truth.inputPreset, ladderStandards: getLadderPresetBands(truth.inputPreset),
        manualOverrides: result.overrides, ladderLane: result.ladderLane || 1, normalization: 'none', cropApplied: true,
        enhancement: { denoiseStrength: 35, contrastBoost: 100 }, automaticTarget: { mw: truth.targetMw } } });
  } catch (caught) { error = caught; }
  const elapsedMs = performance.now() - start;
  const assessment = assessGel(truth, result, error);
  if (sourceDigest !== digest(new Uint8Array(image.gray.buffer))) {
    assessment.status = 'fail'; assessment.issues.push('Workflow mutated the input pixels');
  }
  assessment.metrics.quantificationReview = analysis?.report.lanes.filter(lane => lane.targetBand && lane.targetBand.intensityStatus !== 'ok').length || 0;
  const summary = { id: truth.id, family: truth.family, seed: truth.seed, sourceHash, expectedLanes: truth.laneCount, expectation: truth.expectation,
    description: `${truth.dark ? 'Dark bands' : 'Bright bands'}, ${truth.globalRotation}° rotation, ${truth.laneCount} lanes, target ${truth.targetMw} kDa${truth.notes.length ? '; ' + truth.notes.join('; ') : ''}`,
    width: truth.width, height: truth.height, elapsedMs, error: error?.message || null, assessment,
    warnings: result?.warnings || [], analysisWarnings: analysis?.report.warnings || [],
    automatic: result ? { rotation: result.rotation, crop: result.crop, width: result.image.width, height: result.image.height,
      laneCount: result.laneCount, ladderLane: result.ladderLane, ladderBandCount: result.ladderBandCount, overrides: result.overrides } : null,
    report: analysis?.report || null };
  const folder = path.join(output, 'cases', truth.id);
  fs.writeFileSync(path.join(folder, 'result.json'), JSON.stringify(summary, null, 2));
  if (result && !error) writeOverlay(folder, truth, result, assessment);
  results.push(summary);
  if (results.length % 10 === 0) console.log(`${results.length}/100: ${truth.family} — ${results.slice(-10).map(row => row.assessment.status).join(', ')}`);
}
function summarize(rows) {
  const total = key => rows.reduce((sum, row) => sum + (row.assessment.metrics[key] || 0), 0);
  const correctTargets = total('correctTargets'), falseTargets = total('falseTargets');
  const positiveRows = rows.filter(row => row.expectation === 'detect');
  const expectedTargets = positiveRows.reduce((sum, row) => sum + row.assessment.metrics.expectedTargets, 0);
  const positiveCorrectTargets = positiveRows.reduce((sum, row) => sum + row.assessment.metrics.correctTargets, 0);
  const times = rows.map(row => row.elapsedMs).sort((a, b) => a - b);
  return { count: rows.length, pass: rows.filter(row => row.assessment.status === 'pass').length,
    review: rows.filter(row => row.assessment.status === 'review').length, fail: rows.filter(row => row.assessment.status === 'fail').length,
    runtimeErrors: rows.filter(row => row.assessment.runtimeError).length,
    correctTargets, falseTargets, expectedTargets, targetPrecision: correctTargets + falseTargets ? correctTargets / (correctTargets + falseTargets) : null,
    targetRecall: expectedTargets ? positiveCorrectTargets / expectedTargets : null,
    positiveCorrectTargets,
    wrongMarkers: total('wrongMarkers'), quantificationReview: total('quantificationReview'),
    medianMs: times[Math.floor(times.length / 2)], p95Ms: times[Math.min(times.length - 1, Math.ceil(times.length * .95) - 1)], totalMs: times.reduce((a, b) => a + b, 0) };
}
const report = { createdAt: savedReport?.createdAt || new Date().toISOString(), sourceHash, sourceFiles, thresholds: { orientationDegrees: 3, cropRetention: .98, laneCoverage: .9, markerPrecision: 1, markerRecall: .6, targetPrecision: 1, targetRecall: .8, targetIou: .5 },
  oracleAudit: 'Exact truth passes; corrupted MW, displaced target, and no-op outputs fail', summary: summarize(results),
  families: manifest.families.map(family => ({ family, ...summarize(results.filter(row => row.family === family)) })), results };
fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2));
const columns = ['id', 'family', 'status', 'elapsedMs', 'laneCount', 'expectedLanes', 'rotationErrorDegrees', 'cropRetention', 'laneSignalCoverage', 'correctMarkers', 'assignedMarkers', 'wrongMarkers', 'expectedTargets', 'correctTargets', 'falseTargets', 'targetPrecision', 'targetRecall', 'issues'];
fs.writeFileSync(path.join(output, 'results.csv'), [columns.join(','), ...results.map(row => {
  const flat = { ...row, ...row.assessment.metrics, status: row.assessment.status, issues: row.assessment.issues.join('; ') };
  return columns.map(key => '"' + String(flat[key] ?? '').replaceAll('"', '""') + '"').join(',');
})].join('\n'));
writeReport(output, report);
console.log(JSON.stringify({ report: path.join(output, 'report.html'), ...report.summary }, null, 2));
if (process.argv.includes('--strict') && (report.summary.fail || report.summary.review)) process.exitCode = 1;
