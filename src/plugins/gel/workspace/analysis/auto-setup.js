import { detectLanes } from './auto-lanes.js';
import { detectLadderBands, detectLadderBandRows } from './ladder-detection.js';
import { buildQuantificationSignal } from './image-processing.js';
import { computeLaneRowMeans, rollingMinimum } from './lane-signal.js';
import { buildLanesFromManualSegmentation } from './manual-lanes.js';
import { createEmptyManualOverrides } from '../shared.js';
import { cropGelRegion, estimateGelRotation, rotateGelImage } from './auto-geometry.js';
import { MAX_IMAGE_DIMENSION } from '../constants.js';

function detectSetup(image, standards, expectedLaneCount) {
  const detected = detectLanes({ ...image, expectedLaneCount });
  if (!detected || detected.peaks.length < 2) throw new Error('No clear lanes found. Adjust the crop or set dividers manually.');
  const overrides = createEmptyManualOverrides();
  Object.assign(overrides.laneSegmentation, { gelLeft: detected.gelLeft, gelRight: detected.gelRight, dividers: detected.dividers, dividerDone: true });
  const lanes = buildLanesFromManualSegmentation(overrides, image.width, image.height);
  const { signal } = buildQuantificationSignal(image.gray);
  const ladders = lanes.map(lane => {
    const result = detectLadderBands({ signal, width: image.width, height: image.height, lane, standards });
    const curve = result.fit?.coefficients;
    const curvature = curve ? Math.abs(curve[2] / curve[1]) : 0;
    return { ...result, laneIndex: lane.index + 1, score: 2 * result.bands.length - curvature - (result.fit?.rmse || 0) / Math.max(1, image.height * .01) };
  }).filter(ladder => ladder.bands.length >= 4).sort((a, b) => b.score - a.score);
  return { overrides, lanes, signal, ladders, detected };
}

// Interpolate between measured markers in log(MW), including curved migration.
// Do not search outside the measured ladder's range.
export function targetRowForMw(markers, mw) {
  const points = markers.slice().sort((a, b) => b.mw - a.mw);
  if (!(mw > 0) || points.length < 2 || mw > points[0].mw || mw < points.at(-1).mw) return null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (mw >= b.mw) return a.pixelY + (b.pixelY - a.pixelY) * Math.log(a.mw / mw) / Math.log(a.mw / b.mw);
  }
  return null;
}

export function findTargetWindows({ image, signal, lanes, ladder, targetMw }) {
  const expected = targetRowForMw(ladder.bands, targetMw);
  if (expected === null) return { windows: [], missing: [], outsideCalibration: true };
  const upper = targetRowForMw(ladder.bands, targetMw * 1.2), lower = targetRowForMw(ladder.bands, targetMw / 1.2);
  const radius = Math.max(3, upper === null ? 0 : expected - upper, lower === null ? 0 : lower - expected);
  const windows = [], missing = [];
  for (const lane of lanes.filter(lane => lane.index + 1 !== ladder.laneIndex)) {
    const rows = detectLadderBandRows({ signal, width: image.width, height: image.height, lane, count: 40 });
    const nearby = rows.filter(row => Math.abs(row - expected) <= radius).sort((a, b) => Math.abs(a - expected) - Math.abs(b - expected));
    if (!nearby.length || (nearby.length > 1 && Math.abs(nearby[1] - expected) - Math.abs(nearby[0] - expected) < Math.max(2, radius * .15))) {
      missing.push(lane.index + 1); continue;
    }
    const row = nearby[0], profile = computeLaneRowMeans({ signal, width: image.width, height: image.height, lane });
    const minimum = rollingMinimum(profile, Math.max(8, Math.round(image.height / 12)));
    const background = rollingMinimum(Float32Array.from(minimum, value => -value), Math.max(8, Math.round(image.height / 12)));
    const corrected = Float32Array.from(profile, (value, at) => value + background[at]);
    const threshold = corrected[row] * .1;
    let top = row, bottom = row;
    const limit = Math.max(4, Math.round(image.height * .06));
    while (top > Math.max(0, row - limit) && corrected[top - 1] > threshold && corrected[top - 1] <= corrected[top] * 1.05) top--;
    while (bottom < Math.min(image.height - 1, row + limit) && corrected[bottom + 1] > threshold && corrected[bottom + 1] <= corrected[bottom] * 1.05) bottom++;
    if (bottom <= top || row - top >= limit || bottom - row >= limit) { missing.push(lane.index + 1); continue; }
    windows.push({ laneIndex: lane.index + 1, bandTop: top, bandBottom: bottom });
  }
  return { windows, missing, outsideCalibration: false };
}

export function prepareAutomaticGel(image, { standards, expectedLaneCount = null, ladderLane = null, targetMw = null } = {}) {
  const orientation = estimateGelRotation(image);
  if (orientation.confidence < .12) throw new Error('No clear gel orientation found. Rotate and crop the image manually first.');
  const rotated = rotateGelImage(image, orientation.degrees, MAX_IMAGE_DIMENSION);
  const crop = cropGelRegion(rotated, expectedLaneCount);
  let prepared = crop.image, setup = detectSetup(prepared, standards, expectedLaneCount);
  const reversed = rotateGelImage(prepared, 180), reverseSetup = detectSetup(reversed, standards, expectedLaneCount);
  const bestScore = result => Math.max(0, ...result.ladders.map(ladder => ladder.score));
  let degrees = orientation.degrees;
  // A clearly better preset match can distinguish upside-down ladders. When
  // equivalent, keep the minimal rotation and explicitly request review.
  const directionClear = Math.abs(bestScore(reverseSetup) - bestScore(setup)) >= 1.5;
  if (bestScore(reverseSetup) > bestScore(setup) + 1.5) { prepared = reversed; setup = reverseSetup; degrees += 180; }
  const warnings = [];
  if (!directionClear) warnings.push('Check the gel direction; the ladder does not distinguish top from bottom clearly.');
  if (setup.detected.countMismatch) warnings.push('The detected lane count differs from the expected count.');
  if (setup.detected.inferredPeaks.length) warnings.push('Some lanes were inferred from spacing; check the dividers.');
  const selected = ladderLane ? setup.ladders.find(ladder => ladder.laneIndex === ladderLane) : setup.ladders[0];
  const ambiguous = !ladderLane && setup.ladders.length > 1 && setup.ladders[0].score - setup.ladders[1].score < 1.5;
  let target = null;
  if (!selected || ambiguous) {
    warnings.push(ambiguous ? 'Several lanes match the ladder. Enter its lane number and run again.' : 'No reliable ladder match. Choose the correct preset or mark the ladder manually.');
  } else {
    setup.overrides.ladderLane = selected.laneIndex;
    setup.overrides.ladderBands = selected.bands;
    if (targetMw > 0) {
      target = findTargetWindows({ image: prepared, signal: setup.signal, lanes: setup.lanes, ladder: selected, targetMw });
      Object.assign(setup.overrides.laneSegmentation, { perLaneBandEnabled: true, laneBandWindows: target.windows });
      if (target.outsideCalibration) warnings.push('Target MW is outside the measured ladder range. No band boundaries were placed.');
      else if (target.missing.length) warnings.push(`No unambiguous target band in lane(s): ${target.missing.join(', ')}.`);
    }
  }
  return { image: prepared, overrides: setup.overrides, rotation: degrees, crop: crop.bounds, laneCount: setup.lanes.length,
    ladderLane: setup.overrides.ladderLane, ladderBandCount: setup.overrides.ladderBands.length, target, warnings };
}
