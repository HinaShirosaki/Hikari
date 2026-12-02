import { i18n } from '../../lib/i18n/index.js';

export const moduleLabel = value => typeof value === 'string' ? value : value?.[i18n.getLocale()] || value?.en || '';
export function renderModuleWidgets({ doc, entry, emit, nativeTree, toolbar }) {
  const label = (element, value, attribute) => {
    entry.bindings.push({ element, value, attribute });
    if (attribute) element.setAttribute(attribute, moduleLabel(value)); else element.textContent = moduleLabel(value);
  };
  const el = (tag, className) => { const value = doc.createElement(tag); if (className) value.className = className; return value; };
  function place(item, node) {
    if (node.placement !== 'toolbar') return item;
    item.dataset.pluginModuleContent = ''; entry.toolbarItems.push(item); toolbar.append(item); return null;
  }
  function avatar(name, data) {
    const item = el('span', 'module-content-avatar'); item.setAttribute('aria-hidden', 'true');
    if (data) { const img = el('img'); img.src = data; img.alt = ''; item.append(img); }
    else item.textContent = moduleLabel(name).trim().split(/\s+/).map(word => [...word][0]).slice(0, 2).join('').toUpperCase();
    return item;
  }
  function action(node, submit = false) {
    const item = el('button', node.variant === 'primary' ? 'primary-btn' : node.variant === 'item' ? 'module-content-item' : 'ghost-btn');
    item.type = submit ? 'submit' : 'button'; item.disabled = node.disabled === true; item.dataset.moduleAction = node.id;
    if (node.variant === 'icon') {
      item.classList.add(entry.data.module === 'workflow' ? 'workflow-execution-icon-btn' : 'biology-notebook-viewer-icon-btn');
      const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
      path.setAttribute('d', 'M3 12a9 9 0 0 1 15.36-6.36L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.36 6.36L3 16M8 16H3v5'); svg.append(path); item.append(svg);
      label(item, node.label, 'aria-label'); label(item, node.label, 'data-hover-caption');
    } else label(item, node.label);
    if (!submit) item.addEventListener('click', () => { if (!item.disabled) emit(node.id); });
    return place(item, node);
  }
  function render(node) {
    if (!node) return null;
    if (node.type === 'button') return action(node);
    if (node.type === 'nativeTree') return nativeTree();
    if (node.type === 'text') { const item = el('p', 'small-note'); label(item, node.text); return item; }
    if (node.type === 'identity') {
      const row = el('div', 'module-content-identity'), copy = el('div', 'module-content-header-copy'), name = el('strong');
      if (node.nameDisplay === 'hover') {
        row.classList.add('is-compact'); row.tabIndex = 0; row.setAttribute('role', 'img');
        label(row, node.name, 'aria-label'); label(row, node.name, 'data-hover-caption');
        row.append(avatar(node.name, node.avatar)); return place(row, node);
      }
      label(name, node.name); copy.append(name);
      if (node.detail !== undefined) { const detail = el('span', 'small-note'); label(detail, node.detail); copy.append(detail); }
      row.append(avatar(node.name, node.avatar), copy); return place(row, node);
    }
    if (node.type === 'form') {
      const form = el('form', 'module-content-form'), key = `${node.id}\0${node.instance}`;
      entry.liveDrafts.add(key);
      if (!entry.drafts.has(key)) entry.drafts.set(key, Object.fromEntries(node.fields.map(field => [field.id, field.value])));
      const values = entry.drafts.get(key), inputs = [];
      for (const field of node.fields) {
        const wrapper = el('label'), caption = el('span'), input = el('input'); label(caption, field.label); input.type = 'text';
        input.value = values[field.id] ?? field.value; input.maxLength = field.maxLength; input.autocomplete = 'off'; input.disabled = node.disabled === true; input.dataset.moduleField = field.id;
        input.dataset.moduleForm = node.id; input.dataset.moduleInstance = node.instance;
        input.addEventListener('input', () => { values[field.id] = input.value; }); wrapper.append(caption, input); form.append(wrapper); inputs.push(input);
      }
      for (const child of node.children || []) { const item = render(child); if (item) form.append(item); }
      form.append(action({ ...node.submit, variant: 'primary', disabled: node.disabled }, true));
      form.addEventListener('submit', event => { event.preventDefault(); if (!node.disabled) emit(node.submit.id, Object.fromEntries(inputs.map(input => [input.dataset.moduleField, input.value]))); });
      return form;
    }
    const item = el('div', node.type === 'row' ? 'module-content-row' : node.type === 'group' ? 'module-content-group' : 'module-content-stack');
    if (node.type === 'group') { const heading = el('div', 'module-content-group-label'), name = el('span'); label(name, node.name); heading.append(avatar(node.name, node.avatar), name); item.append(heading); }
    for (const child of node.children || []) { const childElement = render(child); if (childElement) item.append(childElement); }
    return item.childElementCount ? item : null;
  }
  return { render, refreshLabels: () => { for (const binding of entry.bindings) if (binding.element.isConnected) {
    if (binding.attribute) binding.element.setAttribute(binding.attribute, moduleLabel(binding.value)); else binding.element.textContent = moduleLabel(binding.value);
  } } };
}
