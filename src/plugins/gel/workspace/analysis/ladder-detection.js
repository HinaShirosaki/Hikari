import { clamp } from '../shared.js';
import { computeProminence, findLocalMaxima } from './auto-lanes.js';
import { buildGaussianKernel } from './image-processing.js';
import { computeLaneRowMeans, rollingMinimum } from './lane-signal.js';
import { matchLadderBands } from './ladder-fit.js';

function median(values) {
  const sorted = Array.from(values).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length ? (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2 : 0;
}

function smooth(values, sigma) {
  const { kernel, radius } = buildGaussianKernel(sigma);
  const profile = Float32Array.from(values, (_, row) => {
    let sum = 0;
    for (let offset = -radius; offset <= radius; offset++) {
      sum += values[clamp(row + offset, 0, values.length - 1)] * kernel[offset + radius];
    }
    return sum;
  });
  // Propagate independent row noise through the smoothing kernel.
  const noiseGain = Math.sqrt(kernel.reduce((sum, weight) => sum + weight * weight, 0));
  return { profile, noiseGain };
}

function rowNoise(values, start = 1, end = values.length - 2, lag = 1, backgroundRows = null) {
  const differences = [];
  for (let row = Math.max(lag, start); row <= Math.min(values.length - 1 - lag, end); row++) {
    if (backgroundRows && (!backgroundRows[row - lag] || !backgroundRows[row] || !backgroundRows[row + lag])) continue;
    differences.push(values[row - lag] - 2 * values[row] + values[row + lag]);
  }
  const center = median(differences);
  // A second difference removes a sloping background. MAD tolerates band edges;
  // sqrt(6) is the noise gain of the [1, -2, 1] difference kernel.
  return 1.4826 * median(differences.map(value => Math.abs(value - center))) / Math.sqrt(6);
}

function valleyDepth(profile, first, second) {
  let valley = Infinity;
  for (let row = Math.min(first, second); row <= Math.max(first, second); row++) {
    valley = Math.min(valley, profile[row]);
  }
  return Math.min(profile[first], profile[second]) - valley;
}

function profileNoise(profile, sigma = 1, backgroundRows = null) {
  // Resizing/scanning can correlate neighboring rows. Wider-lag differences
  // prevent that smooth noise from masquerading as narrow, high-SNR peaks.
  return Math.max(...[1, 4, 8, Math.max(1, Math.round(3 * sigma))]
    .map(lag => rowNoise(profile, lag, profile.length - lag - 1, lag, backgroundRows)));
}

// Count is an upper limit, never evidence for an extra band. No expected spacing
// or migration curve is imposed: those change with gel concentration and type.
function detectLadderCandidates({ signal, width, height, lane, count, noiseMultiplier = 7, valleyMultiplier = 4 }) {
  if (!lane || !Number.isInteger(width) || width < 1 || !Number.isInteger(height)
    || height < 3 || signal?.length !== width * height || !Number.isFinite(count) || count < 1) return [];

  const rowMeans = computeLaneRowMeans({ signal, width, height, lane });
  if (!rowMeans.every(Number.isFinite)) return [];
  const fine = smooth(rowMeans, 0.65);
  // Morphological opening follows gradual background changes without smoothing
  // adjacent bands together. Keep this baseline separate from quantification.
  const backgroundRadius = Math.max(8, Math.round(height / 12));
  const minimum = rollingMinimum(fine.profile, backgroundRadius);
  const background = rollingMinimum(Float32Array.from(minimum, value => -value), backgroundRadius);
  const corrected = Float32Array.from(rowMeans, (value, row) => value + background[row]);
  const finest = smooth(corrected, 0.65).profile;
  // Dense ladders in a tight crop can occupy over half the wider-lag second
  // differences. Estimate noise on low-activity rows and their neighbors so
  // those measured bands do not become their own rejection threshold.
  const quietLimit = Array.from(corrected).sort((a, b) => a - b)[Math.floor(height * .55)];
  const peakSignal = corrected.reduce((max, value) => Math.max(max, value), 0);
  const backgroundRows = peakSignal > Math.max(1e-6, 50 * rowNoise(rowMeans))
    ? Array.from(corrected, value => value <= quietLimit) : null;
  const globalNoise = Math.max(rowNoise(rowMeans), profileNoise(rowMeans, 1, backgroundRows));
  const noiseWindow = Math.max(16, backgroundRadius);
  const tolerance = 1e-7;
  const seeds = findLocalMaxima(finest, 0, height - 1).map(row => ({
    row,
    noise: Math.max(globalNoise, rowNoise(rowMeans, row - noiseWindow, row + noiseWindow)),
    score: 0
  }));

  // Fine scales preserve compressed doublets; coarser scales accumulate evidence
  // for broad, faint bands. Each coarse peak supports only one fine-scale seed,
  // so a broad band cannot be counted repeatedly at different smoothing widths.
  const maxSigma = Math.max(1.1, Math.min(16, height / 30));
  for (let sigma = 0.65; sigma <= maxSigma; sigma *= 1.65) {
    const { profile, noiseGain } = smooth(corrected, sigma);
    const scaleNoise = Math.max(rowNoise(profile), profileNoise(profile, sigma, backgroundRows));
    for (const row of findLocalMaxima(profile, 0, height - 1)) {
      const nearby = seeds.filter(seed => Math.abs(seed.row - row) <= Math.max(1, 1.5 * sigma));
      const seed = nearby.sort((a, b) => finest[b.row] - finest[a.row])[0];
      if (!seed) continue;
      const prominence = computeProminence(profile, row, 0, height - 1);
      const noise = Math.max(tolerance, seed.noise * noiseGain, scaleNoise);
      if (prominence >= noiseMultiplier * noise) seed.score = Math.max(seed.score, prominence / noise);
    }
  }

  const kept = [];
  for (const seed of seeds.filter(seed => seed.score > 0).sort((a, b) => b.score - a.score || a.row - b.row)) {
    if (kept.length >= Math.floor(count)) break;
    // Resolve neighbors by the measured dip between them, rather than a fixed
    // pixel distance. Small plateau ripples stay one band; a shallow but real
    // trough can separate two bands even below the old image-height cutoff.
    if (kept.every(other => Math.abs(other.row - seed.row) >= 2
      && valleyDepth(finest, other.row, seed.row) > Math.max(tolerance, valleyMultiplier * Math.max(seed.noise, other.noise) * fine.noiseGain))) {
      kept.push(seed);
    }
  }
  return kept.sort((a, b) => a.row - b.row);
}

export function detectLadderBandRows(options) {
  return detectLadderCandidates(options).map(peak => peak.row);
}

export function detectLadderBands({ standards = [], ...options }) {
  const candidates = detectLadderCandidates({ ...options, count: Math.min(40, standards.length + 6), noiseMultiplier: 4.5, valleyMultiplier: 3.5 });
  return matchLadderBands(candidates, standards, options.height);
}
