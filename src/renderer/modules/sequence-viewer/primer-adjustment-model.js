import { primerFeatureSequence } from './primer-hover.js';
import { getFeatureDnaFragmentRange } from './dna-fragments.js';
import { normalizeTopology, reverseComplementIupac } from './shared.js';
import { orientedBase, primerResizeWindow, resizePrimerInterval } from './cloning-design/primer-annealing-model.js';

const mod = (value, length) => ((value % length) + length) % length;
const exact = (a, b) => /^[ACGT]$/.test(a) && a === b;

export function primerSiteAlignment(feature, record) {
  const sequence = primerFeatureSequence(feature, record.sequence);
  const span = getFeatureDnaFragmentRange(feature, record);
  const parts = feature.segments || [];
  if (!span || parts.reduce((sum, part) => sum + part.end - part.start, 0) !== span.end - span.start
    || sequence.length < span.end - span.start) throw new Error('The primer must have one contiguous binding site.');
  const savedOffset = Number(feature.qualifiers?.primer_binding_offset);
  const offset = Number.isInteger(savedOffset) && savedOffset >= 0 ? savedOffset : sequence.length - (span.end - span.start);
  if (offset + span.end - span.start > sequence.length) throw new Error('The primer oligo is shorter than its annotated binding site.');
  const strand = feature.strand === -1 ? -1 : 1;
  const start = (strand === 1 ? span.start : record.sequence.length - span.end) - offset;
  return alignmentAt(sequence, record, strand, start, offset, offset + span.end - span.start);
}

function alignmentAt(sequence, record, strand, start, bindingStart = 0, bindingEnd = sequence.length) {
  return { strand, start, end: start + sequence.length, ambiguous: false, siteCount: 1,
    columns: [...sequence].map((base, primerIndex) => {
      const targetIndex = start + primerIndex;
      const referenceBase = orientedBase(record, targetIndex, strand);
      const within = primerIndex >= bindingStart && primerIndex < bindingEnd;
      return { base, primerIndex, targetIndex, referenceBase,
        paired: within && exact(base, referenceBase), unpaired: !within || !referenceBase };
    }) };
}

// A foreign template must match the end being extended, not whichever internal
// portion happens to win a local alignment. The annotated local site is fixed.
export function primerEndAlignment(sequence, template, side, localAlignment = null) {
  if (localAlignment) return localAlignment;
  const strands = [template.sequence.toUpperCase(), reverseComplementIupac(template.sequence)];
  const circular = normalizeTopology(template.topology) === 'circular';
  for (let size = Math.min(sequence.length, template.sequence.length); size >= 8; size--) {
    const offset = side === '5' ? 0 : sequence.length - size;
    const end = sequence.slice(offset, offset + size);
    if (!/^[ACGT]+$/.test(end)) continue;
    const hits = strands.flatMap((strand, index) => {
      const haystack = circular ? strand + strand.slice(0, size - 1) : strand;
      const start = haystack.indexOf(end);
      if (start < 0 || start >= strand.length) return [];
      const next = haystack.indexOf(end, start + 1);
      return [{ start, strand: index === 0 ? 1 : -1, ambiguous: next >= 0 && next < strand.length }];
    });
    if (!hits.length) continue;
    if (hits.length > 1 || hits[0].ambiguous) return null;
    return alignmentAt(sequence, template, hits[0].strand, hits[0].start - offset, offset, offset + size);
  }
  return null;
}

export function primerAdjustmentWindow(primer, templates, alignments) {
  const flanks = {};
  for (const side of ['5', '3']) {
    const alignment = alignments[side];
    const end = side === '5' ? alignment?.columns.slice(0, 8) : alignment?.columns.slice(-8);
    // Unpaired tails are never extended using the DNA underneath the tail.
    const matchesEnd = end?.length === 8 && end.every(column => column.paired);
    const flank = primerResizeWindow(primer, templates[side], matchesEnd ? alignment : null);
    const ordered = side === '5' ? alignment?.columns : alignment?.columns.toReversed();
    const matchedLength = ordered?.findIndex(column => !column.paired) ?? 0;
    const pairedEnd = matchedLength === -1 ? primer.sequence.length : matchedLength;
    const available = Math.max(0, templates[side].sequence.length - pairedEnd);
    flanks[side] = { ...flank,
      upstream: flank.sequence.slice(Math.max(0, flank.origin - available), flank.origin),
      downstream: flank.sequence.slice(flank.origin + primer.sequence.length, flank.origin + primer.sequence.length + available) };
  }
  const five = flanks['5'], three = flanks['3'];
  const upstream = five.upstream;
  const downstream = three.downstream;
  return { ...five, sequence: upstream + primer.sequence + downstream, origin: upstream.length,
    minStart: upstream.length ? -upstream.length : 0, maxEnd: primer.sequence.length + downstream.length,
    maxLength: Math.max(primer.sequence.length, Math.min(120,
      templates['5'] === templates['3'] ? templates['5'].sequence.length : 120)) };
}

export function adjustedPrimerFeature(feature, record, range, window, siteAlignment) {
  const primer = resizePrimerInterval({ name: feature.name, sequence: primerFeatureSequence(feature, record.sequence) }, range, window);
  const original = siteAlignment.columns.filter(column => !column.unpaired);
  let start = Math.max(range.start, original[0].primerIndex);
  let end = Math.min(range.end, original.at(-1).primerIndex + 1);
  const first = siteAlignment.columns[0].targetIndex;
  // Grow the footprint only where the new bases actually match this record.
  // The other end can come from a different DNA, and stays in the stored oligo.
  const matches = index => exact(primer.sequence[index - range.start], orientedBase(record, first + index, siteAlignment.strand));
  while (start > range.start && matches(start - 1)) start--;
  while (end < range.end && matches(end)) end++;
  if (end - start < Math.min(8, original.length)) throw new Error('Keep at least eight bases of the annotated binding site.');
  const length = record.sequence.length;
  let left = siteAlignment.strand === 1 ? first + start : length - first - end;
  let right = left + end - start;
  if (normalizeTopology(record.topology) !== 'circular' && (left < 0 || right > length)) throw new Error('The binding site extends beyond this linear DNA.');
  left = mod(left, length); right = left + end - start;
  const segments = right <= length ? [{ start: left, end: right }]
    : [{ start: left, end: length }, { start: 0, end: right - length }];
  return { ...feature, primerSequence: primer.sequence, segments, locationText: '',
    qualifiers: { ...feature.qualifiers, primer_binding_offset: String(start - range.start) } };
}
