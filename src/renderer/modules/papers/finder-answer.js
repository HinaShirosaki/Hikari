import { escapeHtml } from '../../lib/html.js';
import { renderMarkdown } from '../../lib/markdown.js';

// Promote a recognizable single citation to a title, byline and summary.
// More complex responses keep their original Markdown structure and links.
function formatCitation(item) {
  const [before, title, after] = item.childNodes;
  if (item.childNodes.length !== 3 || title?.tagName !== 'BUTTON'
      || before.nodeType !== 3 || after.nodeType !== 3) return;
  const author = before.textContent.match(/^(.+\(\d{4}[a-z]?\))[,，]?\s*$/u);
  const detail = after.textContent.match(/^[,，]?\s*(.+?)\s+[—–]\s+(.+)$/u);
  if (!author || !detail) return;
  const meta = item.ownerDocument.createElement('div');
  meta.className = 'papers-find-meta';
  meta.textContent = [author[1], detail[1]].join('  ·  ');
  item.className = 'papers-find-citation';
  item.replaceChildren(title, meta, detail[2]);
}

export function renderFinderAnswer(answer, text, openWebsite) {
  const doc = answer.ownerDocument;
  const template = doc.createElement('template');
  const markdown = text.replace(/^(Local library|Online results):?$/gimu, '### $1');
  template.innerHTML = renderMarkdown(markdown, escapeHtml);
  const fragment = template.content;
  function link(label, url) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.title = url;
    button.addEventListener('click', () => openWebsite(url));
    return button;
  }

  // Route both Markdown and bare URLs through Papers' external link confirmation.
  const walker = doc.createTreeWalker(fragment, 4);
  const nodes = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.parentElement?.closest('a, code, pre') && /https?:\/\//iu.test(node.data)) nodes.push(node);
  }
  for (const node of nodes) {
    const parts = node.data.split(/(https?:\/\/[^\s<>"']*[^\s<>"'.,;:)\]])/giu);
    node.replaceWith(...parts.map((part, index) => index % 2 ? link(part, part) : part));
  }
  for (const anchor of fragment.querySelectorAll('a')) {
    const url = anchor.getAttribute('href');
    anchor.replaceWith(/^https?:\/\//iu.test(url) ? link(anchor.textContent, url) : anchor.textContent);
  }
  fragment.querySelectorAll('li').forEach(formatCitation);
  answer.replaceChildren(fragment);
}
