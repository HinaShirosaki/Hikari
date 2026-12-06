import assert from 'node:assert/strict';
import { createColonyImageCropping } from '../../src/renderer/modules/tool-box/colony-counter/image-cropping.js';
import { createMaskAndModelCount } from '../../src/renderer/modules/tool-box/colony-counter/mask-and-model.js';
import { createColonyPointerInteractions } from '../../src/renderer/modules/tool-box/colony-counter/pointer-interactions.js';
import { createColonyViewport } from '../../src/renderer/modules/tool-box/colony-counter/viewport.js';
import { createColonyControlState } from '../../src/renderer/modules/tool-box/colony-counter/control-state.js';
import { EMPTY_MASK, getCanvasPointerPosition, setCanvasFromSource } from '../../src/renderer/modules/tool-box/colony-counter/canvas-utils.js';
import { toolDisplayText } from '../../src/renderer/modules/tool-box/localization.js';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const noop = () => {};
function canvas() {
  const ctx = { clearRect: noop, drawImage: noop };
  return { width: 1000, height: 1000, style: {}, getContext: () => ctx, toDataURL: () => 'data:image/png;base64,fixture',
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: 500 }) };
}
globalThis.window = { getComputedStyle: () => ({}) };

function fixture() {
  const state = { hasImage: true, imageName: 'original', sourceWidth: 1000, sourceHeight: 1000, markers: [],
    mask: { ...EMPTY_MASK }, zoom: 1, viewX: 0, viewY: 0, imageRevision: 0, isModelRunning: false, isDrawingMask: false };
  const source = canvas(), original = canvas(), preview = canvas();
  const canvases = { colonySourceCanvas: source, colonySourceCtx: source.getContext(),
    colonyOriginalCanvas: original, colonyOriginalCtx: original.getContext() };
  const elements = { colonyPreviewCanvas: preview, colonyImageInput: { value: '' },
    colonyCropperImage: { removeAttribute: noop }, colonyCropperShell: { hidden: true } };
  const viewport = createColonyViewport({ state, getPreviewCanvas: () => preview });
  let status = '', summaryCalls = 0, modelCalls = 0;
  const work = { state, ...viewport, canvases, elements, colonySourceCanvas: source,
    isCropModeActive: () => Boolean(state.cropper || state.isCropLoading),
    renderPreviewCanvas: noop, renderColonySummary: () => { summaryCalls++; }, resetColonySummary: noop,
    setColonyStatus: message => { status = toolDisplayText(message); }, updateControlState: noop };
  const loads = [], crops = [], runs = [];
  const cropping = createColonyImageCropping({ ...work,
    loadImageFile: () => { const task = deferred(); loads.push(task); return task.promise; },
    loadCropImage: () => { const task = deferred(); crops.push(task); return task.promise; } });
  const pointer = createColonyPointerInteractions({ ...work, viewport, destroyCropper: cropping.destroyCropper,
    getCountedMarkers: () => state.markers.filter(marker => viewport.isSourcePointInsideMask(marker)) });
  const model = createMaskAndModelCount({ ...work, getModelSettings: () => ({ threshold: 0.5, minDistance: 3 }),
    countWithModel: () => { modelCalls++; const task = deferred(); runs.push(task); return task.promise; } });
  return { state, source, preview, elements, viewport, cropping, pointer, model, loads, crops, runs,
    get status() { return status; }, get summaryCalls() { return summaryCalls; }, get modelCalls() { return modelCalls; } };
}
const result = { colonies: [{ x: 40, y: 40, score: 0.9 }], maskSource: 'plate-model',
  detectedPlateMask: { kind: 'circle', x: 10, y: 10, width: 800, height: 800 } };
const event = (clientX, clientY, extra = {}) => ({ clientX, clientY, button: 0, preventDefault: noop, ...extra });

// Pending work cannot overwrite a newer image, revive a reset, or run twice.
{
  const f = fixture();
  const running = f.model.runModelCount();
  await f.model.runModelCount();
  f.pointer.handlePreviewClick(event(100, 100));
  f.model.startMaskDrawing();
  f.pointer.renderManualCountResult();
  assert.equal(f.modelCalls, 1);
  assert.equal(f.state.markers.length, 0);
  assert.ok(!f.state.isDrawingMask);
  assert.match(f.status, /Loading colony model/);
  const loading = f.cropping.handleColonyImageFile({ name: 'new.png' });
  f.loads[0].resolve({ width: 400, height: 300 });
  await loading;
  f.runs[0].resolve(result);
  await running;
  assert.equal(f.state.imageName, 'new.png');
  assert.equal(f.state.markers.length, 0);
  assert.equal(f.state.mask.kind, 'none');
  assert.equal(f.state.isModelRunning, false);
  assert.equal(f.status, '');

  const staleError = f.model.runModelCount();
  f.pointer.resetColonyCounter();
  const resetStatus = f.status;
  assert.equal(f.state.isModelRunning, true, 'Reset invalidates results but does not run the same model concurrently');
  f.runs[1].reject(new Error('Old image error'));
  await staleError;
  assert.equal(f.status, resetStatus);
  assert.equal(f.state.hasImage, false);
  assert.equal(f.state.isModelRunning, false);
  assert.equal(f.source.width, 0);
}
{
  const f = fixture();
  const first = f.cropping.handleColonyImageFile({ name: 'slow.png' });
  const second = f.cropping.handleColonyImageFile({ name: 'latest.png' });
  f.loads[1].resolve({ width: 700, height: 600 }); await second;
  f.loads[0].resolve({ width: 100, height: 100 }); await first;
  assert.equal(f.state.imageName, 'latest.png'); assert.equal(f.source.width, 700);
  const resetLoad = f.cropping.handleColonyImageFile({ name: 'cancelled.png' });
  f.pointer.resetColonyCounter(); f.loads[2].resolve({ width: 200, height: 200 }); await resetLoad;
  assert.equal(f.source.width, 0); assert.equal(f.state.hasImage, false);
  assert.equal(f.state.isImageLoading, false);
}
{
  const f = fixture();
  f.state.markers = [{ x: 25, y: 25 }];
  const failed = f.cropping.handleColonyImageFile({ name: 'broken.png' });
  f.loads[0].reject(new Error('Bad image')); await failed;
  assert.equal(f.state.imageName, 'original'); assert.equal(f.state.markers.length, 1);
  assert.equal(f.summaryCalls, 0, 'A failed replacement preserves the current count summary');
  assert.equal(f.state.isImageLoading, false);
}

// Cancelling a pending crop cannot resurrect CropperJS on the next image.
{
  const f = fixture(); let created = 0;
  window.Cropper = class { constructor() { created++; } destroy() {} };
  const crop = f.cropping.startCropMode();
  assert.equal(f.state.isCropLoading, true);
  await f.model.runModelCount(); assert.equal(f.modelCalls, 0);
  await f.cropping.startCropMode(); assert.equal(f.crops.length, 1);
  f.cropping.destroyCropper(); f.crops[0].resolve(); await crop;
  assert.equal(created, 0); assert.equal(f.elements.colonyCropperShell.hidden, true);
  const retry = f.cropping.startCropMode(); f.crops[1].resolve(); await retry;
  assert.equal(created, 1); assert.equal(f.state.isCropLoading, false);
}

// The bitmap can be letterboxed; clicks outside it must not create edge markers.
{
  const f = fixture(); f.preview.height = 500;
  assert.equal(getCanvasPointerPosition(f.preview, event(250, 50)), null);
  assert.equal(getCanvasPointerPosition(f.preview, event(250, 50), { clampToImage: true }).y, 0);
  assert.equal(getCanvasPointerPosition(f.preview, event(250, 250)).y, 250);
  let sizes = 0, width = 1000, height = 1000;
  const target = { get width() { return width; }, set width(value) { sizes++; width = value; },
    get height() { return height; }, set height(value) { sizes++; height = value; } };
  setCanvasFromSource(target, f.source);
  assert.equal(sizes, 0, 'Unchanged previews do not reallocate their backing store');
  setCanvasFromSource(target, f.source, 500); assert.equal(sizes, 2);
  setCanvasFromSource(target, f.source, 500); assert.equal(sizes, 2);
}
{
  const f = fixture(); f.viewport.setViewport({ zoom: 2, x: 200, y: 200 });
  f.pointer.handlePreviewMouseDown(event(100, 100));
  f.pointer.handlePreviewMouseMove(event(101, 101));
  f.pointer.finishPanning(); f.pointer.handlePreviewClick(event(101, 101));
  assert.equal(f.state.markers.length, 1, 'Hand jitter still counts as a click');
  assert.equal(f.state.viewX, 200);
  f.pointer.handlePreviewMouseDown(event(200, 200));
  f.pointer.handlePreviewMouseMove(event(220, 200));
  f.pointer.finishPanning(); f.pointer.handlePreviewClick(event(220, 200));
  assert.equal(f.state.markers.length, 1, 'Panning never adds a marker');
  assert.equal(f.state.viewX, 180);
  f.pointer.handlePreviewMouseDown(event(220, 200));
  f.pointer.handlePreviewMouseMove(event(600, 200)); f.pointer.finishPanning();
  // Releasing outside the preview generates no canvas click. The next press is fresh.
  f.pointer.handlePreviewMouseDown(event(350, 350)); f.pointer.finishPanning();
  f.pointer.handlePreviewClick(event(350, 350)); assert.equal(f.state.markers.length, 2);
}
{
  const f = fixture();
  f.pointer.handlePreviewClick(event(100, 100));
  f.pointer.handlePreviewClick(event(109, 100));
  assert.equal(f.state.markers.length, 1, 'Duplicate tolerance is measured in CSS pixels');
  f.pointer.handlePreviewContextMenu(event(115, 100, { button: 2 }));
  assert.equal(f.state.markers.length, 0, 'Removal uses CSS pixels at the same preview scale');
  f.model.startMaskDrawing();
  f.pointer.finishMaskDrawingFromCanvasPoint({ x: 20, y: 20 });
  assert.equal(f.state.isDrawingMask, true, 'A mouseup without a mask press keeps the tool armed');
  f.pointer.handlePreviewMouseDown(event(20, 20));
  f.pointer.handlePreviewMouseMove(event(150, 150));
  f.pointer.finishMaskDrawingFromCanvasPoint({ x: 300, y: 300 });
  assert.equal(f.state.mask.kind, 'rectangle');
  assert.equal(f.state.isDrawingMask, false);
}
{
  const f = fixture(); const button = { disabled: false };
  const controls = createColonyControlState({ state: f.state, elements: { colonyRunBtn: button, colonyPreviewCanvas: f.preview },
    isCropModeActive: () => false, hasActiveMask: () => false, closeColonyCropMenu: noop });
  for (const flag of ['isImageLoading', 'isCropLoading', 'isModelRunning']) {
    f.state[flag] = true; controls.updateControlState();
    assert.equal(button.disabled, true); assert.equal(f.preview.style.cursor, 'wait');
    f.state[flag] = false;
  }
  controls.updateControlState(); assert.equal(button.disabled, false);
}
console.log('colony counter operations: passed (async races, guards, cropping, gestures, scaled hit targets, canvas reuse)');
