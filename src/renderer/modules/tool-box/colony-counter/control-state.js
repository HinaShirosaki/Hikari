import { setToolText } from '../localization.js';
import { isColonyBusy } from './operation-state.js';
// Enables/disables the toolbar buttons and switches the preview cursor based on
// whether an image is loaded, a crop or mask is in progress, and markers exist.
function createColonyControlState({
  state,
  elements = {},
  isCropModeActive,
  hasActiveMask,
  closeColonyCropMenu
} = {}) {
  const colonyState = state;
  const {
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
    colonyMaskShapeButtons = []
  } = elements;

  // Enable or disable buttons and cursors based on image availability, crop mode, and marker state.
  function updateControlState() {
    const hasImage = colonyState.hasImage;
    const cropActive = isCropModeActive();
    const busy = isColonyBusy(colonyState);
    const drawingMask = colonyState.isDrawingMask;

    colonyMaskShapeButtons.forEach((button) => {
      button.disabled = !hasImage || busy || cropActive;
      button.setAttribute('aria-pressed', String(Boolean(drawingMask && button.dataset.colonyMaskShape === colonyState.maskShape)));
    });

    if (colonyCropMenuBtn) {
      colonyCropMenuBtn.disabled = !hasImage || busy || drawingMask;
      if (colonyCropMenuBtn.disabled) {
        closeColonyCropMenu();
      }
    }

    if (colonyStartCropBtn) {
      colonyStartCropBtn.disabled = !hasImage || cropActive || busy || drawingMask;
    }
    if (colonyApplyCropBtn) {
      colonyApplyCropBtn.disabled = !cropActive || busy || drawingMask;
    }
    if (colonyCancelCropBtn) {
      colonyCancelCropBtn.disabled = !cropActive || busy || drawingMask;
    }
    if (colonyResetCropBtn) {
      colonyResetCropBtn.disabled = !hasImage || cropActive || busy || drawingMask;
    }
    if (colonyAutoCountBtn) {
      colonyAutoCountBtn.disabled = !hasImage || cropActive || busy || drawingMask;
      const label = colonyState.isImageLoading ? 'colony.imageLoading'
        : hasImage && colonyState.isModelRunning ? 'colony.modelLoading' : 'colony.autoCount';
      setToolText(colonyAutoCountBtn, label);
    }
    if (colonyStartMaskBtn) {
      colonyStartMaskBtn.disabled = !hasImage || cropActive || busy;
      colonyStartMaskBtn.hidden = !drawingMask;
      setToolText(colonyStartMaskBtn, drawingMask ? 'colony.cancelMask' : 'colony.drawMask');
    }
    if (colonyClearMaskBtn) {
      colonyClearMaskBtn.disabled = !hasImage || cropActive || busy || drawingMask || !hasActiveMask();
    }
    if (colonyClearMarkersBtn) {
      colonyClearMarkersBtn.disabled = !hasImage || cropActive || busy || drawingMask || colonyState.markers.length === 0;
    }
    if (colonyRunBtn) {
      colonyRunBtn.disabled = !hasImage || cropActive || busy || drawingMask;
    }
    if (colonyPreviewCanvas) {
      colonyPreviewCanvas.ariaBusy = String(busy);
      if (!hasImage || cropActive) {
        colonyPreviewCanvas.style.cursor = 'default';
      } else if (busy) {
        colonyPreviewCanvas.style.cursor = 'wait';
      } else if (drawingMask) {
        colonyPreviewCanvas.style.cursor = 'crosshair';
      } else if (colonyState.isPanning) {
        colonyPreviewCanvas.style.cursor = 'grabbing';
      } else if (colonyState.zoom > 1.001) {
        colonyPreviewCanvas.style.cursor = 'grab';
      } else {
        colonyPreviewCanvas.style.cursor = 'crosshair';
      }
    }
  }

  return { updateControlState };
}

export { createColonyControlState };
