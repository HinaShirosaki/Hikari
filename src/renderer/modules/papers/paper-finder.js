import { renderFinderAnswer } from './finder-answer.js';
import { setPaperText } from './localization.js';
import { searchPaperDatabaseForSelectedText } from './management/paper-search-text.js';

export function findLibraryMatches(papers, query) {
  const keywords = query.toLowerCase().match(/[\p{L}\p{N}]+(?:[./-][\p{L}\p{N}]+)*/gu) || [];
  const terms = keywords.filter(word => !/^(please|can|you|find|show|me|papers?|articles?|studies|about|on|the|and|for|that|with|what|are|how|does|in|of|a|an)$/u.test(word));
  return searchPaperDatabaseForSelectedText(papers, terms.join(' ') || query, { limit: 8 });
}

export function finderPrompt(query) {
  return [
    'Find papers for the request below. Search the entire local library first using paper_intake_search_summaries, regardless of the open PDF.',
    'Then always search online for additional papers, even if local matches exist. Use only public topic keywords online. Do not download or save papers.',
    'Separate library and online results, remove duplicates, explain relevance briefly and include verified DOI or publisher URLs. Report unavailable sources honestly. Use Markdown headings in the request language. List each paper as: 1. Authors (year), [Title](URL), Journal — relevance.',
    query
  ].join('\n');
}

export function bindPaperFinder({ document: doc, state, searchWithAgent, openPaper, openPdfExternalWebsite }) {
  const trigger = doc?.getElementById?.('papers-find-trigger');
  const dialog = doc?.getElementById?.('papers-find');
  if (!trigger || !dialog?.showModal) return;
  const form = dialog.querySelector('form');
  const input = form.querySelector('textarea');
  const submit = form.querySelector('button');
  const results = dialog.querySelector('.papers-find-results');
  const localHeading = dialog.querySelector('[data-local-heading]');
  const local = dialog.querySelector('[data-local]');
  const status = dialog.querySelector('[role="status"]');
  const answer = dialog.querySelector('[data-answer]');

  trigger.addEventListener('click', () => {
    dialog.showModal();
    input.focus();
    input.select();
  });
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());

  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query || submit.disabled) return;
    input.value = query;
    input.readOnly = submit.disabled = true;
    results.hidden = false;
    results.scrollTop = 0;
    local.hidden = localHeading.hidden = false;
    status.classList.remove('sr-only');
    local.replaceChildren();
    answer.replaceChildren();
    try {
      const matches = findLibraryMatches(state.papers || [], query);
      for (const match of matches) {
        const row = doc.createElement('button');
        row.type = 'button';
        row.textContent = [match.title, match.folderLabel].filter(Boolean).join(' · ');
        row.addEventListener('click', () => {
          dialog.close();
          openPaper(match.paperId);
        });
        local.append(row);
      }
      if (!matches.length) {
        const empty = doc.createElement('p');
        setPaperText(empty, 'find.empty');
        local.append(empty);
      }
      setPaperText(status, 'find.working');
      const result = await searchWithAgent?.(finderPrompt(query));
      if (result?.ok && result.assistantText?.trim()) {
        renderFinderAnswer(answer, result.assistantText, openPdfExternalWebsite);
        // Once the agent has checked the index, the preliminary empty state is obsolete.
        if (!matches.length) local.hidden = localHeading.hidden = true;
        status.classList.add('sr-only');
        setPaperText(status, 'find.done');
      } else {
        const blocked = ['busy', 'composer_not_empty'].includes(result?.reason);
        setPaperText(status, blocked ? 'find.busy' : 'find.failed');
      }
    } catch {
      setPaperText(status, 'find.failed');
    } finally {
      input.readOnly = submit.disabled = false;
    }
  });
}
