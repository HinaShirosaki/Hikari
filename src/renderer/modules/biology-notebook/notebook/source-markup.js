import { normalizeNotebookResultTables } from '../../../lib/notebook-result-tables.js';
import { buildLinkedAssayPreviewHtml, buildLinkedGelPreviewHtml } from '../results/linked-previews-renderer.js';

export function sourceTables(entry, safeText) {
  return normalizeNotebookResultTables(entry.resultTables, entry.resultTable).map(table => `<div class="notebook-source-table"><table>
    <thead><tr>${table.columns.map(column => `<th>${safeText(column.title)}</th>`).join('')}</tr></thead>
    <tbody>${table.rows.map(row => `<tr>${table.columns.map(column => `<td>${safeText(row[column.field])}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`).join('');
}
export function sourceLinkedResults(related, safeText) {
  return [...(related?.assays || []).map(record => buildLinkedAssayPreviewHtml(record, safeText)),
    ...(related?.gelAnalyses || []).map(record => buildLinkedGelPreviewHtml(record, '', safeText))].join('');
}
