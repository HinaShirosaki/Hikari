import { createPresentation } from '../../../lib/i18n/presentation.js';
import { filterProtocolsBySearch, rankProtocolsByUsage } from '../entry/dropdown-renderer.js';
import { notebookMessage, setNotebookText } from '../localization.js';

const ui = createPresentation('notebook');
const checkIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m5 12 4 4L19 6"/></svg>';

// Search, keyboard navigation and committed selection share the same result set.
export function createExperimentProtocolPicker({ state, elements, safeText, dropdownRenderer, hasProject, isOpen, onSelectionChange }) {
  const {
    notebookProtocolSearchInput: search,
    notebookProtocolSelect: select,
    notebookExperimentProtocolResults: results,
    notebookExperimentProtocolCount: count,
    notebookExperimentProtocolSelection: selection,
    notebookExperimentProtocolSelectionName: selectionName,
    notebookExperimentProtocolClear: clearButton
  } = elements;
  let matches = [];
  let activeIndex = -1;

  const rows = () => [...(results?.querySelectorAll?.('[data-notebook-experiment-protocol-id]') || [])];

  function setActive(index, { scroll = false } = {}) {
    activeIndex = matches.length ? Math.max(0, Math.min(index, matches.length - 1)) : -1;
    const options = rows();
    options.forEach((row, i) => row.classList.toggle('is-active', i === activeIndex));
    const active = options[activeIndex];
    if (active) {
      search?.setAttribute?.('aria-activedescendant', active.id);
      if (scroll) active.scrollIntoView?.({ block: 'nearest' });
    } else {
      search?.removeAttribute?.('aria-activedescendant');
    }
  }

  function syncSelection() {
    const selected = hasProject() && (state.protocols || []).find(protocol => protocol.id === select?.value);
    rows().forEach(row => {
      const isSelected = row.dataset.notebookExperimentProtocolId === selected?.id;
      row.classList.toggle('is-selected', isSelected);
      row.setAttribute?.('aria-selected', String(isSelected));
    });
    if (selection) selection.hidden = !selected;
    if (selectionName) {
      if (selected?.name) selectionName.textContent = selected.name;
      else setNotebookText(selectionName, 'experiment.untitledProtocol');
      // A record name is user content; never retain a fallback translation binding.
      if (selected?.name) selectionName.removeAttribute?.('data-i18n');
      selectionName.setAttribute?.('title', selected?.name || '');
    }
  }

  function render() {
    if (!results) return;
    matches = hasProject()
      ? filterProtocolsBySearch(rankProtocolsByUsage(state.protocols || [], state.notebookEntries || []), search?.value)
      : [];
    if (search) search.disabled = !hasProject();
    if (count) setNotebookText(count, matches.length === 1 ? 'experiment.resultCount.one' : 'experiment.resultCount.other', { count: matches.length });
    if (!matches.length) {
      const message = !hasProject() ? 'experiment.chooseProject' : !state.protocols?.length ? 'experiment.noProtocols' : 'experiment.noMatches';
      ui.setHtml(results, `<p class="biology-notebook-protocol-search-empty">${notebookMessage(message)}</p>`);
    } else {
      ui.setHtml(results, matches.map((protocol, index) => {
        const steps = Array.isArray(protocol.steps) ? protocol.steps.length : 0;
        return `<button id="biology-notebook-protocol-option-${index}" type="button" class="biology-notebook-protocol-search-result" data-notebook-experiment-protocol-id="${safeText(protocol.id)}" role="option" tabindex="-1" aria-selected="false">`
          + `<span class="biology-notebook-protocol-result-name">${protocol.name ? safeText(protocol.name) : notebookMessage('experiment.untitledProtocol')}</span>`
          + `<span class="biology-notebook-protocol-result-meta">${notebookMessage(steps === 1 ? 'viewer.stepCount.one' : 'viewer.stepCount.other', { count: steps })}</span>`
          + checkIcon + '</button>';
      }).join(''));
    }
    results.scrollTop = 0;
    syncSelection();
    const selectedIndex = matches.findIndex(protocol => protocol.id === select?.value);
    setActive(selectedIndex >= 0 ? selectedIndex : 0);
  }

  function choose(protocolId) {
    const index = matches.findIndex(protocol => protocol.id === protocolId);
    if (index < 0 || !hasProject()) return;
    // Keep the list nodes and scroll position intact while committing a choice.
    select.value = protocolId;
    dropdownRenderer.renderProtocolOptions(protocolId, { triggerChange: false });
    syncSelection();
    setActive(index);
    onSelectionChange();
    search?.focus?.({ preventScroll: true });
  }

  function clearSearch() {
    search.value = '';
    dropdownRenderer.renderProtocolOptions('', { triggerChange: false });
    render();
    onSelectionChange();
  }

  search?.addEventListener?.('keydown', event => {
    if (!isOpen() || event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault?.();
      event.stopPropagation?.();
      setActive(activeIndex + (event.key === 'ArrowDown' ? 1 : -1), { scroll: true });
    } else if (event.key === 'Enter') {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (matches[activeIndex]) choose(matches[activeIndex].id);
    } else if (event.key === 'Escape' && search.value) {
      event.preventDefault?.();
      event.stopPropagation?.();
      clearSearch();
    }
  });
  results?.addEventListener?.('mousedown', event => {
    if (event.target?.closest?.('[data-notebook-experiment-protocol-id]')) event.preventDefault?.();
  });
  results?.addEventListener?.('click', event => {
    const option = event.target?.closest?.('[data-notebook-experiment-protocol-id]') || event.target;
    if (isOpen()) choose(String(option?.dataset?.notebookExperimentProtocolId || ''));
  });
  clearButton?.addEventListener?.('click', () => {
    select.value = '';
    dropdownRenderer.renderProtocolOptions('', { triggerChange: false });
    syncSelection();
    onSelectionChange();
    search?.focus?.({ preventScroll: true });
  });

  return { render, clear() {
    matches = [];
    ui.setHtml(results, '');
    setActive(-1);
  } };
}
