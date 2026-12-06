import { createPresentation } from "../../lib/i18n/presentation.js";
import "./localization.js";
const i18nUi = createPresentation("tools");
import { bindToolMessage, toolFailure, toolNotice, toolUi } from './localization.js';
import { colonySummaryMarkup } from './colony-counter/summary.js';
// Colony counter tool.
//
// Responsibilities:
// - load and display colony plate images on layered canvases
// - support crop, mask, zoom, and pan interactions before counting
// - run the trained colony heatmap model and allow marker adjustments
// - present the annotated plate and count summary in a two-column workspace
import { bindFileDropTarget } from '../../lib/file-drop.js';
import { EMPTY_MASK, getCanvasPointerPosition } from './colony-counter/canvas-utils.js';
import { createColonyViewport } from './colony-counter/viewport.js';
import { createColonyPreviewRendering } from './colony-counter/preview-rendering.js';
import { createColonyImageCropping } from './colony-counter/image-cropping.js';
import { createColonyPointerInteractions } from './colony-counter/pointer-interactions.js';
import { createMaskAndModelCount } from './colony-counter/mask-and-model.js';
import { createColonyControlState } from './colony-counter/control-state.js';
import { shellText } from '../../lib/i18n/shell.js';

export function initColonyCounterTool() {
  // Core DOM nodes for image loading, crop controls, canvases, and summary output.
  const colonyCounterForm = document.getElementById('colony-counter-form');
  if (!colonyCounterForm) {
    return;
  }

  const colonyCounterShell = document.querySelector('#tool-colony-counter-view .colony-counter-shell');
  const colonyImageInput = document.getElementById('colony-image-file');
  const colonyAutoCountBtn = document.getElementById('colony-auto-count-btn');
  const colonyStartMaskBtn = document.getElementById('colony-start-mask-btn');
  const colonyMaskShapeButtons = document.querySelectorAll('[data-colony-mask-shape]');
  const colonyClearMaskBtn = document.getElementById('colony-clear-mask-btn');
  const colonyRunBtn = document.getElementById('colony-run-btn');
  const colonyResetBtn = document.getElementById('colony-reset-btn');
  const colonyStartCropBtn = document.getElementById('colony-start-crop-btn');
  const colonyApplyCropBtn = document.getElementById('colony-apply-crop-btn');
  const colonyCancelCropBtn = document.getElementById('colony-cancel-crop-btn');
  const colonyResetCropBtn = document.getElementById('colony-reset-crop-btn');
  const colonyCropMenuBtn = document.getElementById('colony-crop-menu-btn');
  const colonyCropMenu = document.getElementById('colony-crop-menu');
  const colonyClearMarkersBtn = document.getElementById('colony-clear-markers-btn');
  const colonyStatus = document.getElementById('colony-status');
  const colonySummary = document.getElementById('colony-summary');
  const colonyPreviewCanvas = document.getElementById('colony-preview-canvas');
  const colonyCropperShell = document.getElementById('colony-cropper-shell');
  const colonyCropperImage = document.getElementById('colony-cropper-image');
  const colonySourceCanvas = document.getElementById('colony-source-canvas');

  // Offscreen/original canvases hold source pixels separately from the zoomed display canvases.
  const colonySourceCtx = colonySourceCanvas?.getContext('2d', { willReadFrequently: true }) || null;
  const colonyOriginalCanvas = document.createElement('canvas');
  const colonyOriginalCtx = colonyOriginalCanvas.getContext('2d', { willReadFrequently: true });

  // In-memory interaction state for the current image, cropper session, markers, and viewport.
  const colonyState = {
    imageName: '',
    sourceWidth: 0,
    sourceHeight: 0,
    hasImage: false,
    cropper: null,
    markers: [],
    mask: { ...EMPTY_MASK },
    maskDraft: null,
    maskShape: 'rectangle',
    isDrawingMask: false,
    maskStartPoint: null,
    lastCountSource: 'manual',
    lastModelStats: null,
    isModelRunning: false,
    imageRevision: 0,
    isImageLoading: false,
    isCropLoading: false,
    zoom: 1,
    viewX: 0,
    viewY: 0,
    isPanning: false,
    panLastX: 0,
    panLastY: 0,
    panMoved: false,
    suppressNextClick: false
  };

  // Update the status line and optionally switch it into an error color.
  function setColonyStatus(message, isError = false) {
    if (isError && message) {
      toolNotice(message, { type: 'error' });
    }
    if (!colonyStatus) {
      return;
    }
    bindToolMessage(colonyStatus, message);
    colonyStatus.classList.toggle('is-error', Boolean(isError));
  }

  // Clear results when the tool returns to its initial state.
  function resetColonySummary() {
    if (!colonySummary) {
      return;
    }
    i18nUi.setText(colonySummary, '');
  }

  const {
    hasActiveMask,
    normalizeMask,
    isSourcePointInsideMask,
    resetViewport,
    setViewport,
    getViewport,
    sourceToPreviewPoint,
    previewToSourcePoint,
    sourceMaskToPreviewBox,
    drawMaskShapePath,
    buildMaskFromSourcePoints
  } = createColonyViewport({
    state: colonyState,
    getPreviewCanvas: () => colonyPreviewCanvas,
    getMaskMode: () => colonyState.maskShape
  });

  function getCountedMarkers() {
    return colonyState.markers.filter((marker) => isSourcePointInsideMask(marker));
  }

  // Render the current colony count and interaction hints.
  function renderColonySummary() {
    if (!colonySummary) {
      return;
    }
    const countedMarkers = getCountedMarkers();
    const count = countedMarkers.length;
    const total = colonyState.markers.length;
    i18nUi.setHtml(colonySummary, colonySummaryMarkup({ count, total, hasMask: hasActiveMask(), lastCountSource: colonyState.lastCountSource }));
  }

  // Check whether CropperJS is currently active on the loaded image.
  function isCropModeActive() {
    return Boolean(colonyState.cropper || colonyState.isCropLoading);
  }

  const getDisplaySettings = () => ({ maxProcessSize: 1600 });
  const getModelSettings = () => ({ threshold: 0.5, minDistance: 3 });

  const { renderPreviewCanvas } = createColonyPreviewRendering({
    state: colonyState,
    colonyPreviewCanvas,
    colonySourceCanvas,
    getDisplaySettings,
    getViewport,
    sourceToPreviewPoint,
    sourceMaskToPreviewBox,
    isSourcePointInsideMask,
    drawMaskShapePath
  });


  const { updateControlState } = createColonyControlState({
    state: colonyState,
    elements: {
      colonyRunBtn,
      colonyAutoCountBtn,
      colonyStartMaskBtn,
      colonyClearMaskBtn,
      colonyClearMarkersBtn,
      colonyStartCropBtn,
      colonyApplyCropBtn,
      colonyCancelCropBtn,
      colonyResetCropBtn,
      colonyCropMenuBtn,
      colonyPreviewCanvas,
      colonyMaskShapeButtons
    },
    isCropModeActive: () => isCropModeActive(),
    hasActiveMask,
    closeColonyCropMenu: () => closeColonyCropMenu()
  });

  const cropElements = {
    colonyImageInput,
    colonyCropMenu,
    colonyCropMenuBtn,
    colonyCropperImage,
    colonyCropperShell,
    colonySummary
  };
  const colonyCanvases = {
    colonySourceCanvas,
    colonySourceCtx,
    colonyOriginalCanvas,
    colonyOriginalCtx
  };
  const colonyViewport = {
    hasActiveMask,
    normalizeMask,
    isSourcePointInsideMask,
    resetViewport,
    setViewport,
    getViewport,
    sourceToPreviewPoint,
    previewToSourcePoint,
    buildMaskFromSourcePoints
  };

  const {
    closeColonyCropMenu,
    destroyCropper,
    clearMarkers,
    handleColonyImageFile,
    startCropMode,
    applyCrop,
    resetToOriginalImage
  } = createColonyImageCropping({
    state: colonyState,
    elements: cropElements,
    canvases: colonyCanvases,
    resetViewport,
    renderPreviewCanvas: () => renderPreviewCanvas(),
    renderColonySummary: () => renderColonySummary(),
    setColonyStatus: (message, isError) => setColonyStatus(message, isError),
    updateControlState: () => updateControlState()
  });

  const {
    finishPanning,
    finishMaskDrawingFromCanvasPoint,
    renderManualCountResult,
    resetColonyCounter,
    handlePreviewClick,
    handlePreviewMouseDown,
    handlePreviewMouseMove,
    handlePreviewWheel,
    handlePreviewContextMenu
  } = createColonyPointerInteractions({
    state: colonyState,
    elements: { colonyImageInput, colonyPreviewCanvas },
    canvases: colonyCanvases,
    viewport: colonyViewport,
    isCropModeActive: () => isCropModeActive(),
    destroyCropper: () => destroyCropper(),
    getCountedMarkers: () => getCountedMarkers(),
    renderPreviewCanvas: () => renderPreviewCanvas(),
    renderColonySummary: () => renderColonySummary(),
    resetColonySummary: () => resetColonySummary(),
    setColonyStatus: (message, isError) => setColonyStatus(message, isError),
    updateControlState: () => updateControlState()
  });

  const { startMaskDrawing, clearMask, runModelCount } = createMaskAndModelCount({
    state: colonyState,
    colonySourceCanvas,
    getModelSettings,
    isCropModeActive: () => isCropModeActive(),
    hasActiveMask,
    normalizeMask,
    renderPreviewCanvas: () => renderPreviewCanvas(),
    renderColonySummary: () => renderColonySummary(),
    setColonyStatus: (message, isError) => setColonyStatus(message, isError),
    updateControlState: () => updateControlState()
  });

  // Load a newly selected image file into the tool.
  colonyImageInput?.addEventListener('change', async () => {
    const file = colonyImageInput.files?.[0];
    await handleColonyImageFile(file);
  });

  bindFileDropTarget({
    target: colonyCounterShell || colonyCounterForm,
    caption: () => shellText('fileDrop.caption.colony'),
    accept: colonyImageInput?.getAttribute?.('accept') || 'image/*',
    onFiles: ([file]) => handleColonyImageFile(file, { syncFileInput: true }),
    onRejected: () => {
      setColonyStatus(toolUi('colony.dropImage'), true);
    },
    onError: (error) => {
      setColonyStatus(toolFailure(error, 'colony.dropFailed'), true);
    }
  });

  colonyCropMenuBtn?.addEventListener('click', () => {
    if (!colonyCropMenu) {
      return;
    }
    const willOpen = colonyCropMenu.hidden;
    colonyCropMenu.hidden = !willOpen;
    colonyCropMenuBtn.setAttribute('aria-expanded', String(willOpen));
  });

  colonyCropMenu?.addEventListener('click', (event) => {
    if (event.target?.closest?.('.colony-crop-menu-option')) {
      closeColonyCropMenu();
    }
  });

  document.addEventListener('click', (event) => {
    if (colonyCropMenu?.hidden) {
      return;
    }
    if (colonyCropMenu.contains?.(event.target) || colonyCropMenuBtn?.contains?.(event.target)) {
      return;
    }
    closeColonyCropMenu();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeColonyCropMenu();
      if (!colonyCounterForm.getClientRects().length) return;
      if (colonyState.isDrawingMask) {
        startMaskDrawing();
      } else if (isCropModeActive()) {
        destroyCropper();
        setColonyStatus(toolUi('colony.cropCancelled'));
      }
    }
  });

  // Enter crop mode.
  colonyStartCropBtn?.addEventListener('click', async () => {
    try {
      await startCropMode();
    } catch (error) {
      setColonyStatus(toolFailure(error, 'colony.startCropFailed'), true);
      destroyCropper();
    }
  });

  // Apply the current crop selection.
  colonyApplyCropBtn?.addEventListener('click', () => {
    applyCrop();
  });

  // Exit crop mode without changing the current source image.
  colonyCancelCropBtn?.addEventListener('click', () => {
    destroyCropper();
    setColonyStatus(toolUi('colony.cropCancelled'));
  });

  // Restore the original uncropped image.
  colonyResetCropBtn?.addEventListener('click', () => {
    resetToOriginalImage();
  });

  colonyAutoCountBtn?.addEventListener('click', async () => {
    await runModelCount();
  });

  colonyStartMaskBtn?.addEventListener('click', () => {
    startMaskDrawing();
  });

  colonyMaskShapeButtons.forEach((button) => {
    button.addEventListener('click', () => {
      startMaskDrawing({ shape: button.dataset.colonyMaskShape });
    });
  });

  colonyClearMaskBtn?.addEventListener('click', () => {
    clearMask();
  });

  // Count colonies with left-click on the preview.
  colonyPreviewCanvas?.addEventListener('click', (event) => {
    handlePreviewClick(event);
  });

  // Begin panning on mouse down when zoomed in.
  colonyPreviewCanvas?.addEventListener('mousedown', (event) => {
    handlePreviewMouseDown(event);
  });

  // Track active gestures outside the canvas until the mouse is released.
  window.addEventListener('mousemove', (event) => {
    handlePreviewMouseMove(event);
  });

  // Zoom with the mouse wheel.
  colonyPreviewCanvas?.addEventListener('wheel', (event) => {
    handlePreviewWheel(event);
  }, { passive: false });

  // Remove markers with right-click.
  colonyPreviewCanvas?.addEventListener('contextmenu', (event) => {
    handlePreviewContextMenu(event);
  });

  // Ensure pan state is cleared even if the mouse is released outside the canvas.
  window.addEventListener('mouseup', (event) => {
    if (event.button !== 0) return;
    if (colonyState.isDrawingMask && colonyState.maskStartPoint) {
      const point = getCanvasPointerPosition(colonyPreviewCanvas, event, { clampToImage: true });
      finishMaskDrawingFromCanvasPoint(point);
      return;
    }
    finishPanning();
  });

  window.addEventListener('blur', () => {
    finishPanning();
    if (colonyState.isDrawingMask) startMaskDrawing();
  });

  // Treat form submission as confirmation of the current count.
  colonyCounterForm.addEventListener('submit', (event) => {
    event.preventDefault();
    renderManualCountResult();
  });

  // Clear all current markers.
  colonyClearMarkersBtn?.addEventListener('click', () => {
    clearMarkers();
  });

  // Fully reset the tool.
  colonyResetBtn?.addEventListener('click', () => {
    resetColonyCounter();
  });

  resetColonySummary();
  setColonyStatus(toolUi('colony.initial'));
  updateControlState();
}
