import { toolFailure, toolUi } from '../localization.js';
import { mergeFilesIntoInput } from '../../../lib/file-drop.js';
import { EMPTY_MASK, loadImageElementFromFile, loadImageElementFromSrc } from './canvas-utils.js';
import { invalidateColonyImage, isColonyBusy } from './operation-state.js';

// Image intake and the CropperJS session: load a plate photo, crop it, and
// restore the original. Owns the offscreen canvases holding source pixels.
function createColonyImageCropping({
  state,
  elements = {},
  canvases = {},
  resetViewport,
  renderPreviewCanvas,
  renderColonySummary,
  setColonyStatus,
  updateControlState,
  loadImageFile = loadImageElementFromFile,
  loadCropImage = loadImageElementFromSrc
} = {}) {
  const colonyState = state;
  const {
    colonyImageInput,
    colonyCropMenu,
    colonyCropMenuBtn,
    colonyCropperImage,
    colonyCropperShell
  } = elements;
  const {
    colonySourceCanvas,
    colonySourceCtx,
    colonyOriginalCanvas,
    colonyOriginalCtx
  } = canvases;

  function closeColonyCropMenu() {
    if (colonyCropMenu) {
      colonyCropMenu.hidden = true;
    }
    colonyCropMenuBtn?.setAttribute('aria-expanded', 'false');
  }

  // Remove the cropper image source so the host element is fully reset.
  function clearCropperImage() {
    if (!colonyCropperImage) {
      return;
    }
    colonyCropperImage.removeAttribute('src');
  }

  // Tear down any active CropperJS instance and hide the crop UI.
  function destroyCropper() {
    colonyState.cropRequest?.abort();
    colonyState.cropRequest = null;
    colonyState.isCropLoading = false;
    if (colonyState.cropper) {
      colonyState.cropper.destroy();
      colonyState.cropper = null;
    }
    if (colonyCropperShell) {
      colonyCropperShell.hidden = true;
    }
    clearCropperImage();
    updateControlState();
  }

  // Remove all colony markers from the current image.
  function clearMarkers() {
    if (isColonyBusy(colonyState) || colonyState.cropper || colonyState.isDrawingMask) return;
    if (!colonyState.markers.length) {
      return;
    }
    colonyState.markers = [];
    colonyState.lastCountSource = 'manual';
    colonyState.lastModelStats = null;
    renderPreviewCanvas();
    renderColonySummary();
    setColonyStatus(toolUi('colony.markersCleared'));
    updateControlState();
  }

  // Clear markers, masks, and model run metadata when the loaded image or crop region changes.
  function clearMarkersForImageChange() {
    colonyState.markers = [];
    colonyState.mask = { ...EMPTY_MASK };
    colonyState.maskDraft = null;
    colonyState.isDrawingMask = false;
    colonyState.maskStartPoint = null;
    colonyState.lastCountSource = 'manual';
    colonyState.lastModelStats = null;
    renderColonySummary();
  }

  // Load a selected image file into both the original backing canvas and the editable source canvas.
  async function loadColonyImage(file, revision) {
    if (!colonySourceCanvas || !colonySourceCtx || !colonyOriginalCtx) {
      return;
    }

    const image = await loadImageFile(file);
    if (revision !== colonyState.imageRevision) return false;
    const width = Math.max(1, image.naturalWidth || image.width || 1);
    const height = Math.max(1, image.naturalHeight || image.height || 1);

    colonyOriginalCanvas.width = width;
    colonyOriginalCanvas.height = height;
    colonyOriginalCtx.clearRect(0, 0, width, height);
    colonyOriginalCtx.drawImage(image, 0, 0, width, height);

    colonySourceCanvas.width = width;
    colonySourceCanvas.height = height;
    colonySourceCtx.clearRect(0, 0, width, height);
    colonySourceCtx.drawImage(colonyOriginalCanvas, 0, 0, width, height);

    colonyState.imageName = file?.name || 'uploaded-image';
    colonyState.sourceWidth = width;
    colonyState.sourceHeight = height;
    colonyState.hasImage = true;
    colonyState.isImageLoading = false;

    clearMarkersForImageChange();
    resetViewport();
    setColonyStatus('');
    return true;
  }

  // Load an image from either the picker or a drop gesture through the same pipeline.
  async function handleColonyImageFile(file, { syncFileInput = false } = {}) {
    if (!file) {
      return;
    }

    const revision = invalidateColonyImage(colonyState);
    destroyCropper();
    resetViewport();
    colonyState.isDrawingMask = false;
    colonyState.maskDraft = null;
    colonyState.maskStartPoint = null;
    colonyState.isImageLoading = true;
    updateControlState();
    setColonyStatus(toolUi('colony.imageLoading'));
    try {
      const loaded = await loadColonyImage(file, revision);
      if (loaded && syncFileInput) {
        mergeFilesIntoInput(colonyImageInput, [file], { append: false });
      }
    } catch (error) {
      if (revision !== colonyState.imageRevision) return;
      const message = toolFailure(error, 'colony.imageFailed');
      setColonyStatus(message, true);
    } finally {
      if (revision === colonyState.imageRevision) {
        colonyState.isImageLoading = false;
        renderPreviewCanvas();
        updateControlState();
      }
    }
  }

  // Enter crop mode by copying the current source canvas into the CropperJS host image.
  async function startCropMode() {
    if (isColonyBusy(colonyState) || colonyState.cropper || colonyState.isDrawingMask) return;
    if (!colonyState.hasImage || !colonySourceCanvas) {
      setColonyStatus(toolUi('colony.loadBeforeCrop'), true);
      return;
    }

    if (typeof window.Cropper !== 'function') {
      setColonyStatus(toolUi('colony.cropperUnavailable'), true);
      return;
    }

    if (!colonyCropperImage || !colonyCropperShell) {
      setColonyStatus(toolUi('colony.cropHostUnavailable'), true);
      return;
    }

    destroyCropper();
    const request = new AbortController();
    colonyState.cropRequest = request;
    colonyState.isCropLoading = true;
    updateControlState();
    colonyCropperShell.hidden = false;
    try {
      await loadCropImage(colonyCropperImage, colonySourceCanvas.toDataURL('image/png'), { signal: request.signal });
    } catch (error) {
      if (colonyState.cropRequest !== request) return;
      destroyCropper();
      throw error;
    }
    if (colonyState.cropRequest !== request) return;
    colonyState.cropRequest = null;
    colonyState.isCropLoading = false;
    colonyState.cropper = new window.Cropper(colonyCropperImage, {
      viewMode: 1,
      dragMode: 'move',
      autoCropArea: 1,
      responsive: true,
      background: false,
      checkCrossOrigin: false
    });
    setColonyStatus(toolUi('colony.cropActive'));
    updateControlState();
  }

  // Replace the current source image with the cropper's selected region.
  function applyCrop() {
    if (isColonyBusy(colonyState)) return;
    if (!colonyState.cropper || !colonySourceCanvas || !colonySourceCtx) {
      return;
    }

    const croppedCanvas = colonyState.cropper.getCroppedCanvas({
      fillColor: '#ffffff',
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high'
    });
    if (!croppedCanvas || !croppedCanvas.width || !croppedCanvas.height) {
      setColonyStatus(toolUi('colony.cropFailed'), true);
      return;
    }

    invalidateColonyImage(colonyState);
    colonySourceCanvas.width = croppedCanvas.width;
    colonySourceCanvas.height = croppedCanvas.height;
    colonySourceCtx.clearRect(0, 0, croppedCanvas.width, croppedCanvas.height);
    colonySourceCtx.drawImage(croppedCanvas, 0, 0);

    colonyState.sourceWidth = croppedCanvas.width;
    colonyState.sourceHeight = croppedCanvas.height;

    clearMarkersForImageChange();
    resetViewport();
    destroyCropper();
    renderPreviewCanvas();
    setColonyStatus('');
    updateControlState();
  }

  // Restore the uncropped original image back into the active source canvas.
  function resetToOriginalImage() {
    if (isColonyBusy(colonyState) || colonyState.isDrawingMask) return;
    if (!colonyState.hasImage || !colonyOriginalCanvas || !colonySourceCanvas || !colonySourceCtx) {
      return;
    }

    const width = colonyOriginalCanvas.width || 0;
    const height = colonyOriginalCanvas.height || 0;
    if (!width || !height) {
      return;
    }

    invalidateColonyImage(colonyState);
    destroyCropper();
    colonySourceCanvas.width = width;
    colonySourceCanvas.height = height;
    colonySourceCtx.clearRect(0, 0, width, height);
    colonySourceCtx.drawImage(colonyOriginalCanvas, 0, 0);

    colonyState.sourceWidth = width;
    colonyState.sourceHeight = height;

    clearMarkersForImageChange();
    resetViewport();
    renderPreviewCanvas();
    setColonyStatus('');
    updateControlState();
  }

  return {
    closeColonyCropMenu,
    clearCropperImage,
    destroyCropper,
    clearMarkers,
    clearMarkersForImageChange,
    handleColonyImageFile,
    startCropMode,
    applyCrop,
    resetToOriginalImage
  };
}

export { createColonyImageCropping };
