import { createPresentation } from '../i18n.mjs';
import { prepareAutomaticGel } from './analysis/auto-setup.js';
import { lookupTargetProteins, molecularWeightFromInfo } from './analysis/antibody-target.js';
import { getLadderPresetBands } from './constants.js';

const ui = createPresentation('gel');

export function createAutomaticWorkflow({ runtime, elements, deps }) {
  const doc = elements.gelForm.ownerDocument;
  const get = id => doc.getElementById(`gel-auto-${id}`);
  const run = get('run'), undo = get('undo'), status = get('status'), matches = get('protein');
  if (!run) return { destroy() {} };
  let disposed = false, previous = null, abort = null, candidates = [], lookupKey = '';
  const listeners = [];
  function listen(node, event, action) {
    node?.addEventListener(event, action); listeners.push(() => node?.removeEventListener(event, action));
  }
  function say(message) { ui.setOwnedText(status, message); }
  function signature() {
    return JSON.stringify([runtime.manualOverrides, ...['target', 'mw', 'species', 'ladder', 'preset', 'protein'].map(id => get(id)?.value), elements.gelExpectedLaneCountInput?.value]);
  }
  async function resolveTarget() {
    const info = get('target').value.trim(), explicit = get('mw').value;
    if (explicit && !(Number(explicit) > 0)) throw new Error('Enter a positive target MW.');
    if (explicit) return { mw: Number(explicit), note: '' };
    const embedded = molecularWeightFromInfo(info);
    if (embedded) return { mw: embedded, note: '' };
    if (!info) return { mw: null, note: '' };
    if (elements.gelTypeInput.value === 'agarose') return { mw: null, note: 'For DNA/RNA, enter the expected size in bp/nt.' };
    const key = JSON.stringify([info, get('species').value]);
    if (lookupKey !== key) {
      candidates = []; matches.replaceChildren(); matches.closest('label').hidden = true;
      say(ui.text('Looking up the antibody target…'));
      candidates = await lookupTargetProteins(info, get('species').value, { signal: abort.signal });
      lookupKey = key; matches.replaceChildren();
      const placeholder = doc.createElement('option'); placeholder.value = ''; ui.setOwnedText(placeholder, 'Choose a protein match'); matches.append(placeholder);
      for (const row of candidates) {
        const option = doc.createElement('option'); option.value = row.accession;
        option.textContent = `${row.name} · ${row.organism} · ${row.mw.toFixed(1)} kDa (${row.accession})`; matches.append(option);
      }
      matches.closest('label').hidden = !candidates.length;
      if (candidates.length === 1) matches.value = candidates[0].accession;
    }
    const chosen = candidates.find(row => row.accession === matches.value);
    if (!chosen) return { mw: null, note: candidates.length ? 'Choose a protein match and run again to place target boundaries.' : 'No protein match found. Enter the target gene, UniProt accession, or expected MW.' };
    return { mw: chosen.mw, protein: chosen, note: `UniProt ${chosen.accession}: ${chosen.mw.toFixed(1)} kDa (sequence mass). Enter the expected band MW if processing, tags, or modifications change it.` };
  }
  async function perform() {
    if (!runtime.currentImage) { say(ui.text('Load a gel image before automatic setup.')); return null; }
    if (runtime.cropperActive) { say(ui.text('Finish or cancel the crop before automatic setup.')); return null; }
    const source = runtime.currentImage, revision = runtime.imageRevision;
    let expectedSignature = signature();
    const current = () => !disposed && runtime.currentImage === source && runtime.imageRevision === revision && signature() === expectedSignature;
    abort = new AbortController(); const timeout = setTimeout(() => abort.abort(), 12000);
    run.disabled = true; undo.disabled = true; get('panel').setAttribute('aria-busy', 'true');
    try {
      if (get('mw').value && !(Number(get('mw').value) > 0)) throw new Error('Enter a positive target MW.');
      let target;
      try { target = await resolveTarget(); }
      catch (error) { if (disposed) return null; target = { mw: null, note: error.name === 'AbortError' ? 'Protein lookup timed out. Enter an expected MW to place band boundaries.' : error.message }; }
      // Lookup may populate only the candidate control. Any other edit cancels
      // this run before it can replace the image or the user's manual geometry.
      const afterLookup = signature();
      const before = JSON.parse(expectedSignature), after = JSON.parse(afterLookup);
      before[6] = after[6];
      if (JSON.stringify(before) === afterLookup) expectedSignature = afterLookup;
      if (!current()) { if (!disposed) say(ui.text('The gel or settings changed. Run automatic setup again.')); return null; }
      say(ui.text('Orienting, cropping, and detecting lanes…'));
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!current()) { if (!disposed) say(ui.text('The gel or settings changed. Run automatic setup again.')); return null; }
      const preset = get('preset').value, standards = getLadderPresetBands(preset);
      const ladderInput = get('ladder').value, countInput = elements.gelExpectedLaneCountInput?.value;
      if (ladderInput && (!Number.isInteger(Number(ladderInput)) || Number(ladderInput) < 1 || Number(ladderInput) > 40)) throw new Error('Enter a ladder lane number from 1 to 40.');
      if (countInput && (!Number.isInteger(Number(countInput)) || Number(countInput) < 2 || Number(countInput) > 40)) throw new Error('Enter an expected lane count from 2 to 40.');
      const result = prepareAutomaticGel(source, { standards, expectedLaneCount: Number(countInput) || null, ladderLane: Number(ladderInput) || null, targetMw: target.mw });
      if (!current()) return null;
      previous = { image: source, original: runtime.originalImage, report: runtime.currentReport, overrides: runtime.manualOverrides, cropApplied: runtime.cropApplied,
        preset: elements.gelLadderPresetSelect.value, target: runtime.automaticTarget || null };
      result.image.imageData = new ImageData(result.image.imageData.data, result.image.width, result.image.height);
      deps.setCurrentImage(result.image); previous.afterImage = result.image;
      runtime.manualOverrides = result.overrides; runtime.currentReport = null; runtime.cropApplied = true; runtime.selectedViewerTool = '';
      runtime.automaticTarget = { info: get('target').value.trim(), mw: target.mw, species: get('species').value, protein: target.protein || null };
      elements.gelLadderPresetSelect.value = preset;
      deps.resetHistory(); deps.render();
      await deps.onRunAnalysis();
      if (disposed || runtime.currentImage !== result.image) return null;
      say([ui.text('Automatic setup: {p0} lanes; ladder {p1}; {p2} MW markers; {p3} target windows.', { p0: result.laneCount, p1: result.ladderLane || '—', p2: result.ladderBandCount, p3: result.target?.windows.length || 0 }), target.note, ...result.warnings, ui.text('Review the crop, ladder labels, and band boundaries.')].filter(Boolean).join(' '));
      return result;
    } catch (error) { if (!disposed) say(error.message); return null; }
    finally {
      clearTimeout(timeout); abort = null;
      if (!disposed) { run.disabled = false; undo.disabled = !previous || previous.afterImage !== runtime.currentImage; get('panel').setAttribute('aria-busy', 'false'); }
    }
  }
  function start() {
    if (runtime.automaticPromise) return runtime.automaticPromise;
    const task = perform(); runtime.automaticPromise = task;
    void task.finally(() => { if (runtime.automaticPromise === task) runtime.automaticPromise = null; });
    return task;
  }
  function restore() {
    if (!previous || runtime.automaticPromise || previous.afterImage !== runtime.currentImage || previous.original !== runtime.originalImage) return;
    deps.setCurrentImage(previous.image); runtime.manualOverrides = previous.overrides; runtime.currentReport = previous.report;
    runtime.cropApplied = previous.cropApplied; runtime.automaticTarget = previous.target; runtime.selectedViewerTool = '';
    elements.gelLadderPresetSelect.value = previous.preset;
    previous = null; undo.disabled = true; deps.resetHistory(); deps.render(); say(ui.text('Restored the gel before automatic setup.'));
  }
  listen(run, 'click', start); listen(undo, 'click', restore);
  listen(get('panel'), 'keydown', event => { if (event.key === 'Enter' && event.target.matches('input')) { event.preventDefault(); void start(); } });
  listen(elements.gelLadderPresetSelect, 'change', () => { get('preset').value = elements.gelLadderPresetSelect.value; });
  // Reflect record loads and a new image; never let an old undo restore a
  // different record's pixels. The existing crop button tracks image readiness.
  const observer = new doc.defaultView.MutationObserver(() => {
    if (previous?.afterImage !== runtime.currentImage) { previous = null; undo.disabled = true; }
    get('preset').value = elements.gelLadderPresetSelect.value;
  });
  observer.observe(elements.gelCropModeBtn, { attributes: true, attributeFilter: ['disabled'] });
  return { start, restore, destroy() { disposed = true; abort?.abort(); observer.disconnect(); listeners.forEach(remove => remove()); } };
}
