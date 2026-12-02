import { createPresentation } from "../../../lib/i18n/presentation.js";
import "../localization.js";
const i18nUi = createPresentation("dna");
import { showTransientNotice } from '../../../lib/notify.js';
import { cleanText, normalizeSequenceText } from '../shared.js';
import {
  CODON_USAGE_PROFILES,
  REVERSE_TRANSLATE_DEFAULT_ORGANISM
} from '../calculations/sequence.js';
import {
  buildProteinArchitectureName,
  buildProteinTargetLabel
} from '../sequence-naming.js';
import { sanitizeProteinAssemblySequence } from './assembly-model.js';
import { buildConstruct } from './protein-construct.js';
import { DEFAULT_CHAIN } from './constants.js';
import { resolvePoiSourceFromRecord } from './record-dna.js';
import { cloneLibraryRow, createPoiRow } from './row-factory.js';

const STANDARD_PROTEIN_RESIDUES = 'ACDEFGHIKLMNPQRSTVWY*';

export function createProteinBuilderContext(config = {}) {
  const elements = config?.elements || {};
  const state = {
    nextRowId: 1,
    rows: [],
    selectedRowId: '',
    blockSearchQuery: '',
    featureSearchQuery: '',
    featureSearchResults: [],
    isSearchingFeatures: false,
    // A stored feature usually sits in several vectors, and which one is picked
    // is the plasmid that block gets amplified from.
    featureSelectedId: '',
    featureHostId: '',
    // Hydrated host records keyed by library entry id, for the plasmid preview.
    featureHostRecords: new Map(),
    featureHostRequestId: 0,
    // What the assembled sequence says once it has been typed into: the chain
    // still builds the fusion, this carries the initiator M, the stop, or the
    // point mutation put on top of it.
    assembledSequenceOverride: '',
    dnaConstruct: null,
    assemblyDialogOpen: false,
    isLoadingAssemblyBackbones: false,
    isPreparingAssembly: false,
    storedBackbones: [],
    selectedBackboneId: '',
    suggestedConstructName: '',
    constructNameEdited: false
  };

  const ctx = {
    elements,
    state,
    getBridge: config?.getBridge || (() => null),
    getStoragePath: config?.getStoragePath || (() => ''),
    getSelectedRecord: config?.getSelectedRecord || (() => null),
    getSelectedEntryId: config?.getSelectedEntryId || (() => ''),
    getSelectedFeature: config?.getSelectedFeature || (() => null),
    hasStoragePath: config?.hasStoragePath || (() => false),
    setStatus: config?.setStatus || (() => {}),
    onNavigateHome: typeof config?.onNavigateHome === 'function' ? config.onNavigateHome : (() => {}),
    onNavigateBuilder: typeof config?.onNavigateBuilder === 'function' ? config.onNavigateBuilder : (() => {}),
    loadExternalRecord: typeof config?.loadExternalRecord === 'function' ? config.loadExternalRecord : (() => {}),
    getVectorInsertTarget: typeof config?.getVectorInsertTarget === 'function' ? config.getVectorInsertTarget : (() => null),
    onInsertIntoVector: typeof config?.onInsertIntoVector === 'function' ? config.onInsertIntoVector : (async () => false),
    onCancelVectorInsert: typeof config?.onCancelVectorInsert === 'function' ? config.onCancelVectorInsert : (() => {}),
    appState: config?.state && typeof config.state === 'object' ? config.state : null,
    persist: typeof config?.persist === 'function' ? config.persist : null,
    createId: typeof config?.createId === 'function' ? config.createId : null,
    onNotebookEntriesChanged: typeof config?.onNotebookEntriesChanged === 'function'
      ? config.onNotebookEntriesChanged
      : null
  };

  ctx.getCodonUsageProfile = function getCodonUsageProfile() {
    const requested = cleanText(elements.proteinBuilderCodonUsageSelect?.value, 80);
    return CODON_USAGE_PROFILES[requested] ? requested : REVERSE_TRANSLATE_DEFAULT_ORGANISM;
  };

  ctx.populateCodonUsageProfiles = function populateCodonUsageProfiles() {
    if (!elements.proteinBuilderCodonUsageSelect) {
      return;
    }
    const selected = ctx.getCodonUsageProfile();
    i18nUi.setHtml(elements.proteinBuilderCodonUsageSelect, Object.entries(CODON_USAGE_PROFILES)
      .map(([key, profile]) => `<option value="${key}"${key === selected ? ' selected' : ''}>${profile.label}</option>`)
      .join(''));
    elements.proteinBuilderCodonUsageSelect.value = selected;
  };

  ctx.setBuilderStatus = function setBuilderStatus(message, isError = false) {
    const text = String(message || '').trim();
    if (text) {
      showTransientNotice(text, { type: isError === true ? 'error' : 'success' });
    }
  };

  ctx.applyFeatureSearchStatus = function applyFeatureSearchStatus(message, isError = false) {
    if (!elements.proteinBuilderFeatureSearchStatus) {
      return;
    }
    i18nUi.setOwnedText(elements.proteinBuilderFeatureSearchStatus, String(message || ''));
    elements.proteinBuilderFeatureSearchStatus.classList.toggle('is-error', Boolean(isError));
  };

  ctx.setFeatureSearchStatus = function setFeatureSearchStatus(message, isError = false) {
    if (isError && message) {
      showTransientNotice(String(message), { type: 'error' });
    }
    ctx.applyFeatureSearchStatus(message, isError);
  };

  // When the Vector Builder sent us here with a target site, the primary action
  // becomes "splice into the open vector" instead of the stored-backbone
  // assembly, which stays available as the standalone entry point.
  ctx.syncVectorInsertControls = function syncVectorInsertControls() {
    const target = ctx.getVectorInsertTarget();
    const active = Boolean(target);
    if (elements.proteinBuilderInsertVectorBtn) {
      elements.proteinBuilderInsertVectorBtn.hidden = !active;
      elements.proteinBuilderInsertVectorBtn.disabled = Boolean(state.isPreparingAssembly);
    }
    if (elements.proteinBuilderCancelVectorBtn) {
      elements.proteinBuilderCancelVectorBtn.hidden = !active;
    }
    if (elements.proteinBuilderAssembleBtn) {
      elements.proteinBuilderAssembleBtn.hidden = active;
    }
  };

  ctx.insertConstructIntoVector = async function insertConstructIntoVector() {
    if (!state.dnaConstruct?.ok || !state.dnaConstruct?.sequence) {
      ctx.buildCurrentDnaSequence();
      if (!state.dnaConstruct?.ok || !state.dnaConstruct?.sequence) {
        ctx.setBuilderStatus(i18nUi.text("Resolve the construct errors before inserting it into the vector."), true);
        return;
      }
    }

    state.isPreparingAssembly = true;
    ctx.syncVectorInsertControls();
    try {
      const applied = await ctx.onInsertIntoVector({
        constructName: ctx.resolveConstructName(),
        dnaConstruct: state.dnaConstruct
      });
      if (applied) {
        ctx.setBuilderStatus(i18nUi.text("Inserted the construct into the open vector."));
      }
    } catch (error) {
      ctx.setBuilderStatus((((((error?.message || i18nUi.text("Failed to insert the construct into the vector.")))))), true);
    } finally {
      state.isPreparingAssembly = false;
      ctx.syncVectorInsertControls();
    }
  };

  ctx.syncFeatureSearchControls = function syncFeatureSearchControls() {
    const disabled = !ctx.hasStoragePath() || Boolean(state.isSearchingFeatures);
    if (elements.proteinBuilderFeatureSearchInput) {
      elements.proteinBuilderFeatureSearchInput.disabled = disabled;
    }
    if (elements.proteinBuilderAssembleBtn) {
      elements.proteinBuilderAssembleBtn.disabled = Boolean(state.isLoadingAssemblyBackbones || state.isPreparingAssembly);
    }
  };

  ctx.invalidateDnaConstruct = function invalidateDnaConstruct() {
    state.dnaConstruct = null;
  };

  ctx.appendRow = function appendRow(row, options = {}) {
    if (!row) {
      return;
    }
    const insertBeforePoi = options?.insertBeforePoi !== false;
    const selectedIndex = state.rows.findIndex((item) => item.id === state.selectedRowId);
    const poiIndex = state.rows.findIndex((item) => item.type === 'poi');
    if (insertBeforePoi && selectedIndex >= 0) {
      state.rows.splice(selectedIndex + 1, 0, row);
      state.selectedRowId = row.id;
      return;
    }
    if (insertBeforePoi && row.type !== 'poi' && poiIndex >= 0) {
      state.rows.splice(poiIndex, 0, row);
      state.selectedRowId = row.id;
      return;
    }
    state.rows.push(row);
    state.selectedRowId = row.id;
  };

  ctx.resetRows = function resetRows() {
    state.rows = [];
    state.suggestedConstructName = '';
    state.constructNameEdited = false;
    if (elements.proteinBuilderNameInput) {
      elements.proteinBuilderNameInput.value = '';
    }
    ctx.invalidateDnaConstruct();
    DEFAULT_CHAIN.forEach((entry) => {
      if (entry.kind === 'library') {
        ctx.appendRow(cloneLibraryRow(state.nextRowId++, entry.type, entry.libraryId), { insertBeforePoi: false });
      }
      if (entry.kind === 'poi') {
        ctx.appendRow(createPoiRow(state.nextRowId++), { insertBeforePoi: false });
      }
    });
    state.selectedRowId = state.rows[1]?.id || state.rows[0]?.id || '';
  };

  ctx.currentRows = function currentRows() {
    return state.rows.map((row) => ({ ...row }));
  };

  ctx.getCurrentDnaSource = function getCurrentDnaSource() {
    const record = ctx.getSelectedRecord();
    return {
      ...resolvePoiSourceFromRecord(record, ctx.getSelectedFeature()),
      entryId: ctx.getSelectedEntryId(),
      recordName: record?.name,
      recordSequence: record?.sequence
    };
  };

  ctx.getSuggestedConstructName = function getSuggestedConstructName() {
    const sourceName = buildProteinTargetLabel({
      recordName: ctx.getSelectedRecord()?.name,
      targetName: cleanText(ctx.getCurrentDnaSource()?.label, 140) || 'Current DNA'
    });
    return buildProteinArchitectureName({
      parts: state.rows.map((row) => ({
        label: row.type === 'poi' ? sourceName : row.label,
        type: row.type
      }))
    });
  };

  ctx.syncSuggestedConstructName = function syncSuggestedConstructName() {
    const suggested = ctx.getSuggestedConstructName();
    const current = cleanText(elements.proteinBuilderNameInput?.value, 140).trim();
    if (elements.proteinBuilderNameInput && (
      !state.constructNameEdited
      || !current
      || current === state.suggestedConstructName
    )) {
      elements.proteinBuilderNameInput.value = suggested;
    }
    state.suggestedConstructName = suggested;
    return suggested;
  };

  ctx.resolveConstructName = function resolveConstructName() {
    return cleanText(elements.proteinBuilderNameInput?.value, 140).trim()
      || state.suggestedConstructName
      || ctx.getSuggestedConstructName();
  };

  ctx.getProteinBuilderPayload = function getProteinBuilderPayload() {
    return {
      constructName: ctx.resolveConstructName(),
      activeDnaSource: ctx.getCurrentDnaSource(),
      rows: ctx.currentRows(),
      sequenceOverride: state.assembledSequenceOverride,
      codonUsageProfile: ctx.getCodonUsageProfile()
    };
  };

  ctx.setAssembledSequenceOverride = function setAssembledSequenceOverride(sequence) {
    const cleaned = sanitizeProteinAssemblySequence(sequence || '', true);
    const chain = buildConstruct(ctx.getProteinBuilderPayload()).chainSequence;
    // The 20 residues and a stop, plus whatever the chain itself already holds:
    // a block translated through an ambiguous codon carries an X, and a hand
    // edit must not silently drop it.
    const allowed = new Set([...STANDARD_PROTEIN_RESIDUES, ...chain]);
    const accepted = [...cleaned].filter((residue) => allowed.has(residue)).join('');
    const dropped = [...new Set([...cleaned].filter((residue) => !allowed.has(residue)))];
    // Typing the chain back in is the same as never having edited it.
    state.assembledSequenceOverride = accepted && accepted !== chain ? accepted : '';
    ctx.invalidateDnaConstruct();
    return { sequence: accepted, dropped };
  };

  ctx.getDnaBuildContextKey = function getDnaBuildContextKey() {
    const record = ctx.getSelectedRecord();
    const selectedFeature = ctx.getSelectedFeature();
    const recordKey = normalizeSequenceText(record?.sequence || '');
    const featureKey = selectedFeature
      ? [
          cleanText(selectedFeature?.name, 140),
          cleanText(selectedFeature?.type, 120),
          Number(selectedFeature?.strand) === -1 ? -1 : 1,
          (Array.isArray(selectedFeature?.segments) ? selectedFeature.segments : [])
            .map((segment) => `${Math.round(Number(segment?.start) || 0)}-${Math.round(Number(segment?.end) || 0)}`)
            .join(',')
        ].join('|')
      : '';
    return `${recordKey}::${featureKey}::${ctx.getCodonUsageProfile()}`;
  };

  ctx.populateCodonUsageProfiles();

  return ctx;
}
