// Recognize arrow geometry without requiring a particular layer name or SVG
// primitive. Figura permits filled triangles and stroked, open arrowheads.
const attribute = (tag, name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1];
const numbers = value => value.match(/[-+]?(?:\d*\.?\d+)(?:e[-+]?\d+)?/gi) || [];

function threePointPath(value) {
  const tokens = value.match(/[a-z]|[-+]?(?:\d*\.?\d+)(?:e[-+]?\d+)?/gi) || [];
  if (!/^[mM]$/.test(tokens[0] || '')) return null;
  let command = tokens[0], cursor = 1;
  const points = [];
  while (points.length < 3) {
    if (points.length && /^[lL]$/.test(tokens[cursor] || '')) command = tokens[cursor++];
    const x = Number(tokens[cursor++]), y = Number(tokens[cursor++]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const previous = points.at(-1) || [0, 0];
    points.push(command === command.toLowerCase() ? [previous[0] + x, previous[1] + y] : [x, y]);
    if (points.length === 1) command = command === 'm' ? 'l' : 'L';
  }
  const closed = /^[zZ]$/.test(tokens[cursor] || '');
  if (cursor + Number(closed) !== tokens.length) return null;
  const [a, b, c] = points;
  if (Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) < 1e-8) return null;
  return { closed };
}

function isPathwayConnection(object) {
  if (object.type !== 'vector') return false;
  if (/\blegend\b/i.test(`${object.id} ${object.name}`)) return false;
  const svg = object.svg || '';
  if (/\bmarker-(?:start|end)\s*=/.test(svg) || /arrow|connector|inhibit/i.test(`${object.id} ${object.name}`)) return true;
  const shapes = [...svg.matchAll(/<(path|line|polyline|polygon)\b[^>]*>/gi)];
  const isShaft = ([tag, kind]) => kind.toLowerCase() !== 'polygon'
    && attribute(tag, 'stroke') && attribute(tag, 'stroke') !== 'none'
    && (kind.toLowerCase() !== 'path' || !/z/i.test(attribute(tag, 'd') || ''));
  return shapes.some(([tag, kind], index) => {
    const path = kind.toLowerCase() === 'path' ? threePointPath(attribute(tag, 'd') || '') : null;
    const filled = attribute(tag, 'fill') !== 'none'
      && (kind.toLowerCase() === 'polygon' ? numbers(attribute(tag, 'points') || '').length === 6 : path?.closed);
    const open = path && !path.closed && attribute(tag, 'fill') === 'none' && isShaft([tag, kind]);
    return (filled || open) && shapes.some((shape, other) => other !== index && isShaft(shape));
  });
}

module.exports = { isPathwayConnection };
