import { createPresentation } from '../../lib/i18n/presentation.js';
import './localization.js';
import { isPrimerBindingFeature } from './feature-types.js';
import { primerFeatureSequence } from './primer-hover.js';
import { parseInputRecords } from './parsing.js';
import { renderPrimerDuplex } from './cloning-design/primer-annealing.js';
import { annealingStats, buildPrimerReferenceFrame, clampPrimerEnd, primerAlignmentInReferenceFrame, resizePrimerInterval } from './cloning-design/primer-annealing-model.js';
import { adjustedPrimerFeature, primerAdjustmentWindow, primerEndAlignment, primerSiteAlignment } from './primer-adjustment-model.js';

const i18nUi = createPresentation('dna');
const key = feature => JSON.stringify([feature?.id, feature?.name, feature?.strand, feature?.segments, feature?.primerSequence]);
const number = value => value === null ? '—' : value.toFixed(1);

export function createPrimerAdjustmentDialog({ rootDocument, getSelectedRecord, getEntryId,
  getBridge = () => null, getStoragePath = () => '', onApply = async () => {} } = {}) {
  let dialog, context, drag, saving = false, loading = 0;
  const field = name => dialog.querySelector(`[data-primer-adjust-${name}]`);

  function close() {
    if (saving) return;
    drag = null; context = null; loading++;
    dialog?.close();
  }

  function buildSession() {
    const { record, feature, templates } = context;
    const sequence = primerFeatureSequence(feature, record.sequence);
    const site = primerSiteAlignment(feature, record);
    const alignments = Object.fromEntries(['5', '3'].map(side => [side,
      primerEndAlignment(sequence, templates[side], side, templates[side] === record ? site : null)]));
    const primer = { name: feature.name, sequence };
    const options = primerAdjustmentWindow(primer, templates, alignments);
    const frames = Object.fromEntries(['5', '3'].map(side => [side,
      buildPrimerReferenceFrame(templates[side], alignments[side], options.maxLength, options)]));
    const siteFrame = buildPrimerReferenceFrame(record, site, options.maxLength, options);
    Object.assign(context, { primer, site, siteFrame, alignments, options, frames, range: { start: 0, end: sequence.length } });
  }

  function view() {
    const { primer: seed, options, range, templates, alignments, frames, record, site, siteFrame } = context;
    const primer = resizePrimerInterval(seed, range, options);
    const aligned = end => primerAlignmentInReferenceFrame(primer.sequence, templates[end], frames[end], alignments[end], range.start);
    return { primer, options, range, locked: saving || context.loading, blockedEnds: [],
      alignment: primerAlignmentInReferenceFrame(primer.sequence, record, siteFrame, site, range.start),
      stats: { '5': annealingStats(aligned('5')), '3': annealingStats(aligned('3')) } };
  }

  function render() {
    if (!context) return;
    const value = view();
    const { record, siteFrame, range, options } = context;
    const gc = (value.primer.sequence.match(/[GC]/g) || []).length / value.primer.sequence.length * 100;
    i18nUi.setText(field('metrics'), i18nUi.message('{length} nt · GC {gc}% · 5′ paired Tm {five} °C · 3′ paired Tm {three} °C',
      { length: value.primer.sequence.length, gc: number(gc), five: number(value.stats['5'].tm), three: number(value.stats['3'].tm) }));
    const host = field('duplex'), scroll = host.querySelector('.primer-annealing-scroll')?.scrollLeft || 0;
    const focused = rootDocument.activeElement?.getAttribute('data-annealing-length-handle');
    const next = rootDocument.createElement('div');
    i18nUi.setHtml(next, renderPrimerDuplex(value, record, value.alignment, siteFrame, { compact: true }));
    const reference = host.querySelector('[data-annealing-reference]');
    if (reference && reference.innerHTML === next.querySelector('[data-annealing-reference]')?.innerHTML) {
      host.querySelector('[data-annealing-primer]').replaceWith(next.querySelector('[data-annealing-primer]'));
    } else host.replaceChildren(...next.childNodes);
    const scroller = host.querySelector('.primer-annealing-scroll');
    if (scroller) scroller.scrollLeft = scroll;
    if (focused) host.querySelector(`[data-annealing-length-handle="${focused}"]`)?.focus({ preventScroll: true });
    let error = '';
    try { adjustedPrimerFeature(context.feature, context.record, range, options, context.site); }
    catch (failure) { error = failure.message; }
    field('apply').disabled = saving || context.loading || Boolean(error)
      || value.primer.sequence === primerFeatureSequence(context.original, context.record.sequence);
    i18nUi.setText(field('error'), error || context.loadError ? i18nUi.message(error || context.loadError) : '');
    dialog.setAttribute('aria-busy', String(Boolean(saving || context.loading)));
  }

  function resize(side, position) {
    if (!context || saving || context.loading) return;
    context.range = clampPrimerEnd(context.range, side, position, context.options);
    render();
  }

  async function loadTemplates() {
    if (!context) return;
    const active = context, request = ++loading;
    context.loading = true; context.loadError = ''; render();
    const ids = [...new Set(Object.values(active.templateIds).filter(id => id !== active.entryId))];
    const results = await Promise.allSettled(ids.map(async id => {
        const result = await getBridge()?.sequenceLibraryGet?.({ storagePath: getStoragePath(), id, includeGbk: true });
        if (!result?.ok) throw new Error(i18nUi.text('Template DNA is unavailable.'));
        const template = parseInputRecords(String(result.gbkText || '')).records?.[0];
        if (!template?.sequence) throw new Error(i18nUi.text('Template DNA is unavailable.'));
        return template;
    }));
    if (context !== active || request !== loading) return;
    for (const [index, result] of results.entries()) {
      if (result.status === 'rejected') { context.loadError = result.reason.message; continue; }
      for (const side of ['5', '3']) if (context.templateIds[side] === ids[index]) context.templates[side] = result.value;
    }
    context.loading = false; buildSession(); render(); center();
  }

  async function apply() {
    if (!context || saving || context.loading || field('apply').disabled) return;
    const active = context;
    if (getSelectedRecord() !== active.record || (getEntryId() || '') !== active.entryId || key(active.original) !== active.originalKey
      || !active.record.features.includes(active.original) || active.record.sequence !== active.sequence
      || active.record.topology !== active.topology || JSON.stringify(active.original.qualifiers) !== active.qualifiers) {
      i18nUi.setText(field('error'), i18nUi.message('The DNA or primer changed. Close this window and try again.'));
      return;
    }
    try {
      const feature = adjustedPrimerFeature(active.feature, active.record, active.range, active.options, active.site);
      feature.qualifiers.primer_5_template = active.templateIds['5'];
      feature.qualifiers.primer_3_template = active.templateIds['3'];
      if (feature.source === 'primer_design' && feature.description?.startsWith('Designed ')) {
        const tm = view().stats['3'].tm;
        const tail = Number(feature.qualifiers.primer_binding_offset);
        feature.description = [
          ...feature.description.split(' | ').filter(part => !/^Tm [-\d.]+ C$|^\d+ nt 5' tail not annotated$/.test(part)),
          tm === null ? '' : `Tm ${tm.toFixed(1)} C`, tail ? `${tail} nt 5' tail not annotated` : ''
        ].filter(Boolean).join(' | ');
      }
      saving = true; render();
      await onApply(active.record, active.original, feature);
      saving = false; close();
    } catch (error) {
      saving = false; render(); i18nUi.setOwnedText(field('error'), error.message);
    }
  }

  function ensureDialog() {
    if (dialog || !rootDocument?.body) return dialog;
    dialog = rootDocument.createElement('dialog');
    dialog.className = 'app-dialog-overlay app-dialog-overlay--center sequence-viewer-primer-adjust-overlay';
    dialog.setAttribute('aria-labelledby', 'sequence-viewer-primer-adjust-title');
    i18nUi.setHtml(dialog, `<section class="app-dialog-surface sequence-viewer-primer-adjust-dialog">
      <div class="app-dialog-head result-card-head"><h4 id="sequence-viewer-primer-adjust-title">${i18nUi.html('Adjust primer')}</h4>
        <button type="button" class="app-dialog-close-btn" data-primer-adjust-close ${i18nUi.attribute('aria-label', 'Close')}>×</button></div>
      <div data-primer-adjust-duplex></div>
      <p class="small-note" data-primer-adjust-metrics aria-live="polite"></p>
      <p data-primer-adjust-error role="alert"></p>
      <div class="form-actions"><button type="button" class="ghost-btn" data-primer-adjust-close>${i18nUi.html('Cancel')}</button>
        <button type="button" class="primary-btn" data-primer-adjust-apply>${i18nUi.html('Apply changes')}</button></div>
    </section>`);
    rootDocument.body.appendChild(dialog);
    dialog.addEventListener('cancel', event => { if (saving || drag) { event.preventDefault(); if (drag) endDrag(true); } else close(); });
    dialog.addEventListener('click', event => {
      if (event.target === dialog || event.target.closest('[data-primer-adjust-close]')) close();
      if (event.target.closest('[data-primer-adjust-apply]')) void apply();
    });
    bindHandles();
    return dialog;
  }

  function center() {
    const scroller = field('duplex').querySelector('.primer-annealing-scroll');
    const outline = scroller?.querySelector('.primer-annealing-outline')?.getBBox();
    if (outline) scroller.scrollLeft = Math.max(0, outline.x + outline.width / 2 - scroller.clientWidth / 2);
  }

  function endDrag(cancel = false) {
    if (!drag) return;
    const previous = drag; drag = null;
    if (cancel && context) { context.range = previous.range; render(); }
    if (dialog.hasPointerCapture(previous.id)) dialog.releasePointerCapture(previous.id);
  }

  function bindHandles() {
    dialog.addEventListener('pointerdown', event => {
      const handle = event.target.closest('[data-annealing-length-handle]');
      if (!handle || event.button !== 0 || drag || saving || context.loading) return;
      event.preventDefault(); handle.focus({ preventScroll: true });
      drag = { id: event.pointerId, x: event.clientX, range: { ...context.range }, side: handle.dataset.annealingLengthHandle,
        scroll: field('duplex').querySelector('.primer-annealing-scroll').scrollLeft,
        direction: Number(handle.ownerSVGElement.dataset.annealingDirection), advance: 15 * handle.ownerSVGElement.getScreenCTM().a };
      dialog.setPointerCapture(event.pointerId);
    });
    const move = event => {
      if (!drag || drag.id !== event.pointerId) return;
      const scroll = field('duplex').querySelector('.primer-annealing-scroll').scrollLeft;
      resize(drag.side, (drag.side === '5' ? drag.range.start : drag.range.end)
        + drag.direction * (event.clientX - drag.x + scroll - drag.scroll) / drag.advance);
    };
    dialog.addEventListener('pointermove', move);
    dialog.addEventListener('pointerup', event => { if (drag?.id === event.pointerId) { move(event); endDrag(); } });
    dialog.addEventListener('pointercancel', () => endDrag(true));
    dialog.addEventListener('lostpointercapture', () => endDrag(true));
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape' && drag) { event.preventDefault(); event.stopPropagation(); endDrag(true); return; }
      const handle = event.target.closest('[data-annealing-length-handle]');
      const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5 }[event.key];
      if (!handle || step === undefined) return;
      event.preventDefault();
      const side = handle.dataset.annealingLengthHandle;
      resize(side, (side === '5' ? context.range.start : context.range.end) + step * Number(handle.ownerSVGElement.dataset.annealingDirection));
    });
  }

  async function open(feature) {
    const record = getSelectedRecord();
    if (!isPrimerBindingFeature(feature?.type) || !record?.features?.includes(feature) || saving || !ensureDialog()) return false;
    const entryId = getEntryId() || '';
    context = { record, sequence: record.sequence, topology: record.topology, qualifiers: JSON.stringify(feature.qualifiers),
      entryId, feature, original: feature, originalKey: key(feature),
      templates: { '5': record, '3': record }, templateIds: { '5': entryId, '3': entryId } };
    for (const side of ['5', '3']) {
      const id = feature.qualifiers?.[`primer_${side}_template`] ?? entryId;
      context.templateIds[side] = id;
      if (id !== entryId) context.templates[side] = { name: id, sequence: '', topology: 'linear' };
    }
    try { buildSession(); }
    catch (error) { context = null; throw error; }
    rootDocument.querySelectorAll('[data-sequence-hover-tooltip]').forEach(node => { node.hidden = true; });
    render(); if (!dialog.open) dialog.showModal(); center();
    await loadTemplates();
    return true;
  }

  rootDocument?.addEventListener('click', event => {
    const trigger = event.target?.closest?.('[data-sequence-primer-adjust]');
    if (!trigger) return;
    const site = JSON.parse(trigger.dataset.sequencePrimerAdjust);
    const feature = getSelectedRecord()?.features?.find(entry => key(entry) === key(site));
    if (feature) void open(feature).catch(error => { i18nUi.setOwnedText(field('error'), error.message); if (!dialog.open) dialog.showModal(); });
  });
  return { open, close };
}
