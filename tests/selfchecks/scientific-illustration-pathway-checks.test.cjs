const test = require('node:test');
const assert = require('node:assert/strict');
const { isPathwayConnection } = require('../qa/scientific-illustration-pathway-checks.cjs');
const vector = svg => ({ type: 'vector', id: 'reaction-1', name: 'RAF activates MEK', svg });
const shaft = '<path d="M0 0 L0 100" fill="none" stroke="#123456"/>';

test('pathway checks recognize filled path and polygon heads with an open shaft', () => {
  for (const head of [
    '<path d="M0 100L5 90L-5 90Z" fill="#123456"/>',
    '<path d="M 0 100 L 5 90 L -5 90 Z" fill="#123456"/>',
    '<path transform="translate(100 100) rotate(-37)" d="M -21 -10 L 0 0 -21 10 Z" fill="#123456"/>',
    '<path d="m 0 100 l 5 -10 -10 0 z" fill="#123456"/>',
    '<polygon points="0,100 5,90 -5,90" fill="#123456"/>'
  ]) assert.equal(isPathwayConnection(vector(`<svg>${shaft}${head}</svg>`)), true);
});

test('pathway checks recognize open stroked heads with a separate curved shaft', () => {
  const curve = '<path d="M 12 56 C 71 56 132 40 217 45" fill="none" stroke="#123456"/>';
  for (const head of [
    '<g transform="translate(217 45)"><path d="M -22 -11 L 0 0 L -22 11" fill="none" stroke="#123456"/></g>',
    '<path d="M 185 342 L 205 349 L 197 328" fill="none" stroke="#123456"/>'
  ]) assert.equal(isPathwayConnection(vector(`<svg>${curve}${head}</svg>`)), true);
});

test('pathway checks do not count a line, isolated triangle, closed shape or raster as an arrow', () => {
  for (const content of [shaft, '<path d="M0 100L5 90L-5 90Z"/>',
    `${shaft}<path d="M0 0L10 0L10 10L0 10Z"/>`,
    '<path d="M -22 -11 L 0 0 L -22 11" fill="none" stroke="#123456"/>',
    `${shaft}<path d="M0 10 L0 20 L0 30" fill="none" stroke="#123456"/>`,
    `${shaft}<path d="M0 100L5 90L-5 90Z" fill="none"/>`]) {
    assert.equal(isPathwayConnection(vector(`<svg>${content}</svg>`)), false);
  }
  assert.equal(isPathwayConnection({ type: 'raster', name: 'arrow' }), false);
  assert.equal(isPathwayConnection({ ...vector(shaft), id: 'legend-arrow-0', name: 'Migration arrow sample' }), false);
});
