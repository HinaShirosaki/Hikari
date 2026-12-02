import { createPresentation } from "../../lib/i18n/presentation.js";
import "./localization.js";
const i18nUi = createPresentation("dna");
import { escapeHtml } from '../../lib/html.js';
import { clamp, cleanText, normalizeSequenceText } from './shared.js';
import { copyPrimerValueFromEvent } from './primer-copy.js';
import { annotatePrimersOnSelectedRecord } from './primer-annotation.js';
import { createDonorSelection } from './cloning-design/donor-selection.js';
import { createProteinBuilderCloningNotebookPage } from './protein-builder-cloning-notebook.js';
import { createSequenceViewerCloningDesignNotebookPage } from './cloning-design-notebook.js';
import { confirmCloningDesign, describeCloningDesignConfirmation } from './cloning-design-confirm.js';
import { asArray } from '../../lib/normalize.js';
import { buildSourceKey, deriveDefaultInsertRange, getEditEndIndex, getEditStartIndex } from './cloning-design/edit-ranges.js';
import { formatStrategyLabel } from './cloning-design/formatting.js';
import { buildDisplayPlan } from './cloning-design/plan-building.js';
import { isVisibleElement, renderPlanSummary, renderPrimerTable, renderProcedure, renderRestrictionEnzymes, renderWarnings } from './cloning-design/plan-rendering.js';
import { RESTRICTION_LIGATION_STRATEGY, STRATEGIES, STRATEGY_WHOLE_PLASMID, canConfirmCloningDesignPlan, cloningStrategyUsesDonor, cloningStrategyUsesInsertRange, isCloningDesignPlanActionable } from './cloning-design/strategies.js';
import { createPrimerAnnealingController } from './cloning-design/primer-annealing.js';
import { replacePlanPrimers } from './cloning-design/primer-annealing-model.js';
import { createCloningNotebookDestination } from './cloning-design/notebook-destination.js';

export function createSequenceViewerCloningDesignController(config = {}) {
  const elements = config?.elements || {};
  const state = config?.state || {};
  const getSelectedRecord = config?.getSelectedRecord || (() => null);
  const getCloningDesignSource = config?.getCloningDesignSource || (() => null);
  const setStatus = config?.setStatus || (() => {});
  const persistFeatureMutation = config?.persistFeatureMutation || (async () => {});
  const onRequestPrimerOrder = config?.onRequestPrimerOrder || (() => {});
  const onSavePrimersToLibrary = config?.onSavePrimersToLibrary || (() => {});
  const getBridge = config?.getBridge || (() => null);
  const getStoragePath = config?.getStoragePath || (() => '');
  const onNavigateCloningDesign = config?.onNavigateCloningDesign || (() => {});
  const onReturnToDetail = config?.onReturnToDetail || (() => {});
  const onDesignConfirmed = config?.onDesignConfirmed || (async () => {});
  const appState = config?.appState;
  const persist = config?.persist;
  const createId = config?.createId;
  const saveProtocolRecord = config?.saveProtocolRecord;
  const onNotebookEntriesChanged = config?.onNotebookEntriesChanged;

  const {
    resetDonor,
    selectDonorEntry,
    getActiveDonor,
    renderDonorPanel,
    isDonorHydrationPending
  } = createDonorSelection({
    state,
    elements,
    getBridge,
    getStoragePath,
    getDesignState: () => getDesignState(),
    setStatus,
    syncControls: () => syncControls(),
    render: () => render()
  });
  // Confirming writes two library entries, so the button stays down until both
  // have settled rather than letting a double click write the product twice.
  let confirmPending = false;
  // Hydrating a seeded donor is a disk read. Designing before it lands templates
  // the PCR off this record instead, so every insert route comes back
  // infeasible -- and that stale plan stays on screen once the donor arrives,
  // because a re-render does not re-run the design.
  let donorReady = Promise.resolve();
  let projectReady = Promise.resolve();
  const destination = createCloningNotebookDestination({ state, appState,
    select: elements.cloningDesignProjectSelect, getDesignState, getBridge, getStoragePath,
    onChange: () => { if (getDesignState().displayPlan) saveDesignNotebook(getDesignState().displayPlan, { allowReviewDraft: true }); render(); }
  });
  const primerAnnealing = createPrimerAnnealingController({
    root: elements.cloningDesignResult,
    getContext: () => ({
      displayPlan: getDesignState().displayPlan,
      source: getCloningDesignSource(), record: getSelectedRecord(), donor: getActiveDonor(),
      tmFloor: getDesignState().primerTmFloor,
      locked: confirmPending || Boolean(getDesignState().storedAgentDesign)
    }),
    getBridge, getStoragePath,
    onApply: applyPrimerLengths,
    onTmFloorChange: value => { getDesignState().primerTmFloor = value; persist?.(); }
  });

  function availableStrategies() {
    const supported = getCloningDesignSource()?.supportedStrategies;
    return Array.isArray(supported)
      ? supported.map((id) => [...STRATEGIES, RESTRICTION_LIGATION_STRATEGY].find((strategy) => strategy.id === id)).filter(Boolean)
      : STRATEGIES;
  }

  function getDesignState() {
    if (!state.cloningDesign || typeof state.cloningDesign !== 'object') {
      state.cloningDesign = {};
    }
    if (!availableStrategies().some((strategy) => strategy.id === state.cloningDesign.strategy)) {
      state.cloningDesign.strategy = getCloningDesignSource()?.defaultStrategy || STRATEGY_WHOLE_PLASMID;
    }
    return state.cloningDesign;
  }

  function normalizeRangeForCurrentSource(source = getCloningDesignSource(), record = getSelectedRecord()) {
    const designState = getDesignState();
    const sequenceLength = normalizeSequenceText(record?.sequence || source?.editedSequence || '').length;
    if (!sequenceLength) {
      return { start: 0, end: 0 };
    }

    const defaultRange = deriveDefaultInsertRange(record, source);
    let start = Number.isFinite(Number(designState.insertStart))
      ? Math.round(Number(designState.insertStart))
      : defaultRange.start;
    let end = Number.isFinite(Number(designState.insertEnd))
      ? Math.round(Number(designState.insertEnd))
      : defaultRange.end;

    start = clamp(start, 0, Math.max(0, sequenceLength - 1));
    end = clamp(end, start + 1, sequenceLength);

    const editStart = clamp(getEditStartIndex(source), 0, sequenceLength - 1);
    const editEnd = clamp(Math.max(editStart + 1, getEditEndIndex(source)), editStart + 1, sequenceLength);
    start = Math.min(start, editStart);
    end = Math.max(end, editEnd);

    designState.insertStart = start;
    designState.insertEnd = end;
    if (elements.cloningDesignInsertStartInput) {
      elements.cloningDesignInsertStartInput.value = String(start + 1);
    }
    if (elements.cloningDesignInsertEndInput) {
      elements.cloningDesignInsertEndInput.value = String(end);
    }
    return { start, end };
  }

  function resetForSource(source = getCloningDesignSource(), record = getSelectedRecord()) {
    const designState = getDesignState();
    const sourceKey = buildSourceKey(source);
    if (designState.sourceKey === sourceKey) {
      return;
    }
    const defaultRange = deriveDefaultInsertRange(record, source);
    designState.sourceKey = sourceKey;
    designState.storedAgentDesign = null;
    designState.strategy = source?.defaultStrategy || STRATEGY_WHOLE_PLASMID;
    designState.insertStart = defaultRange.start;
    designState.insertEnd = defaultRange.end;
    // Vector Builder records which stored vector a replacement came from; that
    // vector is the PCR template, so the donor starts out already chosen.
    const seededDonorId = cleanText(source?.donorEntryId, 200);
    designState.donorEntryId = seededDonorId;
    resetDonor();
    donorReady = seededDonorId
      ? selectDonorEntry(seededDonorId, { silent: true })
      : Promise.resolve();
    designState.displayPlan = null;
    designState.notebookEntryId = source?.notebookEntryId || '';
    projectReady = destination.reset(source).catch(() => {});
  }

  function hasDesignSource() {
    const source = getCloningDesignSource();
    const record = getSelectedRecord();
    const editedSequence = normalizeSequenceText(source?.editedSequence || '');
    const currentSequence = normalizeSequenceText(record?.sequence || '');
    return Boolean(source?.editRequest && editedSequence.length && currentSequence && editedSequence === currentSequence);
  }

  function renderStrategyButtons() {
    if (!elements.cloningDesignStrategyList) {
      return;
    }
    const designState = getDesignState();
    i18nUi.setHtml(elements.cloningDesignStrategyList, availableStrategies()
      .map((strategy) => `
        <button
          type="button"
          class="sequence-viewer-mode-btn${designState.strategy === strategy.id ? ' sequence-viewer-mode-btn-active' : ''}"
          data-cloning-design-strategy="${escapeHtml(strategy.id)}"
          aria-pressed="${designState.strategy === strategy.id}"
        >
          ${escapeHtml(strategy.label)}
        </button>
      `)
      .join(''));
  }

  function renderPlanResult() {
    if (!elements.cloningDesignResult) {
      return;
    }
    const designState = getDesignState();
    const source = getCloningDesignSource();
    const record = getSelectedRecord();
    const range = normalizeRangeForCurrentSource(source, record);
    const displayPlan = designState.displayPlan;

    if (!hasDesignSource()) {
      i18nUi.setHtml(elements.cloningDesignResult, `<p class="small-note">${i18nUi.html("No sequence edit is available for primer design.")}</p>`);
      return;
    }

    if (!displayPlan) {
      i18nUi.setHtml(elements.cloningDesignResult, `<p class="small-note">${i18nUi.html("Choose a route, then design primers.")}</p>`);
      return;
    }

    const restrictionEnzymesHtml = renderRestrictionEnzymes(displayPlan);
    i18nUi.setHtml(elements.cloningDesignResult, `
      <section class="sequence-viewer-cloning-design-result-section">
        <div class="result-card-head">
          <h4>${i18nUi.html("Plan")}</h4>
        </div>
        ${renderPlanSummary(displayPlan, source, range)}
      </section>
      ${restrictionEnzymesHtml ? `
      <section class="sequence-viewer-cloning-design-result-section">
        <div class="result-card-head">
          <h4>${i18nUi.html("Digestion Enzymes")}</h4>
        </div>
        ${restrictionEnzymesHtml}
      </section>` : ''}
      ${asArray(displayPlan.primers).length ? '<section class="sequence-viewer-cloning-design-result-section primer-annealing" data-primer-annealing-host></section>' : ''}
      <section class="sequence-viewer-cloning-design-result-section sequence-viewer-cloning-design-result-section-compact">
        <div class="result-card-head">
          <h4>${i18nUi.html("Primers")} <span class="sequence-viewer-cloning-design-count">${asArray(displayPlan.primers).length}</span></h4>
          <div class="form-actions">
          ${asArray(displayPlan.primers).length
            ? `<button type="button" class="ghost-btn" data-cloning-design-action="save-primers">${i18nUi.html("Save All to Primer Library")}</button>`
            : ''}
          ${isCloningDesignPlanActionable(displayPlan)
            ? `<button type="button" class="ghost-btn" data-cloning-design-action="order-primers">${i18nUi.html("Order primers")}</button>`
            : ''}
          </div>
        </div>
        ${renderPrimerTable(asArray(displayPlan.primers))}
      </section>
      <section class="sequence-viewer-cloning-design-result-section sequence-viewer-cloning-design-result-section-compact">
        <div class="result-card-head">
          <h4>${i18nUi.html("Procedure")}</h4>
        </div>
        ${renderProcedure(displayPlan)}
      </section>
      ${asArray(displayPlan.warnings).length ? `
      <section class="sequence-viewer-cloning-design-result-section sequence-viewer-cloning-design-warnings" data-i18n-aria-label="dna.full.2c41ea5c" aria-label="Design warnings">
        <div class="result-card-head"><h4>${i18nUi.html("Warnings")}</h4></div>
        ${renderWarnings(asArray(displayPlan.warnings))}
      </section>` : ''}

    `);
    primerAnnealing.render();
  }

  function syncControls() {
    const designState = getDesignState();
    const hasSource = hasDesignSource();
    destination.render(confirmPending || Boolean(designState.storedAgentDesign));
    const usesRange = !designState.storedAgentDesign && !getCloningDesignSource()?.proteinBuilderDesign && cloningStrategyUsesInsertRange(designState.strategy);
    if (elements.cloningDesignRangePanel) {
      elements.cloningDesignRangePanel.hidden = !usesRange;
    }
    // Only insert routes amplify something that could come off another plasmid;
    // whole-plasmid and Q5/KLD are PCRs on this record by definition.
    const usesDonor = !designState.storedAgentDesign && !getCloningDesignSource()?.proteinBuilderDesign && cloningStrategyUsesDonor(designState.strategy);
    if (elements.cloningDesignDonorPanel) {
      elements.cloningDesignDonorPanel.hidden = !usesDonor;
    }
    if (elements.cloningDesignRunBtn) {
      elements.cloningDesignRunBtn.disabled = Boolean(designState.storedAgentDesign) || !hasSource || isDonorHydrationPending() || destination.isLoading() || confirmPending;
    }
    if (elements.cloningDesignConfirmBtn) {
      // Confirmation saves the working product and generated primers. Review
      // warnings remain visible, but do not prevent saving that draft.
      elements.cloningDesignConfirmBtn.disabled = Boolean(designState.storedAgentDesign) || confirmPending
        || !hasSource
        || !destination.getProject() || destination.isLoading()
        || !canConfirmCloningDesignPlan(designState.displayPlan);
      i18nUi.setText(elements.cloningDesignConfirmBtn, (confirmPending ? i18nUi.message("Confirming…") : i18nUi.message("Confirm Design")));
    }
    if (elements.cloningDesignStatus) {
      i18nUi.setOwnedText(elements.cloningDesignStatus, (hasSource
        ? (destination.getProject() ? i18nUi.message("{p0} ready.", { p0: formatStrategyLabel(designState.strategy) }) : destination.requiredMessage())
        : i18nUi.message("Edit the active sequence to enable cloning design.")));
      elements.cloningDesignStatus.classList.toggle('is-error', !hasSource || !destination.getProject());
    }
  }

  function render() {
    if (!hasDesignSource()) {
      renderStrategyButtons();
      renderDonorPanel();
      syncControls();
      renderPlanResult();
      return;
    }
    resetForSource();
    normalizeRangeForCurrentSource();
    renderStrategyButtons();
    renderDonorPanel();
    syncControls();
    renderPlanResult();
  }

  function designPrimers() {
    if (!hasDesignSource()) {
      setStatus(i18nUi.text("Edit the active sequence before opening cloning design."), true);
      render();
      return;
    }
    const source = getCloningDesignSource();
    const record = getSelectedRecord();
    const designState = getDesignState();
    const range = normalizeRangeForCurrentSource(source, record);
    const displayPlan = buildDisplayPlan({
      strategy: designState.strategy,
      source,
      record,
      range,
      donor: getActiveDonor()
    });
    designState.displayPlan = displayPlan;
    const primers = asArray(displayPlan?.primers);
    const primerCount = primers.length;
    const { notebookResult, notebookError } = saveDesignNotebook(displayPlan);
    const notebookStatus = notebookResult?.entry
      ? ` Saved Notebook page “${notebookResult.entry.experimentName}”.`
      : (notebookError ? ` The Notebook page could not be saved: ${notebookError}.` : '');
    setStatus(
      i18nUi.text((primerCount === 1 ? "{p0} designed {p1} primer.{p3}" : "{p0} designed {p1} primers.{p3}"), { p0: formatStrategyLabel(designState.strategy), p1: primerCount.toLocaleString(), p3: notebookStatus }),
      !displayPlan?.feasible || Boolean(notebookError)
    );
    render();
    if (isCloningDesignPlanActionable(displayPlan)) {
      void annotatePrimersOnSelectedRecord({
        state,
        primers,
        target: 'product',
        persistFeatureMutation,
        label: `Annotated ${formatStrategyLabel(designState.strategy)} primers on the sequence.`
      });
    }
  }

  function saveDesignNotebook(displayPlan, { allowReviewDraft = false } = {}) {
    const designState = getDesignState();
    const source = getCloningDesignSource();
    const record = getSelectedRecord();
    let notebookResult = null;
    let notebookError = '';
    const project = destination.getProject();
    if (!project) return { notebookResult, notebookError: destination.requiredMessage() };
    try {
      notebookResult = source?.proteinBuilderDesign ? (displayPlan.feasible || allowReviewDraft ? createProteinBuilderCloningNotebookPage({
        state: appState, persist, createId, project, saveProtocolRecord, onNotebookEntriesChanged,
        entryId: designState.notebookEntryId,
        sourceEntryId: source.parentEntryId,
        donorEntryId: getActiveDonor()?.id || source.donorEntryId,
        ...source.proteinBuilderDesign,
        assembledRecord: record,
        plan: allowReviewDraft ? { ...displayPlan.plans[0]?.plan, feasible: displayPlan.feasible, warnings: displayPlan.warnings } : displayPlan.plans[0]?.plan
      }) : null) : createSequenceViewerCloningDesignNotebookPage({
        state: appState,
        persist,
        createId,
        project,
        saveProtocolRecord,
        onNotebookEntriesChanged,
        entryId: designState.notebookEntryId,
        source: { ...source, donorEntryId: getActiveDonor()?.id || source.donorEntryId },
        record,
        displayPlan,
        allowReviewDraft
      });
      if (notebookResult?.entry?.id) {
        designState.notebookEntryId = notebookResult.entry.id;
      }
    } catch (error) {
      notebookError = cleanText(error?.message || error, 400) || 'Unknown persistence error';
    }
    return { notebookResult, notebookError };
  }

  function applyPrimerLengths(updates, coupling) {
    const designState = getDesignState();
    if (confirmPending || designState.storedAgentDesign || !updates.length
      || updates.some(update => !designState.displayPlan?.primers?.[update.index])) return null;
    const nextPlan = replacePlanPrimers(designState.displayPlan, updates, coupling);
    designState.displayPlan = nextPlan;
    const { notebookError } = saveDesignNotebook(nextPlan, { allowReviewDraft: true });
    void annotatePrimersOnSelectedRecord({ state, primers: nextPlan.primers, target: 'product', persistFeatureMutation });
    setStatus(notebookError
      ? i18nUi.text('Primer updated. The Notebook page could not be saved: {error}', { error: notebookError })
      : updates.length > 1 ? i18nUi.text('Linked primers updated. Review primer-pair balance and the PCR program before use.')
        : i18nUi.text('Primer updated. Review primer-pair balance and the PCR program before use.'),
    Boolean(notebookError) || !nextPlan.feasible);
    render();
    return nextPlan;
  }

  async function confirmDesign() {
    const designState = getDesignState();
    const confirmedPlan = designState.displayPlan;
    const primers = asArray(confirmedPlan?.primers);
    if (confirmPending) return null;
    if (!destination.getProject()) { setStatus(destination.requiredMessage(), true); return null; }
    if (designState.storedAgentDesign || !hasDesignSource() || !canConfirmCloningDesignPlan(confirmedPlan)) {
      setStatus(i18nUi.text("Generate primers for the current sequence before confirming the design."), true);
      return null;
    }
    confirmPending = true;
    syncControls();
    const confirmedRecord = getSelectedRecord();
    const confirmedSource = getCloningDesignSource();
    const confirmedIndex = state.selectedRecordIndex;
    const confirmedDesignId = asArray(appState?.notebookEntries).find(entry => entry.id === designState.notebookEntryId)?.cloningContext?.designId;
    try {
      const result = await confirmCloningDesign({
        record: confirmedRecord,
        source: confirmedSource,
        primers,
        bridge: getBridge(),
        storagePath: getStoragePath()
      });
      if (confirmedDesignId) {
        asArray(appState?.notebookEntries).filter(entry => entry.cloningContext?.designId === confirmedDesignId && entry.notebookState !== 'executed')
          .forEach(entry => { entry.cloningContext = { ...entry.cloningContext, productEntryId: result.productEntry.id }; });
        persist?.();
      }
      // Disk writes may finish after the user has opened another record. The
      // saved product must not replace that record or steal its library ID.
      if (getSelectedRecord() !== confirmedRecord || state.selectedRecordIndex !== confirmedIndex
        || getCloningDesignSource() !== confirmedSource) {
        return result;
      }
      // The product record came back carrying the primer annotations, so it
      // replaces the working copy before anything re-renders.
      const records = asArray(state.records);
      const index = clamp(state.selectedRecordIndex, 0, Math.max(0, records.length - 1));
      if (records[index]) {
        state.records = records.map((entry, position) => (position === index ? result.productRecord : entry));
        state.selectedFeatureIndex = -1;
      }
      await onDesignConfirmed(result);
      if (confirmedSource?.proteinBuilderDesign) onReturnToDetail();
      const needsReview = !confirmedPlan.feasible;
      const message = describeCloningDesignConfirmation(result);
      setStatus((((((needsReview ? i18nUi.text("{p0} Design still needs review; check the design warnings.", { p0: message }) : message))))),
        needsReview || result.templates.some((template) => template.error || template.unplaced.length));
      return result;
    } catch (error) {
      setStatus((((((error?.message || i18nUi.text("Failed to confirm the design.")))))), true);
      return null;
    } finally {
      confirmPending = false;
      syncControls();
    }
  }

  function storedDisplayPlan(design, method) {
    const route = design.routes?.find(r => r.method === method);
    return {
      strategy: method, feasible: Boolean(route?.feasible),
      primers: (route?.stages || []).flatMap(stage => (stage.primers || []).map(p => ({ ...p, groupLabel: `Stage ${stage.stage}: ${p.groupLabel || ''}` }))),
      plans: (route?.stages || []).flatMap(stage => stage.plans || []),
      warnings: [...(design.warnings || []), ...(route?.stages || []).flatMap(stage => stage.warnings || []), ...(!route ? ['This route was not evaluated.'] : [])],
      summary: route?.stages?.at(-1)?.summary || {}
    };
  }
  function openStoredPlan(design) {
    resetForSource();
    const designState = getDesignState();
    designState.storedAgentDesign = design;
    designState.strategy = design.recommended_method || design.routes?.[0]?.method || STRATEGY_WHOLE_PLASMID;
    designState.displayPlan = storedDisplayPlan(design, designState.strategy);
    onNavigateCloningDesign();
    render();
    return true;
  }
  function open() {
    if (!hasDesignSource()) {
      setStatus(i18nUi.text("Edit the active sequence before opening cloning design."), true);
      render();
      return false;
    }
    resetForSource();
    onNavigateCloningDesign();
    render();
    const source = getCloningDesignSource();
    void Promise.all([donorReady, projectReady]).then(() => {
      if (getCloningDesignSource() === source && !getDesignState().displayPlan) {
        designPrimers();
      }
    });
    return true;
  }

  function bindEvents() {
    primerAnnealing.bindEvents();
    elements.cloningDesignBackBtn?.addEventListener('click', (event) => {
      event.preventDefault();
      onReturnToDetail();
    });

    elements.cloningDesignStrategyList?.addEventListener('click', (event) => {
      const strategyId = cleanText(
        event?.target?.closest?.('[data-cloning-design-strategy]')?.dataset?.cloningDesignStrategy,
        80
      );
      if (!availableStrategies().some((strategy) => strategy.id === strategyId)) {
        return;
      }
      const designState = getDesignState();
      if (designState.strategy !== strategyId) {
        designState.strategy = strategyId;
        designState.displayPlan = designState.storedAgentDesign ? storedDisplayPlan(designState.storedAgentDesign, strategyId) : null;
      }
      render();
    });

    const handleRangeInput = () => {
      const designState = getDesignState();
      designState.insertStart = Math.max(0, Math.round(Number(elements.cloningDesignInsertStartInput?.value) || 1) - 1);
      designState.insertEnd = Math.max(1, Math.round(Number(elements.cloningDesignInsertEndInput?.value) || 1));
      designState.displayPlan = null;
      render();
    };

    elements.cloningDesignDonorSelect?.addEventListener('change', () => {
      void selectDonorEntry(cleanText(elements.cloningDesignDonorSelect?.value, 200));
    });

    elements.cloningDesignInsertStartInput?.addEventListener('change', handleRangeInput);
    elements.cloningDesignInsertEndInput?.addEventListener('change', handleRangeInput);

    elements.cloningDesignRunBtn?.addEventListener('click', (event) => {
      event.preventDefault();
      designPrimers();
    });

    elements.cloningDesignConfirmBtn?.addEventListener('click', (event) => {
      event.preventDefault();
      void confirmDesign();
    });

    elements.cloningDesignResult?.addEventListener('click', (event) => {
      if (event?.target?.closest?.('[data-cloning-design-action="save-primers"]')) {
        event.preventDefault();
        onSavePrimersToLibrary(asArray(getDesignState().displayPlan?.primers));
        return;
      }
      if (event?.target?.closest?.('[data-cloning-design-action="order-primers"]')) {
        event.preventDefault();
        const displayPlan = getDesignState().displayPlan;
        if (isCloningDesignPlanActionable(displayPlan)) {
          onRequestPrimerOrder(asArray(displayPlan.primers));
        } else {
          setStatus(i18nUi.text("Generate a feasible, complete primer design before ordering primers."), true);
        }
        return;
      }
      void (async () => {
        const result = await copyPrimerValueFromEvent(event);
        if (!result.handled) {
          return;
        }
        const label = result.kind === 'sequence' ? 'primer sequence' : 'primer name';
        setStatus(
          (((((result.copied ? i18nUi.text("Copied {p0}.", { p0: label }) : i18nUi.text("Clipboard access is unavailable. Copy the {p0} directly from the table.", { p0: label })))))),
          !result.copied
        );
      })();
    });
  }

  return {
    bindEvents,
    confirmDesign,
    designPrimers,
    hasDesignSource,
    openStoredPlan,
    isOpen: () => isVisibleElement(elements.cloningDesignWorkspace),
    open,
    render,
    syncControls
  };
}

export {
  cloningStrategyUsesInsertRange,
  cloningStrategyUsesDonor,
  isCloningDesignPlanActionable
} from './cloning-design/strategies.js';
export { buildDisplayPlan } from './cloning-design/plan-building.js';
