// Match measured peaks to preset sizes, with gaps on either side of the match.
// Fit position against normalized log(MW). A bounded quadratic allows unequal
// compression across the gel while keeping migration strictly monotonic.
function predict(model, t) {
  return model[0] + model[1] * t + model[2] * t * (1 - t);
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted.length ? (sorted[Math.floor(sorted.length / 2)] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2 : 0;
}

function curvePenalty(model, count) {
  return Math.abs(model[2]) > 1e-6 ? 1.5 + count * 0.3 * (model[2] / model[1]) ** 2 : 0;
}

function align(candidates, positions, height, maxTolerance = Infinity) {
  const columns = positions.length + 1;
  const scores = new Float64Array((candidates.length + 1) * columns);
  const steps = new Uint8Array(scores.length);
  for (let j = 1; j < columns; j++) { scores[j] = -0.8 * j; steps[j] = 2; }
  for (let i = 1; i <= candidates.length; i++) {
    scores[i * columns] = -0.15 * i;
    steps[i * columns] = 1;
    for (let j = 1; j < columns; j++) {
      const index = i * columns + j;
      const skipPeak = scores[index - columns] - 0.15;
      const skipStandard = scores[index - 1] - 0.8;
      scores[index] = Math.max(skipPeak, skipStandard);
      steps[index] = skipPeak >= skipStandard ? 1 : 2;
      const gap = Math.min(j > 1 ? positions[j - 1] - positions[j - 2] : Infinity,
        j < positions.length ? positions[j] - positions[j - 1] : Infinity);
      const tolerance = Math.max(1.25, Math.min(maxTolerance, height * 0.012, gap * 0.18));
      const residual = (candidates[i - 1].row - positions[j - 1]) / tolerance;
      if (Math.abs(residual) > 2.5) continue;
      const evidence = Math.min(1, 0.5 * Math.log1p(candidates[i - 1].score / 4.5));
      const matched = scores[index - columns - 1] + 4 + evidence - 2 * residual * residual;
      if (matched > scores[index]) { scores[index] = matched; steps[index] = 3; }
    }
  }
  const pairs = [];
  let i = candidates.length, j = positions.length;
  while (i || j) {
    const step = steps[i * columns + j];
    if (step === 3) { pairs.push([i - 1, j - 1]); i--; j--; }
    else if (step === 1) i--;
    else j--;
  }
  return { score: scores[scores.length - 1], pairs: pairs.reverse() };
}

function refit(candidates, sizes, pairs, quadratic) {
  const dimension = quadratic ? 3 : 2;
  const matrix = Array.from({ length: dimension }, () => new Array(dimension + 1).fill(0));
  for (const [i, j] of pairs) {
    const t = sizes[j].t, basis = [1, t, t * (1 - t)];
    for (let row = 0; row < dimension; row++) {
      for (let col = 0; col < dimension; col++) matrix[row][col] += basis[row] * basis[col];
      matrix[row][dimension] += basis[row] * candidates[i].row;
    }
  }
  for (let col = 0; col < dimension; col++) {
    const pivot = matrix.slice(col).reduce((best, row, index) => Math.abs(row[col]) > Math.abs(matrix[best][col]) ? col + index : best, col);
    [matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]];
    const divisor = matrix[col][col];
    if (Math.abs(divisor) < 1e-10) return null;
    for (let j = col; j <= dimension; j++) matrix[col][j] /= divisor;
    for (let row = 0; row < dimension; row++) {
      if (row === col) continue;
      const factor = matrix[row][col];
      for (let j = col; j <= dimension; j++) matrix[row][j] -= factor * matrix[col][j];
    }
  }
  const model = [matrix[0][dimension], matrix[1][dimension], quadratic ? matrix[2][dimension] : 0];
  return model[1] > 0 && Math.abs(model[2]) <= 0.85 * model[1] ? model : null;
}

export function matchLadderBands(candidates, standards, height) {
  const ordered = candidates.slice().sort((a, b) => a.row - b.row);
  const weights = [...new Set(standards.filter(mw => Number.isFinite(mw) && mw > 0))].sort((a, b) => b - a);
  const empty = { bands: [], fit: null };
  if (!ordered.length || weights.length < 2) return empty;
  if (weights.length <= 3) return ordered.length === weights.length
    ? { bands: ordered.map((peak, index) => ({ pixelY: peak.row, mw: weights[index] })), fit: null } : empty;
  if (ordered.length < 4) return empty;
  const logTop = Math.log10(weights[0]);
  const logRange = logTop - Math.log10(weights[weights.length - 1]);
  const sizes = weights.map(mw => ({ mw, t: (logTop - Math.log10(mw)) / logRange }));
  const pool = [];
  function evaluate(model) {
    if (!model) return;
    const positions = sizes.map(size => predict(model, size.t));
    if (positions[0] < -height / 2 || positions[positions.length - 1] > height * 1.5) return;
    const result = align(ordered, positions, height);
    // Prefer the simpler log-linear curve unless curvature improves alignment.
    const score = result.score - curvePenalty(model, result.pairs.length);
    const key = result.pairs.map(pair => pair.join(':')).join(',');
    const existing = pool.findIndex(item => item.key === key);
    if (existing >= 0 && pool[existing].score >= score) return;
    if (existing >= 0) pool.splice(existing, 1);
    pool.push({ ...result, model, score, key });
    pool.sort((a, b) => b.score - a.score);
    if (pool.length > 16) pool.pop();
  }
  // Bounded hypotheses tolerate missing end bands and a few strong artifacts.
  // Interior omissions and extra peaks are handled by the sequence alignment.
  const peakEnds = Math.min(4, Math.ceil(ordered.length / 2));
  const sizeEnds = Math.min(3, Math.ceil(sizes.length / 2));
  for (let first = 0; first < peakEnds; first++) for (let last = ordered.length - peakEnds; last < ordered.length; last++) {
    if (last <= first) continue;
    for (let top = 0; top < sizeEnds; top++) for (let bottom = sizes.length - sizeEnds; bottom < sizes.length; bottom++) {
      for (const curve of [-.8, -.6, -.4, -.2, 0, .2, .4, .6, .8]) {
        const transform = t => t + curve * t * (1 - t);
        const span = (ordered[last].row - ordered[first].row) / (transform(sizes[bottom].t) - transform(sizes[top].t));
        evaluate([ordered[first].row - span * transform(sizes[top].t), span, curve * span]);
      }
    }
  }
  for (let iteration = 0; iteration < 3; iteration++) for (const hypothesis of pool.slice()) {
    evaluate(refit(ordered, sizes, hypothesis.pairs, false));
    if (hypothesis.pairs.length >= 5) evaluate(refit(ordered, sizes, hypothesis.pairs, true));
  }
  // Tighten the final match to the actual fit residuals. A broad search window
  // must not admit a strong artifact merely because it is near an absent band.
  const refined = pool.map(hypothesis => {
    let { model, pairs } = hypothesis;
    let result = hypothesis;
    for (let iteration = 0; iteration < 3; iteration++) {
      model = refit(ordered, sizes, pairs, Math.abs(model[2]) > 1e-6 && pairs.length >= 5) || model;
      const residuals = pairs.map(([i, j]) => ordered[i].row - predict(model, sizes[j].t));
      const center = median(residuals);
      const deviation = 1.4826 * median(residuals.map(value => Math.abs(value - center)));
      const tolerance = Math.max(1.5, Math.min(height * 0.006, 2 * deviation));
      result = align(ordered, sizes.map(size => predict(model, size.t)), height, tolerance);
      pairs = result.pairs;
    }
    model = refit(ordered, sizes, pairs, Math.abs(model[2]) > 1e-6 && pairs.length >= 5) || model;
    return { ...result, model, score: result.score - curvePenalty(model, pairs.length) };
  }).sort((a, b) => b.score - a.score);
  const best = refined[0];
  // The MW pattern alone cannot turn noise into bands. Require several matches
  // and at least two peaks that also clear the independent detection threshold.
  if (!best || best.pairs.length < Math.max(4, Math.ceil(weights.length / 2))
    || best.pairs.filter(([i]) => ordered[i].score >= 7).length < 2) return empty;
  const bands = best.pairs.map(([i, j]) => ({ pixelY: ordered[i].row, mw: sizes[j].mw }));
  const rmse = Math.sqrt(best.pairs.reduce((sum, [i, j]) => sum + (ordered[i].row - predict(best.model, sizes[j].t)) ** 2, 0) / bands.length);
  return { bands, fit: { kind: Math.abs(best.model[2]) > 1e-6 ? 'quadratic-log-mw' : 'linear-log-mw', rmse, coefficients: best.model } };
}
