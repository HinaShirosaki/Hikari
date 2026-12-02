const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const fail = () => { throw new Error('Invalid native module content.'); };
export function validateModuleContent(input) {
  if (!plain(input) || !['notebook', 'workflow'].includes(input.module) || Object.keys(input).some(key => !['module', 'rail', 'header', 'panel', 'details'].includes(key))
    || JSON.stringify(input).length > 8 * 1024 * 1024) fail();
  const ids = new Set(); let count = 0, nativeTrees = 0;
  function text(value, required = false) {
    if (value === undefined && !required) return;
    if (typeof value === 'string') { if (value.length > 4000) fail(); return; }
    if (!plain(value) || !Object.hasOwn(value, 'en') || Object.keys(value).some(key => !['en', 'es', 'zh-Hans', 'zh-Hant', 'ja'].includes(key))
      || Object.values(value).some(value => typeof value !== 'string' || value.length > 4000)) fail();
  }
  function id(value) { if (typeof value !== 'string' || !value || value.length > 240 || ['__proto__', 'prototype', 'constructor'].includes(value)) fail(); }
  function visit(node, depth = 0) {
    if (!plain(node) || depth > 8 || ++count > 25000) fail();
    const fields = {
      stack: ['children'], row: ['children'], group: ['name', 'avatar', 'children'], identity: ['name', 'detail', 'avatar', 'placement', 'nameDisplay'],
      text: ['text'], button: ['id', 'label', 'icon', 'variant', 'placement', 'disabled'], nativeTree: [],
      form: ['id', 'instance', 'fields', 'children', 'submit', 'disabled']
    }[node.type];
    if (!fields || Object.keys(node).some(key => !['type', ...fields].includes(key))) fail();
    for (const key of ['name', 'detail', 'text', 'label']) text(node[key]);
    if (node.type === 'identity' || node.type === 'group') text(node.name, true);
    if (node.avatar !== undefined && (typeof node.avatar !== 'string' || node.avatar.length > 180000 || (node.avatar && !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(node.avatar)))) fail();
    if (node.type === 'button' || node.type === 'form') { id(node.id); if (ids.has(node.id)) fail(); ids.add(node.id); }
    if (node.type === 'button') {
      text(node.label, true);
      if (node.icon !== undefined && node.icon !== 'refresh') fail();
      if (node.variant === 'icon' && node.icon !== 'refresh') fail();
      if (node.variant !== undefined && !['plain', 'primary', 'icon', 'item'].includes(node.variant)) fail();
    }
    if (node.placement !== undefined && node.placement !== 'toolbar') fail();
    if (node.nameDisplay !== undefined && node.nameDisplay !== 'hover') fail();
    if (node.disabled !== undefined && typeof node.disabled !== 'boolean') fail();
    if (node.type === 'nativeTree' && ++nativeTrees > 1) fail();
    if (node.children !== undefined) { if (!Array.isArray(node.children)) fail(); node.children.forEach(child => visit(child, depth + 1)); }
    if (node.type === 'form') {
      id(node.instance);
      if (!Array.isArray(node.fields) || node.fields.length > 20 || new Set(node.fields.map(field => field?.id)).size !== node.fields.length) fail();
      for (const field of node.fields) {
        if (!plain(field) || Object.keys(field).some(key => !['id', 'label', 'value', 'maxLength'].includes(key))) fail();
        id(field.id); text(field.label, true);
        if (typeof field.value !== 'string' || field.value.length > 10000 || !Number.isInteger(field.maxLength) || field.maxLength < 1 || field.maxLength > 10000) fail();
      }
      if (!plain(node.submit) || Object.keys(node.submit).some(key => !['id', 'label'].includes(key))) fail();
      id(node.submit.id); text(node.submit.label, true);
      if (ids.has(node.submit.id)) fail(); ids.add(node.submit.id);
    }
  }
  if (input.module !== 'workflow' && input.details != null) fail();
  for (const slot of ['rail', 'header', 'panel', 'details']) if (input[slot] !== undefined && input[slot] !== null) visit(input[slot]);
  return structuredClone(input);
}
