import { i18n } from '../../lib/i18n/index.js';
import { createPresentation } from '../../lib/i18n/presentation.js';
import { agentAttributes, agentMessage, agentText, setAgentAttribute } from './localization.js';
import { renderAgentChatIcon } from './icons.js';
import { availableSlashActions, slashActionPrompt, slashActionQuery } from './slash-actions.js';

const ui = createPresentation('agent');

export function createSlashActionPicker({ input, state, onChange = () => {} } = {}) {
  const document = input?.ownerDocument;
  const window = document?.defaultView;
  const card = input?.closest?.('.agent-composer-card');
  const toolbar = card?.querySelector?.('.agent-composer-toolbar-start');
  if (!toolbar || !document?.createElement || !window) return null;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ghost-btn agent-slash-action-btn';
  button.textContent = '/';
  button.id = `${input.id}-actions-button`;
  const menu = document.createElement('div');
  menu.id = `${input.id}-actions-menu`;
  menu.className = 'agent-slash-menu';
  menu.setAttribute('popover', 'manual');
  menu.hidden = true;
  const listId = `${menu.id}-list`;
  for (const element of [button, input]) {
    element.setAttribute('aria-haspopup', 'listbox');
    element.setAttribute('aria-controls', listId);
    element.setAttribute('aria-expanded', 'false');
  }
  input.setAttribute('aria-autocomplete', 'list');
  setAgentAttribute(button, 'aria-label', 'slash.open');
  setAgentAttribute(button, 'title', 'slash.open');
  toolbar.insertBefore(button, toolbar.querySelector('.agent-attach-btn'));
  card.append(menu);

  let open = false, fromButton = false, active = 0, actions = [];

  function close() {
    if (menu.matches(':popover-open')) menu.hidePopover();
    menu.hidden = true;
    open = false;
    fromButton = false;
    button.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function position() {
    if (!open) return;
    const anchor = input.getBoundingClientRect();
    const composer = card.getBoundingClientRect();
    const above = Math.max(0, anchor.top - 16);
    const below = Math.max(0, window.innerHeight - anchor.bottom - 16);
    const width = Math.min(384, composer.width, window.innerWidth - 24);
    menu.style.width = `${width}px`;
    menu.style.maxHeight = `${Math.min(360, Math.max(above, below))}px`;
    const height = menu.getBoundingClientRect().height;
    menu.style.left = `${Math.max(12, Math.min(composer.left, window.innerWidth - width - 12))}px`;
    menu.style.top = `${above >= height || above >= below
      ? Math.max(8, anchor.top - height - 8)
      : Math.min(window.innerHeight - height - 8, anchor.bottom + 8)}px`;
  }

  function highlight() {
    menu.querySelectorAll('[data-slash-action]').forEach((option, index) => {
      const selected = index === active;
      option.setAttribute('aria-selected', String(selected));
      if (selected) {
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
      }
    });
    if (!actions.length) input.removeAttribute('aria-activedescendant');
  }

  function refresh({ reset = false } = {}) {
    const available = availableSlashActions(state);
    button.disabled = input.disabled;
    button.hidden = !available.length;
    if (input.disabled || !available.length) { close(); return; }
    if (!open) return;
    const query = slashActionQuery(input.value);
    if (!fromButton && query === null) { close(); return; }
    const filter = query || '';
    actions = available.filter(action => `${action.id} ${action.tool} ${agentText(action.labelKey)} ${agentText(action.descriptionKey)}`.toLowerCase().includes(filter));
    active = reset ? 0 : Math.min(active, Math.max(0, actions.length - 1));
    ui.setHtml(menu, `
      <div class="agent-slash-menu-heading">${agentMessage('slash.title')}<small>${agentMessage('slash.count', { count: actions.length })}</small></div>
      <div id="${listId}" class="agent-slash-menu-options" role="listbox" ${agentAttributes({ 'aria-label': 'slash.title' })}>
        ${actions.map(action => `<div id="${menu.id}-${action.id}" class="agent-slash-option" role="option" aria-selected="false" data-slash-action="${action.id}">
          ${renderAgentChatIcon(action.icon)}<span class="agent-slash-option-copy"><span>${agentMessage(action.labelKey)}</span><small>${agentMessage(action.descriptionKey)}</small></span><code title="/${action.id}">/${action.id}</code>
        </div>`).join('')}
        ${actions.length ? '' : `<p class="agent-slash-menu-empty" role="status">${agentMessage('slash.empty')}</p>`}
      </div>
      <div class="agent-slash-menu-hint">${agentMessage('slash.keys')}</div>`);
    menu.hidden = false;
    if (!menu.matches(':popover-open')) menu.showPopover?.();
    button.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-expanded', 'true');
    position();
    highlight();
  }

  function selectActive() {
    if (!open || !actions[active] || input.disabled) return false;
    input.value = slashActionPrompt(actions[active], input.value);
    close();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    onChange();
    return true;
  }

  function handleKeydown(event) {
    if (!open || event.isComposing || event.keyCode === 229) return false;
    if (event.key === 'Escape') { event.preventDefault(); close(); return true; }
    if (event.key === 'Tab' && event.shiftKey) { close(); return false; }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      active = event.key === 'Home' ? 0 : Math.max(0, actions.length - 1);
      highlight();
      return true;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      if (event.shiftKey || !actions.length) { close(); return false; }
      event.preventDefault();
      selectActive();
      return true;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return false;
    event.preventDefault();
    if (actions.length) active = (active + (event.key === 'ArrowDown' ? 1 : -1) + actions.length) % actions.length;
    highlight();
    return true;
  }

  function onInput(event) {
    if (event?.isComposing) { close(); return; }
    fromButton = false;
    if (slashActionQuery(input.value) === null) { close(); return; }
    open = true;
    refresh({ reset: true });
  }
  function onButton() {
    if (open) { close(); input.focus(); return; }
    fromButton = true;
    open = true;
    input.focus();
    refresh({ reset: true });
  }
  function onPointerDown(event) {
    if (!card.contains(event.target) && !menu.contains(event.target)) close();
  }
  function onFocus(event) {
    if (event.target !== input && event.target !== button && !menu.contains(event.target)) close();
  }
  button.addEventListener('click', onButton);
  input.addEventListener('input', onInput);
  document.addEventListener('pointerdown', onPointerDown);
  document.addEventListener('focusin', onFocus);
  menu.addEventListener('pointerdown', event => event.preventDefault());
  menu.addEventListener('pointermove', event => {
    const option = event.target.closest('[data-slash-action]');
    if (!option) return;
    active = actions.findIndex(action => action.id === option.dataset.slashAction);
    highlight();
  });
  menu.addEventListener('click', event => {
    const option = event.target.closest('[data-slash-action]');
    if (!option) return;
    active = actions.findIndex(action => action.id === option.dataset.slashAction);
    selectActive();
  });
  window.addEventListener('resize', position);
  document.addEventListener('scroll', position, true);
  const unsubscribe = i18n.subscribe(() => refresh());
  const observer = new window.MutationObserver(() => refresh());
  observer.observe(input, { attributes: true, attributeFilter: ['disabled'] });
  refresh();
  return { close, refresh, handleKeydown, selectActive, isOpen: () => open,
    destroy() {
      close(); unsubscribe(); observer.disconnect();
      button.remove(); menu.remove();
      input.removeEventListener('input', onInput);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
    }
  };
}
