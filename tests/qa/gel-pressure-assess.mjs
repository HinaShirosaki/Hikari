import { buildLanesFromManualSegmentation } from '../../src/plugins/gel/workspace/analysis/manual-lanes.js';

const wrap = degrees => ((degrees + 180) % 360 + 360) % 360 - 180;
const fraction = (count, total) => total ? count / total : null;

// Replay the reported image transform on independent truth coordinates. The
// oracle never detects a band or derives truth from the production profiles.
export function analysisPoint(truth, result, point) {
  const angle = ((result.rotation + 90) % 180 + 180) % 180 - 90;
  const flip = Math.abs(wrap(result.rotation - angle)) > 90;
  const radians = angle * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
  const fullWidth = Math.round(Math.abs(truth.width * c) + Math.abs(truth.height * s));
  const fullHeight = Math.round(Math.abs(truth.width * s) + Math.abs(truth.height * c));
  const scale = Math.min(1, 1400 / Math.max(fullWidth, fullHeight));
  const width = Math.max(1, Math.round(fullWidth * scale)), height = Math.max(1, Math.round(fullHeight * scale));
  const dx = point.x - (truth.width - 1) / 2, dy = point.y - (truth.height - 1) / 2;
  let x = (c * dx - s * dy) * scale + (width - 1) / 2 - result.crop.left;
  let y = (s * dx + c * dy) * scale + (height - 1) / 2 - result.crop.top;
  if (flip) { x = result.image.width - 1 - x; y = result.image.height - 1 - y; }
  return { x, y };
}

export function assessGel(truth, result, error = null) {
  const issues = [], metrics = {};
  const expectedTargets = truth.bands.filter(band => band.kind === 'target');
  metrics.expectedTargets = expectedTargets.length;
  if (error) {
    const declined = /No clear (gel orientation|lanes|gel region) found/.test(error.message || error);
    const negative = truth.expectation === 'abstain';
    return { status: negative && declined ? 'pass' : declined ? 'review' : 'fail',
      issues: [String(error.message || error)], metrics: { ...metrics, correctTargets: 0, falseTargets: 0, missedTargets: expectedTargets.length,
        targetRecall: expectedTargets.length ? 0 : null, targetPrecision: null }, runtimeError: !declined, declined };
  }
  const map = point => analysisPoint(truth, result, point);
  const { width, height } = result.image;
  const lanes = buildLanesFromManualSegmentation(result.overrides, width, height) || [];
  const physical = truth.lanes.map(lane => ({ ...lane, point: map(lane.center) })).sort((a, b) => a.point.x - b.point.x);
  const detectedToPhysical = lanes.map(lane => {
    const nearest = physical.slice().sort((a, b) => Math.abs(a.point.x - lane.center) - Math.abs(b.point.x - lane.center))[0];
    const spacing = Math.max(1, truth.baseWidth / truth.laneCount);
    return nearest && Math.abs(nearest.point.x - lane.center) < spacing * .5 ? nearest.id : null;
  });
  const finite = Number.isFinite(result.rotation) && width > 0 && height > 0
    && result.overrides.ladderBands.every(band => Number.isFinite(band.pixelY) && band.pixelY >= 0 && band.pixelY < height && band.mw > 0)
    && result.overrides.laneSegmentation.laneBandWindows.every(window => Number.isFinite(window.bandTop) && Number.isFinite(window.bandBottom)
      && window.bandTop >= 0 && window.bandBottom < height && window.bandBottom > window.bandTop);
  if (!finite) issues.push('Invalid or out-of-bounds geometry');
  metrics.laneCount = lanes.length; metrics.expectedLanes = truth.laneCount;
  metrics.rotationErrorDegrees = Math.abs(wrap(truth.globalRotation + result.rotation));
  if (metrics.rotationErrorDegrees > 3) issues.push(`Orientation error ${metrics.rotationErrorDegrees.toFixed(2)}°`);
  if (lanes.length !== truth.laneCount) issues.push(`Lane count ${lanes.length}/${truth.laneCount}`);
  let cropKept = 0, laneKept = 0, supportCount = 0;
  for (const band of truth.bands) for (const sourcePoint of band.support) {
    const point = map(sourcePoint); supportCount++;
    const inside = point.x >= -.5 && point.y >= -.5 && point.x < width - .5 && point.y < height - .5;
    if (inside) cropKept++;
    const lane = lanes.find((_, i) => detectedToPhysical[i] === band.laneId);
    if (inside && lane && point.x >= lane.xStart - .5 && point.x <= lane.xEnd + .5) laneKept++;
  }
  metrics.cropRetention = fraction(cropKept, supportCount); metrics.laneSignalCoverage = fraction(laneKept, supportCount);
  if (metrics.cropRetention !== null && metrics.cropRetention < .98) issues.push(`Crop retains ${(100 * metrics.cropRetention).toFixed(1)}% of truth band support`);
  if (metrics.laneSignalCoverage !== null && metrics.laneSignalCoverage < .90) issues.push(`Lane geometry covers ${(100 * metrics.laneSignalCoverage).toFixed(1)}% of truth band support`);
  const ladderId = detectedToPhysical[(result.ladderLane || 0) - 1];
  metrics.ladderCorrect = truth.ladderIds.includes(ladderId);
  const expectedMarkers = truth.bands.filter(band => band.kind === 'ladder' && band.laneId === ladderId);
  let correctMarkers = 0;
  const matchedMarkers = new Set();
  for (const marker of result.overrides.ladderBands) {
    const nearest = expectedMarkers.find(band => Math.abs(Math.log(band.mw / marker.mw)) < .001
      && Math.abs(map(band.center).y - marker.pixelY) <= Math.max(3, height * .008));
    if (nearest && !matchedMarkers.has(nearest.mw)) { correctMarkers++; matchedMarkers.add(nearest.mw); }
  }
  metrics.correctMarkers = correctMarkers; metrics.assignedMarkers = result.overrides.ladderBands.length;
  metrics.markerPrecision = fraction(correctMarkers, metrics.assignedMarkers);
  metrics.markerRecall = fraction(correctMarkers, expectedMarkers.length);
  metrics.wrongMarkers = metrics.assignedMarkers - correctMarkers;
  if (result.ladderLane && !metrics.ladderCorrect) issues.push('Incorrect ladder lane');
  if (!result.ladderLane && truth.expectation === 'detect') issues.push('Ladder not assigned');
  if (metrics.wrongMarkers) issues.push(`${metrics.wrongMarkers} incorrect MW labels`);
  if (truth.expectation === 'detect' && result.ladderLane && metrics.markerRecall < .6) issues.push('Less than 60% of true ladder markers recovered');
  const targetMatches = [];
  let correctTargets = 0, falseTargets = 0;
  const found = new Set();
  for (const window of result.overrides.laneSegmentation.laneBandWindows) {
    const id = detectedToPhysical[window.laneIndex - 1];
    const target = expectedTargets.find(band => band.laneId === id);
    const bandCenter = (window.bandTop + window.bandBottom) / 2;
    let correct = false, iou = 0, centerError = null;
    if (target) {
      const points = target.support.map(map), center = map(target.center);
      const top = Math.min(...points.map(point => point.y)), bottom = Math.max(...points.map(point => point.y));
      const intersection = Math.max(0, Math.min(bottom, window.bandBottom + .5) - Math.max(top, window.bandTop - .5));
      iou = intersection / (Math.max(bottom, window.bandBottom + .5) - Math.min(top, window.bandTop - .5));
      centerError = Math.abs(bandCenter - center.y);
      correct = centerError <= Math.max(3, target.sigma * 1.5) && iou >= .5 && !found.has(id);
    }
    if (correct) { correctTargets++; found.add(id); } else falseTargets++;
    targetMatches.push({ laneIndex: window.laneIndex, physicalLaneId: id, correct, iou, centerError });
  }
  Object.assign(metrics, { correctTargets, falseTargets, missedTargets: expectedTargets.length - correctTargets,
    targetRecall: fraction(correctTargets, expectedTargets.length), targetPrecision: fraction(correctTargets, correctTargets + falseTargets) });
  if (falseTargets) issues.push(`${falseTargets} false or poorly bounded target selections`);
  if (metrics.targetRecall !== null && metrics.targetRecall < .8) issues.push(`Target recall ${(metrics.targetRecall * 100).toFixed(1)}%`);
  if (truth.expectation === 'abstain') {
    const refused = !result.ladderLane && !metrics.assignedMarkers && !result.overrides.laneSegmentation.laneBandWindows.length;
    return { status: refused && finite ? 'pass' : 'fail', metrics, targetMatches, runtimeError: false, declined: refused,
      issues: refused ? [] : ['Negative control received a calibration or target selection', ...issues] };
  }
  const unsafe = !finite || metrics.wrongMarkers > 0 || falseTargets > 0 || (result.ladderLane && !metrics.ladderCorrect);
  const reviewed = result.warnings.length > 0;
  return { status: !issues.length ? 'pass' : !unsafe && reviewed ? 'review' : 'fail', metrics, issues, targetMatches,
    runtimeError: false, declined: !result.ladderLane };
}
