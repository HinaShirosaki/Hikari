// Ownerless workflow definitions shared by every authenticated server account.
export const MAX_TEMPLATES = 2000;
export const MAX_TEMPLATE_BYTES = 8 * 1024 * 1024;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const fail = () => { throw new Error('Invalid shared workflow template.'); };
export const templateId = value => typeof value === 'string' && value.length > 0 && value.length <= 220 && !['__proto__', 'prototype', 'constructor'].includes(value);
function text(value, max, fallback = '') { if (value == null) return fallback; if (typeof value !== 'string' || value.length > max) fail(); return value; }
export function protocolSnapshot(input) {
  if (!object(input) || !templateId(input.id) || !Array.isArray(input.steps) || input.steps.length > 1000) fail();
  return { id: input.id, name: text(input.name, 320), description: text(input.description, 10000), steps: input.steps.map((step, index) => {
    if (typeof step === 'string') return { id: `step-${index}`, text: text(step, 100000), placeholders: [] };
    if (!object(step)) fail();
    const fields = step.placeholders || []; if (!Array.isArray(fields) || fields.length > 200) fail();
    return { id: templateId(step.id) ? step.id : `step-${index}`, text: text(step.text, 100000), placeholders: fields.map(field => {
      if (!object(field) || !templateId(field.id)) fail();
      return { id: field.id, name: text(field.name || field.placeholderName, 320), type: text(field.type, 80), unit: text(field.unit, 80), defaultValue: text(field.defaultValue, 10000) };
    }) };
  }) };
}
export function sharedTemplate(input, protocols = []) {
  if (!object(input) || !templateId(input.id) || !text(input.name, 320).trim() || !Array.isArray(input.blocks) || !input.blocks.length || input.blocks.length > 1000
    || !Array.isArray(input.links) || input.links.length > 5000) fail();
  const ids = new Set();
  const blocks = input.blocks.map(block => {
    if (!object(block) || !templateId(block.id) || ids.has(block.id) || !['text', 'protocol'].includes(block.type)) fail(); ids.add(block.id);
    const snapshot = block.type === 'protocol' ? block.protocolSnapshot || protocols.find(protocol => protocol.id === block.protocolId) : null;
    if (block.type === 'protocol' && (!templateId(block.protocolId) || !snapshot)) throw new Error('Save the workflow protocol before sharing its template.');
    return { id: block.id, type: block.type, protocolId: block.type === 'protocol' ? block.protocolId : '', text: block.type === 'text' ? text(block.text, 100000) : '',
      x: Number.isFinite(block.x) ? Math.max(0, block.x) : 44, y: Number.isFinite(block.y) ? Math.max(0, block.y) : 36,
      ...(snapshot ? { protocolSnapshot: protocolSnapshot(snapshot) } : {}) };
  });
  const links = input.links.map(link => {
    if (!object(link) || !templateId(link.id) || !ids.has(link.fromBlockId) || !ids.has(link.toBlockId) || link.fromBlockId === link.toBlockId) fail();
    return { id: link.id, fromBlockId: link.fromBlockId, toBlockId: link.toBlockId };
  });
  if (new Set(links.map(link => link.id)).size !== links.length || new Set(links.map(link => `${link.fromBlockId}\0${link.toBlockId}`)).size !== links.length) fail();
  const result = { id: input.id, name: input.name.trim(), description: text(input.description, 10000), shared: true, blocks, links,
    createdAt: text(input.createdAt, 64), updatedAt: text(input.updatedAt, 64) };
  if (JSON.stringify(result).length > 1024 * 1024) fail();
  return result;
}
export function templateEntries(input) {
  if (!Array.isArray(input) || input.length > MAX_TEMPLATES) fail(); const ids = new Set();
  return input.map(entry => {
    if (!object(entry) || !templateId(entry.id) || ids.has(entry.id) || (entry.value !== null && entry.value?.id !== entry.id)) fail(); ids.add(entry.id);
    return { id: entry.id, value: entry.value === null ? null : sharedTemplate(entry.value) };
  });
}
