import { createPresentation } from "../../../lib/i18n/presentation.js";
import "../localization.js";
const i18nUi = createPresentation("dna");
import { mapProteinHighlightParts } from './highlight-parts.js';
import { escapeHtml } from '../../../lib/html.js';
import { sanitizeProteinAssemblySequence } from './assembly-model.js';
import { cleanText } from '../shared.js';
import { getBlockTypeLabel } from './constants.js';
import { buildConstruct } from './protein-construct.js';
import { escapeAttribute } from './row-factory.js';
import { getProteinBuilderPaletteClass } from './block-palette.js';
import { renderProteinSequenceRows } from './sequence-rendering.js';

export function installProteinBuilderWorkflowRendering(ctx) {
  const { elements, state } = ctx;

  ctx.renderWorkflow = function renderWorkflow() {
    if (!elements.proteinBuilderWorkflow) {
      return;
    }

    const activeDnaSource = ctx.getCurrentDnaSource() || {};
    const sourceName = cleanText(activeDnaSource.label, 140) || 'Current DNA';
    const sourceSequence = sanitizeProteinAssemblySequence(activeDnaSource.proteinSequence || '', true);
    const sourceNote = cleanText(activeDnaSource.note, 240) || 'No usable coding sequence was found in the active DNA record.';

    if (!state.rows.length) {
      i18nUi.setHtml(elements.proteinBuilderWorkflow, `<p class="small-note">${i18nUi.html("Add a block to start the chain.")}</p>`);
      return;
    }

    const parts = state.rows.map((row) => ({
      row,
      label: row.type === 'poi' ? sourceName : row.label,
      sequence: row.type === 'poi' ? sourceSequence : sanitizeProteinAssemblySequence(row.sequence || '', true)
    }));
    if (!parts.some((part) => part.row.id === state.selectedRowId)) state.selectedRowId = parts[0].row.id;
    let residue = 1;

    const blocks = parts.map(({ row, label, sequence }, index) => {
      const start = residue;
      residue += sequence.length;
      const selected = row.id === state.selectedRowId;
      const note = row.type === 'poi'
        ? `${sourceNote} ${sequence.length ? `${sequence.length} aa.` : 'No coding sequence found.'}`
        : (row.note || 'No annotation.');
      const blockTitle = [label, getBlockTypeLabel(row.type), `${sequence.length} aa`, note].filter(Boolean).join(' | ');

      return `
        <li
          class="sequence-viewer-protein-builder-block sequence-viewer-protein-builder-block-${escapeAttribute(row.type)} ${getProteinBuilderPaletteClass(index + 1)}"
          data-protein-builder-row-id="${escapeAttribute(row.id)}"
          style="--builder-block-aa: ${Math.max(1, sequence.length)}"
        >
          <button type="button" class="sequence-viewer-protein-builder-block-shape" data-protein-builder-row-select="${escapeAttribute(row.id)}" aria-pressed="${selected}" title="${escapeAttribute(blockTitle)}">
            <span class="sequence-viewer-protein-builder-block-type">${escapeHtml(getBlockTypeLabel(row.type))}</span>
            <span class="sequence-viewer-protein-builder-block-label">${i18nUi.render((label || i18nUi.message("Block {p0}", { p0: index + 1 })))}</span>
            <span class="sequence-viewer-protein-builder-block-size">${escapeHtml(`${sequence.length} aa`)}${sequence.length ? `<span class="sequence-viewer-protein-builder-block-range"> · ${start}–${residue - 1}</span>` : ''}</span>
          </button>
        </li>
      `;
    }).join('');
    const selected = parts.find((part) => part.row.id === state.selectedRowId);
    const selectedIndex = parts.indexOf(selected);
    const { row, label, sequence } = selected;
    const moveButton = (direction, disabled) => `
      <button type="button" class="sequence-viewer-protein-builder-icon-btn" data-protein-builder-row-${direction === 'left' ? 'up' : 'down'}="${escapeAttribute(row.id)}" ${disabled ? 'disabled' : ''}
        ${i18nUi.attributeMessage('aria-label', i18nUi.message('Move {p0} {p1}', { p0: label, p1: direction }))}
        ${i18nUi.attributeMessage('title', i18nUi.message('Move {p0}', { p0: direction }))}>
        ${direction === 'left' ? '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>' : '<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>'}
      </button>`;
    const toolbar = `
      <div class="sequence-viewer-protein-builder-selection">
        <div class="sequence-viewer-protein-builder-selection-copy" role="status">
          <strong>${escapeHtml(label)}</strong>
          ${sequence.length <= 20 ? `<code>${escapeHtml(sequence)}</code>` : ''}
          <span class="small-note">${i18nUi.html('Insert after {name}', { name: label })}</span>
        </div>
        <div class="sequence-viewer-protein-builder-block-actions">
          ${moveButton('left', selectedIndex === 0)}${moveButton('right', selectedIndex === parts.length - 1)}
          <button type="button" class="sequence-viewer-protein-builder-icon-btn" data-protein-builder-row-duplicate="${escapeAttribute(row.id)}"
            ${i18nUi.attributeMessage('aria-label', i18nUi.message('Duplicate {name}', { name: label }))} ${i18nUi.attribute('title', 'Duplicate block')}>
            <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 4H6a2 2 0 0 0-2 2v10"/></svg>
          </button>
          ${row.kind === 'custom' ? `
            <button
              type="button"
              class="sequence-viewer-protein-builder-icon-btn"
              data-protein-builder-row-edit="${escapeAttribute(row.id)}"
              ${i18nUi.attributeMessage("aria-label", i18nUi.message("Edit {p0}", { p0: escapeAttribute(label || 'block') }))}
              title="Edit sequence"
             data-i18n-title="dna.full.194b2e52">
              <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
            </button>` : ''}
            <button
              type="button"
              class="sequence-viewer-protein-builder-icon-btn sequence-viewer-protein-builder-icon-btn-remove"
              data-protein-builder-row-remove="${escapeAttribute(row.id)}"
              ${i18nUi.attributeMessage("aria-label", i18nUi.message("Remove {p0}", { p0: escapeAttribute(label || 'block') }))}
              title="Remove block"
            >
              <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M18 6 6 18M6 6l12 12"/></svg>
            </button>
        </div>
      </div>`;

    // The chain reads N to C, and the termini say so: without them a row of
    // arrows is just a row of arrows.
    i18nUi.setHtml(elements.proteinBuilderWorkflow, `
      <div class="sequence-viewer-protein-builder-chain-scroll">
      <div class="sequence-viewer-protein-builder-chain-rail">
        <span class="sequence-viewer-protein-builder-terminus">N</span>
        <ol class="sequence-viewer-protein-builder-chain">${blocks}</ol>
        <span class="sequence-viewer-protein-builder-terminus">C</span>
      </div>
      </div>
      ${toolbar}
    `);
  };

  ctx.renderSummary = function renderSummary() {
    const construct = buildConstruct(ctx.getProteinBuilderPayload());

    if (elements.proteinBuilderMeta) {
      // Annotate the length directly when 2A blocks make it an ORF total rather
      // than the size of a single product.
      const productNote = construct.productCount > 1
        ? ` | ${construct.productCount} products (2A skip)`
        : '';
      i18nUi.setText(elements.proteinBuilderMeta, i18nUi.message("{p0} aa | {p1} blocks{p2}", { p0: construct.length, p1: construct.parts.length, p2: productNote }));
    }

    if (elements.proteinBuilderSequence) {
      // Typing into the field must not have the cursor yanked back to the end on
      // every keystroke, so a focused field keeps whatever is in it.
      if (elements.proteinBuilderSequence !== elements.proteinBuilderSequence.ownerDocument?.activeElement) {
        elements.proteinBuilderSequence.value = construct.sequence || '';
      }
    }
    if (elements.proteinBuilderProteinSequenceHighlight) {
      i18nUi.setHtml(elements.proteinBuilderProteinSequenceHighlight, construct.sequence
        ? `<span class="sequence-viewer-protein-builder-sequence-text">${renderProteinSequenceRows(construct.sequence, mapProteinHighlightParts(construct.sequence, construct.parts))}</span>`
        : `<p class="small-note">${i18nUi.html("Add a block to start the chain.")}</p>`);
    }
    if (elements.proteinBuilderSequenceEdited) {
      elements.proteinBuilderSequenceEdited.hidden = !construct.isEdited;
    }
    if (elements.proteinBuilderSequenceWarning) {
      const internalStops = (construct.sequence?.slice(0, -1).match(/\*/g) || []).length;
      elements.proteinBuilderSequenceWarning.hidden = !internalStops;
      i18nUi.setText(elements.proteinBuilderSequenceWarning, internalStops ? i18nUi.message('{count} internal stop codons', { count: internalStops }) : '');
    }
    if (elements.proteinBuilderSequenceResetBtn) {
      elements.proteinBuilderSequenceResetBtn.hidden = !construct.isEdited;
    }
    if (elements.proteinBuilderCopyProteinBtn) {
      elements.proteinBuilderCopyProteinBtn.disabled = !construct.sequence;
    }
  };

  ctx.render = function render() {
    ctx.syncSuggestedConstructName();
    ctx.renderCommonBlocks();
    ctx.renderFeatureSearchResults();
    ctx.renderWorkflow();
    ctx.renderSummary();
    ctx.renderDnaConstruct();
    ctx.renderAssemblyDialog();
    ctx.syncVectorInsertControls();
    ctx.syncFeatureSearchControls();
    if (!state.featureSearchQuery) {
      ctx.applyFeatureSearchStatus(
        ctx.hasStoragePath() ? '' : 'Set Storage Folder Path in Settings to search stored features.',
        !ctx.hasStoragePath()
      );
    }
  };
}
