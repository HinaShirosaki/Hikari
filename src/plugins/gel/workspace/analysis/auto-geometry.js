import { detectLanes } from './auto-lanes.js';
import { clamp } from '../shared.js';

function median(values) {
  const sorted = Array.from(values).sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] || 0;
}

// Band edges are longer than their vertical ends. Vote for the rotation that
// makes those edges horizontal. Opposite directions need the ladder MW pattern.
export function estimateGelRotation({ gray, width, height }) {
  const stride = Math.max(1, Math.ceil(Math.max(width, height) / 500));
  const votes = new Float64Array(180);
  const edges = [];
  let total = 0;
  for (let y = stride; y < height - stride; y += stride) {
    for (let x = stride; x < width - stride; x += stride) {
      const gx = gray[y * width + x + stride] - gray[y * width + x - stride];
      const gy = gray[(y + stride) * width + x] - gray[(y - stride) * width + x];
      const weight = gx * gx + gy * gy;
      if (weight < 1e-6) continue;
      const angle = ((90 - Math.atan2(gy, gx) * 180 / Math.PI) % 180 + 180) % 180;
      for (let delta = -4; delta <= 4; delta++) {
        votes[(Math.round(angle) + delta + 180) % 180] += weight * Math.exp(-delta * delta / 8);
      }
      total += weight;
      edges.push([x - width / 2, y - height / 2, weight]);
    }
  }
  let best = 0;
  for (let i = 1; i < votes.length; i++) if (votes[i] > votes[best]) best = i;
  let angle = best > 90 ? best - 180 : best;
  // Gradient angles are biased by sampling across a thin band. Refine with
  // projected edge energy: a straight band concentrates its edges in two rows.
  let bestEnergy = -Infinity;
  const radius = Math.ceil(Math.hypot(width, height) / 2) + 4;
  for (let degrees = angle - 4; degrees <= angle + 4; degrees += .25) {
    const sin = Math.sin(degrees * Math.PI / 180), cos = Math.cos(degrees * Math.PI / 180);
    const projection = new Float64Array(radius * 2 + 2);
    for (const [x, y, weight] of edges) {
      const row = sin * x + cos * y + radius, index = Math.floor(row), fraction = row - index;
      projection[index] += weight * (1 - fraction); projection[index + 1] += weight * fraction;
    }
    const energy = projection.reduce((sum, value) => sum + value * value, 0);
    if (energy > bestEnergy) { bestEnergy = energy; best = degrees; }
  }
  angle = ((best + 90) % 180 + 180) % 180 - 90;
  return { degrees: Math.abs(angle) < .25 ? 0 : angle, confidence: total ? Math.max(...votes) / total : 0 };
}

// Inverse-map both display pixels and float source pixels through the same
// transform. Quantification of a 16-bit TIFF never goes through its 8-bit PNG.
export function rotateGelImage(image, degrees, maxDimension = Infinity) {
  if (!degrees && Math.max(image.width, image.height) <= maxDimension) return image;
  const radians = degrees * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
  const fullWidth = Math.round(Math.abs(image.width * cos) + Math.abs(image.height * sin));
  const fullHeight = Math.round(Math.abs(image.width * sin) + Math.abs(image.height * cos));
  const scale = Math.min(1, maxDimension / Math.max(fullWidth, fullHeight));
  const width = Math.max(1, Math.round(fullWidth * scale)), height = Math.max(1, Math.round(fullHeight * scale));
  const gray = new Float32Array(width * height), data = image.imageData ? new Uint8ClampedArray(width * height * 4) : null;
  const background = median(image.gray.filter((_, i) => i % Math.max(1, Math.floor(image.gray.length / 1000)) === 0));
  const fill = [0, 1, 2].map(channel => image.imageData
    ? median(Array.from({ length: 200 }, (_, i) => image.imageData.data[Math.min(image.gray.length - 1, Math.floor(i * image.gray.length / 200)) * 4 + channel])) : background * 255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = (x - (width - 1) / 2) / scale, dy = (y - (height - 1) / 2) / scale;
    const sx = cos * dx + sin * dy + (image.width - 1) / 2;
    const sy = -sin * dx + cos * dy + (image.height - 1) / 2;
    const index = y * width + x;
    const inside = sx >= -1e-6 && sy >= -1e-6 && sx <= image.width - 1 + 1e-6 && sy <= image.height - 1 + 1e-6;
    if (!inside) {
      gray[index] = background;
      if (data) data.set([...fill, 255], index * 4);
      continue;
    }
    const px = clamp(sx, 0, image.width - 1), py = clamp(sy, 0, image.height - 1);
    const x0 = Math.floor(px), y0 = Math.floor(py), x1 = Math.min(x0 + 1, image.width - 1), y1 = Math.min(y0 + 1, image.height - 1);
    const fx = px - x0, fy = py - y0;
    const indices = [y0 * image.width + x0, y0 * image.width + x1, y1 * image.width + x0, y1 * image.width + x1];
    const weights = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
    gray[index] = indices.reduce((sum, at, i) => sum + image.gray[at] * weights[i], 0);
    if (data) for (let c = 0; c < 4; c++) data[index * 4 + c] = indices.reduce((sum, at, i) => sum + image.imageData.data[at * 4 + c] * weights[i], 0);
  }
  return { ...image, width, height, gray, imageData: data ? { width, height, data } : undefined };
}

export function cropGelRegion(image, expectedLaneCount = null) {
  const detected = detectLanes({ ...image, expectedLaneCount });
  if (!detected || detected.peaks.length < 2) throw new Error('No clear lanes found. Adjust the crop or set dividers manually.');
  const marginX = Math.max(4, Math.round(image.width * .02));
  const marginY = Math.max(12, Math.round(image.height * .04));
  const left = Math.max(0, detected.gelLeft - marginX), right = Math.min(image.width - 1, detected.gelRight + marginX);
  const top = Math.max(0, detected.bandTop - marginY), bottom = Math.min(image.height - 1, detected.bandBottom + marginY);
  const width = right - left + 1, height = bottom - top + 1;
  if (width < 12 || height < 12) throw new Error('No clear gel region found. Adjust the crop manually.');
  const gray = new Float32Array(width * height), data = image.imageData ? new Uint8ClampedArray(width * height * 4) : null;
  for (let y = 0; y < height; y++) {
    const start = (y + top) * image.width + left;
    gray.set(image.gray.subarray(start, start + width), y * width);
    if (data) data.set(image.imageData.data.subarray(start * 4, (start + width) * 4), y * width * 4);
  }
  return { image: { ...image, width, height, gray, imageData: data ? { width, height, data } : undefined }, bounds: { left, top, width, height } };
}
