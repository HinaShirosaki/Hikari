import { bindDetailToolbarEvents } from './detail-events/toolbar-bindings.js';
import { bindSequenceHostEvents } from './detail-events/sequence-host-bindings.js';
import { bindDetailDialogEvents } from './detail-events/dialog-bindings.js';


export function bindSequenceViewerDetailEvents(config = {}) {
  // Each binder reads the whole context, so every callback is defaulted here
  // once instead of being unpacked and then repacked under the same name. The
  // defaults are load-bearing: a binder calls these from event handlers, and
  // `getVisibleFeaturesForRecord(...)[i]` on an absent one would throw at click
  // time rather than at bind time. The reflow selfcheck supplies three.
  const bindingContext = {
    elements: config?.elements || {},
    state: config?.state || {},
    getSelectedRecord: config?.getSelectedRecord || (() => null),
    getVisibleFeaturesForRecord: config?.getVisibleFeaturesForRecord || (() => []),
    clearSequenceSelection: config?.clearSequenceSelection || (() => {}),
    hideFeatureContextMenu: config?.hideFeatureContextMenu || (() => {}),
    hideFeatureEditor: config?.hideFeatureEditor || (() => {}),
    hidePrimerDesignOverlay: config?.hidePrimerDesignOverlay || (() => {}),
    hideSequenceEditDialog: config?.hideSequenceEditDialog || (() => {}),
    hideSequenceHoverTooltip: config?.hideSequenceHoverTooltip || (() => {}),
    showSequenceHoverTooltip: config?.showSequenceHoverTooltip || (() => {}),
    renderActiveRecord: config?.renderActiveRecord || (() => {}),
    renderSequence: config?.renderSequence || (() => {}),
    updateSequenceCursor: config?.updateSequenceCursor || (() => {}),
    renderSelectedFeatureDetail: config?.renderSelectedFeatureDetail || (() => {}),
    setOrfViewEnabled: config?.setOrfViewEnabled || (() => {}),
    readOrfStopCodonsFromControls: config?.readOrfStopCodonsFromControls || (() => ({})),
    setOrfStopCodons: config?.setOrfStopCodons || (() => {}),
    readOrfFrameFilterFromControls: config?.readOrfFrameFilterFromControls || (() => ({})),
    setOrfFrameFilter: config?.setOrfFrameFilter || (() => {}),
    setRestrictionVendorFilter: config?.setRestrictionVendorFilter || (() => {}),
    setShowPrimers: config?.setShowPrimers || (() => {}),
    setStatus: config?.setStatus || (() => {}),
    resolveSequenceBoundaryFromEvent: config?.resolveSequenceBoundaryFromEvent || (() => null),
    resolveFeatureActionContext: config?.resolveFeatureActionContext || (() => null),
    renderFeatureContextMenu: config?.renderFeatureContextMenu || (() => {}),
    resolveAminoAcidActionContext: config?.resolveAminoAcidActionContext || (() => null),
    renderAminoAcidContextMenu: config?.renderAminoAcidContextMenu || (() => {}),
    renderCursorContextMenu: config?.renderCursorContextMenu || (() => {}),
    applyCursorAction: config?.applyCursorAction || (async () => {}),
    applyAminoAcidReplacement: config?.applyAminoAcidReplacement || (async () => {}),
    openFeatureEditor: config?.openFeatureEditor || (() => {}),
    openPrimerDesignOverlay: config?.openPrimerDesignOverlay || (() => {}),
    orderDesignedPrimers: config?.orderDesignedPrimers || (() => {}),
    saveDesignedPrimers: config?.saveDesignedPrimers || (() => {}),
    deleteFeatureFromContext: config?.deleteFeatureFromContext || (async () => {}),
    applyFeatureEditorChanges: config?.applyFeatureEditorChanges || (async () => {}),
    getActiveFeatureActionContext: config?.getActiveFeatureActionContext || (() => null),
    openSequenceEditFromKeyboardEvent: config?.openSequenceEditFromKeyboardEvent || (() => false),
    applySequenceEditDialog: config?.applySequenceEditDialog || (async () => {}),
    hasOpenSequenceEditDialog: config?.hasOpenSequenceEditDialog || (() => false),
    onRequestSave: config?.onRequestSave || (() => {}),
    onSaveDnaFragment: config.onSaveDnaFragment,
    onRequestAnnotate: config?.onRequestAnnotate || (() => {}),
    onRequestAlignment: config?.onRequestAlignment || (() => {}),
    onRequestCloningDesign: config?.onRequestCloningDesign || (() => {}),
    onSelectAlignmentSession: config?.onSelectAlignmentSession || (() => {}),
    onConfirmProteinBuilderConstruct: config?.onConfirmProteinBuilderConstruct || (() => {}),
    onReturnToProteinBuilder: config?.onReturnToProteinBuilder || (() => {}),
    onReferenceRecordChanged: config?.onReferenceRecordChanged || (() => {})
  };
  const { elements, getSelectedRecord, renderSequence } = bindingContext;

  const { closeToolbarMenus } = bindDetailToolbarEvents(bindingContext);
  bindSequenceHostEvents(bindingContext);
  bindDetailDialogEvents(bindingContext, { closeToolbarMenus });

  // The host resizes whenever the window or a rail does, so watching it covers
  // both; a separate window resize listener would only re-flow a second time.
  if (elements.sequenceHost
    && typeof globalThis.ResizeObserver === 'function'
    && typeof globalThis.requestAnimationFrame === 'function') {
    let lastWidth = elements.sequenceHost.clientWidth || 0;
    let reflowPending = false;
    const reflowSequence = () => {
      reflowPending = false;
      const width = elements.sequenceHost.clientWidth || 0;
      // A hidden host measures 0 and would re-flow at the fallback line length.
      if (!width || width === lastWidth) {
        return;
      }
      renderSequence(getSelectedRecord(), { preserveScroll: true });
      // Store the post-render width so a scrollbar appearing/disappearing during
      // the re-flow settles instead of bouncing the observer.
      lastWidth = elements.sequenceHost.clientWidth || width;
    };
    const observer = new globalThis.ResizeObserver(() => {
      // A rail drag fires this every frame, and re-rendering inside the callback
      // is what trips Chromium's undelivered-notifications warning.
      if (reflowPending) {
        return;
      }
      reflowPending = true;
      globalThis.requestAnimationFrame(reflowSequence);
    });
    observer.observe(elements.sequenceHost);
  }
}
