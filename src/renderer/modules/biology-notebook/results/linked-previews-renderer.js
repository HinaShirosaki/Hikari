import { createPresentation } from "../../../lib/i18n/presentation.js";
import "../localization.js";
const i18nUi = createPresentation("notebook");
import {
  buildNotebookAssayPlatePreviewHtml,
  formatLinkedPreviewTimestamp
} from '../linked-previews.js';
import {
  formatAssayAnalysisMethodLabel,
  formatGelAnalysisTypeLabel
} from '../../../lib/analysis-labels.js';

export { formatAssayAnalysisMethodLabel, formatGelAnalysisTypeLabel };
import {
  buildSerialDilutionIllustrationHtml,
  buildSerialDilutionViewSwitchHtml,
  getSerialDilutionView
} from '../../../lib/serial-dilution-illustration.js';
import { notebookMessage } from '../localization.js';

const serialDilutionLabels = {
  table: notebookMessage('serialDilution.viewTable'),
  illustration: notebookMessage('serialDilution.viewIllustration'),
  stock: notebookMessage('serialDilution.stock'),
  firstWell: notebookMessage('serialDilution.firstWell'),
  perSample: notebookMessage('serialDilution.perSample'),
  stockVolume: (volume) => notebookMessage('serialDilution.stockVolume', { volume }),
  plusBuffer: (volume) => notebookMessage('serialDilution.plusBuffer', { volume }),
  stockAndBuffer: (stock, buffer) => notebookMessage('serialDilution.stockAndBuffer', { stock, buffer }),
  discard: (volume) => notebookMessage('serialDilution.discard', { volume })
};

export function buildLinkedGelPreviewHtml(analysis, previewImage, safeText, { open = true } = {}) {
  const updatedAt = formatLinkedPreviewTimestamp(analysis?.updatedAt);
  const imageHtml = previewImage
    ? `
        <figure class="biology-notebook-linked-preview-figure">
          <img src="${safeText(previewImage)}" ${i18nUi.attributeMessage("alt", (analysis?.name || i18nUi.message("Linked gel preview")))} />
        </figure>
      `
    : `<p class="small-note">${i18nUi.html("Save a gel image to show its linked preview here.")}</p>`;

  return `
      <details class="biology-notebook-linked-preview biology-notebook-viewer-section" data-notebook-linked-result="gel:${safeText(analysis?.id || '')}"${open ? ' open' : ''}>
        <summary class="biology-notebook-linked-preview-head biology-notebook-viewer-section-summary">
          <div class="biology-notebook-linked-preview-copy">
            <h4>${i18nUi.render((analysis?.name || i18nUi.message("Linked Gel")))}</h4>
            <p class="biology-notebook-linked-preview-meta">${safeText(`${formatGelAnalysisTypeLabel(analysis?.analysisType)} · ${analysis?.projectName || 'No project'}`)}</p>
          </div>
          <span class="small-note">${safeText(updatedAt)}</span>
          <span class="biology-notebook-viewer-section-chevron" aria-hidden="true"></span>
        </summary>
        <div class="biology-notebook-linked-preview-media">
          ${imageHtml}
        </div>
      </details>
    `;
}

function buildSerialDilutionTableHtml({ headers, rows, className, safeText }) {
  if (!rows.length) {
    return '';
  }
  return `
        <div class="assay-serial-dilution-table-wrap">
          <table class="assay-serial-dilution-table ${className}">
            <thead>
              <tr>
                ${headers.map((header) => `<th>${safeText(header)}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${rows.map((cells) => `
                <tr>
                  ${cells.map((cell) => `<td>${safeText(cell)}</td>`).join('')}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
}

function buildSerialDilutionSectionHtml(serialDilutionSummary, safeText) {
  const hasContent = Boolean(
    serialDilutionSummary
    && (
      (Array.isArray(serialDilutionSummary.feedbackMessages) && serialDilutionSummary.feedbackMessages.length)
      || (Array.isArray(serialDilutionSummary.initialDilutionRows) && serialDilutionSummary.initialDilutionRows.length)
      || (Array.isArray(serialDilutionSummary.followingDilutionRows) && serialDilutionSummary.followingDilutionRows.length)
      || serialDilutionSummary.hasValidPlans
    )
  );
  if (!hasContent) {
    return '';
  }

  const volumeNote = Number.isFinite(serialDilutionSummary?.volumePerWellUl) && serialDilutionSummary.volumePerWellUl > 0
    ? `<span class="small-note">${i18nUi.render(i18nUi.message("Volume per well: {p0} uL", { p0: serialDilutionSummary.volumePerWellUl }))}</span>`
    : '';

  const feedbackHtml = (Array.isArray(serialDilutionSummary.feedbackMessages) ? serialDilutionSummary.feedbackMessages : [])
    .map((item) => `
            <p class="small-note ${item?.type === 'error' ? 'assay-serial-dilution-error' : 'assay-serial-dilution-note'}">${safeText(String(item?.text || ''))}</p>
          `).join('');

  const initialHtml = Array.isArray(serialDilutionSummary.initialDilutionRows) && serialDilutionSummary.initialDilutionRows.length
    ? `
              <div class="biology-notebook-linked-assay-serial-dilution-block">
                <p class="small-note">${i18nUi.html("Initial dilution")}</p>
                ${buildSerialDilutionTableHtml({
                  headers: ['Sample', 'Stock Vol.', 'Buffer Vol.'],
                  rows: serialDilutionSummary.initialDilutionRows.map((row) => [
                    row?.sample || '',
                    row?.stockVolume || '',
                    row?.bufferVolume || ''
                  ]),
                  className: 'assay-serial-dilution-table-compact',
                  safeText
                })}
              </div>
            `
    : '';

  const followingHtml = Array.isArray(serialDilutionSummary.followingDilutionRows) && serialDilutionSummary.followingDilutionRows.length
    ? `
              <div class="biology-notebook-linked-assay-serial-dilution-block">
                <p class="small-note">${i18nUi.html("Following dilution")}</p>
                ${buildSerialDilutionTableHtml({
                  headers: ['Step', 'Target Conc.', 'From Previous Well', 'Buffer Vol.', 'Transfer / Discard', 'Final Vol.'],
                  rows: serialDilutionSummary.followingDilutionRows.map((row) => [
                    row?.step || '',
                    row?.targetConcentration || '',
                    row?.fromPreviousWell || '',
                    row?.bufferVolume || '',
                    row?.transferOrDiscard || '',
                    row?.finalVolume || ''
                  ]),
                  className: '',
                  safeText
                })}
              </div>
            `
    : (serialDilutionSummary?.hasValidPlans
      ? `<p class="small-note">${i18nUi.html("No downstream dilution steps are needed for this assay.")}</p>`
      : '');

  const view = getSerialDilutionView();
  const illustrationHtml = buildSerialDilutionIllustrationHtml({
    initialRows: serialDilutionSummary.initialDilutionRows,
    followingRows: serialDilutionSummary.followingDilutionRows,
    safeText,
    labels: serialDilutionLabels
  });
  return `
        <section class="biology-notebook-linked-assay-serial-dilution" data-serial-dilution-views="${illustrationHtml ? view : 'table'}">
          <div class="biology-notebook-linked-assay-serial-dilution-head">
            <h5>${i18nUi.html("Serial Dilution")}</h5>
            ${volumeNote}
            ${illustrationHtml ? buildSerialDilutionViewSwitchHtml(view, serialDilutionLabels) : ''}
          </div>
          ${feedbackHtml}
          <div class="biology-notebook-linked-assay-serial-dilution-tables" data-serial-dilution-tables>
            ${initialHtml}
            ${followingHtml}
          </div>
          ${illustrationHtml}
        </section>
      `;
}

export function buildLinkedAssayPreviewHtml(assay, safeText, { open = true } = {}) {
  const latestAnalysis = assay?.latestAnalysis && typeof assay.latestAnalysis === 'object'
    ? assay.latestAnalysis
    : null;
  const plotImage = String(latestAnalysis?.chartDataUrl || '').trim();
  const plateHtml = buildNotebookAssayPlatePreviewHtml(assay, safeText);
  const serialDilutionSummary = assay?.serialDilutionSummary && typeof assay.serialDilutionSummary === 'object'
    ? assay.serialDilutionSummary
    : null;
  const plotHtml = plotImage
    ? `
        <figure class="biology-notebook-linked-preview-figure">
          <img src="${safeText(plotImage)}" ${i18nUi.attributeMessage("alt", i18nUi.message("{p0} analysis plot", { p0: assay?.name || 'Assay' }))} />
          <figcaption class="biology-notebook-linked-preview-caption small-note">
            ${safeText(`${formatAssayAnalysisMethodLabel(latestAnalysis?.method)} · ${latestAnalysis?.summary || 'Saved analysis plot'}`)}
          </figcaption>
        </figure>
      `
    : '';
  const serialDilutionHtml = buildSerialDilutionSectionHtml(serialDilutionSummary, safeText);

  return `
      <details class="biology-notebook-linked-preview biology-notebook-viewer-section" data-notebook-linked-result="assay:${safeText(assay?.id || '')}"${open ? ' open' : ''}>
        <summary class="biology-notebook-linked-preview-head biology-notebook-viewer-section-summary">
          <div class="biology-notebook-linked-preview-copy">
            <h4>${i18nUi.render((assay?.name || i18nUi.message("Linked Assay")))}</h4>
            <p class="biology-notebook-linked-preview-meta">${safeText(`${assay?.assayNumber || assay?.id || '-'} · ${assay?.plateLabel || `${assay?.wellCount || '-'} well plate`}`)}</p>
          </div>
          <span class="small-note">${safeText(formatLinkedPreviewTimestamp(assay?.updatedAt))}</span>
          <span class="biology-notebook-viewer-section-chevron" aria-hidden="true"></span>
        </summary>
        <div class="biology-notebook-linked-preview-media">
          <div class="biology-notebook-linked-assay-grid">
            ${plateHtml}
          </div>
          ${serialDilutionHtml}
          ${plotHtml}
        </div>
      </details>
    `;
}

export function createLinkedPreviewImageLoader({ readFileBase64 } = {}) {
  const cache = new Map();

  async function resolveGelPreviewImage(analysis) {
    const previewImagePath = String(analysis?.previewImagePath || '').trim();
    if (previewImagePath) {
      if (cache.has(previewImagePath)) {
        return cache.get(previewImagePath);
      }
      if (typeof readFileBase64 === 'function') {
        const response = await readFileBase64(previewImagePath);
        if (response?.ok && response.dataBase64) {
          const dataUrl = `data:image/png;base64,${response.dataBase64}`;
          cache.set(previewImagePath, dataUrl);
          return dataUrl;
        }
      }
    }
    return String(analysis?.previewImageDataUrl || '').trim();
  }

  async function resolveAssayPlotImage(assay) {
    const latestAnalysis = assay?.latestAnalysis && typeof assay.latestAnalysis === 'object'
      ? assay.latestAnalysis
      : null;
    const chartDataUrl = String(latestAnalysis?.chartDataUrl || '').trim();
    if (chartDataUrl) {
      return chartDataUrl;
    }

    const chartPath = String(latestAnalysis?.chartPath || '').trim();
    if (!chartPath) {
      return '';
    }
    if (cache.has(chartPath)) {
      return cache.get(chartPath);
    }
    if (typeof readFileBase64 !== 'function') {
      return '';
    }

    const response = await readFileBase64(chartPath);
    if (!response?.ok || !response.dataBase64) {
      return '';
    }
    const normalizedPath = chartPath.toLowerCase();
    const mimeType = normalizedPath.endsWith('.svg')
      ? 'image/svg+xml'
      : normalizedPath.endsWith('.jpg') || normalizedPath.endsWith('.jpeg')
        ? 'image/jpeg'
        : normalizedPath.endsWith('.webp')
          ? 'image/webp'
          : 'image/png';
    const dataUrl = `data:${mimeType};base64,${response.dataBase64}`;
    cache.set(chartPath, dataUrl);
    return dataUrl;
  }

  function clearCache() {
    cache.clear();
  }

  return {
    resolveGelPreviewImage,
    resolveAssayPlotImage,
    clearCache
  };
}
