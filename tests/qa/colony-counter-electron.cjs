// Real Colony Counter DOM, Canvas, CropperJS, and bundled ONNX models.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-colony-'));
const output = path.join(root, 'artifacts/colony-counter-operations');
app.setPath('userData', path.join(scratch, 'profile'));
app.disableHardwareAcceleration();
const timeout = setTimeout(() => { console.error('Colony UI check timed out'); app.exit(1); }, 120000);

async function main() {
  await app.whenReady();
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
    .replace('<head>', `<head><base href="${pathToFileURL(root + path.sep).href}">`)
    .replace(/<script type="module" src="src\/renderer\/renderer.js"><\/script>/, '');
  fs.writeFileSync(path.join(scratch, 'index.html'), html);
  const win = new BrowserWindow({ show: false, width: 1500, height: 1000,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  const run = code => win.webContents.executeJavaScript(`(async () => { ${code} })()`);
  await win.loadFile(path.join(scratch, 'index.html'));
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await run(`await (async () => {
    const { initColonyCounterTool } = await import(${JSON.stringify(pathToFileURL(path.join(root, 'src/renderer/modules/tool-box/colony-counter.js')).href)});
    document.getElementById('app-loading-cover')?.remove();
    document.body.className = 'ui-neutral-compact theme-day';
    document.body.dataset.activeView = 'tool-box-view';
    document.querySelectorAll('.view').forEach(node => node.classList.toggle('is-active', node.id === 'tool-box-view'));
    document.querySelectorAll('.tool-subview').forEach(node => { node.hidden = node.id !== 'tool-colony-counter-view'; });
    initColonyCounterTool();
    window.byId = id => document.getElementById(id);
    window.waitFor = async test => {
      for (let i = 0; i < 400; i++) { if (test()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
      throw Error('Colony did not settle: ' + byId('colony-status').textContent);
    };
    window.loadPlate = async (width = 1000, height = 800) => {
      const plate = document.createElement('canvas'); plate.width = width; plate.height = height;
      const ctx = plate.getContext('2d'); ctx.fillStyle = '#333333'; ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#e8d6b2'; ctx.beginPath(); ctx.ellipse(width / 2, height / 2, width * .46, height * .46, 0, 0, Math.PI * 2); ctx.fill();
      for (const [x, y] of [[.3, .3], [.5, .5], [.7, .6]]) { ctx.fillStyle = '#faf5dc'; ctx.beginPath(); ctx.arc(width * x, height * y, 9, 0, Math.PI * 2); ctx.fill(); }
      const blob = await new Promise(resolve => plate.toBlob(resolve));
      const transfer = new DataTransfer(); transfer.items.add(new File([blob], 'QA-plate.png', { type: 'image/png' }));
      byId('colony-image-file').files = transfer.files;
      byId('colony-image-file').dispatchEvent(new Event('change', { bubbles: true }));
      await waitFor(() => byId('colony-source-canvas').width === width && !byId('colony-auto-count-btn').disabled);
    };
    window.point = (x, y) => {
      const canvas = byId('colony-preview-canvas'), box = canvas.getBoundingClientRect();
      const scale = Math.min((box.width - 2) / canvas.width, (box.height - 2) / canvas.height);
      return { clientX: box.left + box.width / 2 + (x - canvas.width / 2) * scale,
        clientY: box.top + box.height / 2 + (y - canvas.height / 2) * scale };
    };
    window.pointer = (type, x, y, extra = {}) => byId('colony-preview-canvas').dispatchEvent(new MouseEvent(type,
      { bubbles: true, cancelable: true, button: 0, ...point(x, y), ...extra }));
    window.notice = () => document.querySelector('[data-hikari-transient-toast]:not([hidden])');
    window.previewTop = () => byId('colony-preview-canvas').getBoundingClientRect().top;
  })()`);
  const checks = [];
  const check = async (code, message) => { assert.ok(await run(`return (${code});`), message); checks.push(message); console.log(message); };
  await check(`!document.querySelector('#tool-colony-counter-view .tool-head-note') &&
    byId('colony-status').getAttribute('role') === 'status' && getComputedStyle(byId('colony-status')).position === 'absolute' &&
    byId('colony-status').getBoundingClientRect().width <= 1`, 'Instructions remain available to screen readers without an inline row');
  await run(`byId('colony-preview-canvas').click();`);
  await check(`notice()?.dataset.noticeType === 'error' && notice().textContent === 'Load an image before counting.' && !byId('colony-status').textContent`, 'Errors appear once in the app notice');
  await run(`notice().hidden = true; await loadPlate(); window.plateTop = previewTop();`);
  await check(`byId('colony-counter-form').checkValidity()`, 'Default form values satisfy native validation');
  await run(`pointer('click', 300, 240); pointer('click', 700, 480); byId('colony-run-btn').click();`);
  await check(`notice()?.textContent === 'Colony count saved: 2' && previewTop() === plateTop`, 'Save Count confirms through a transient notice without moving the plate');
  await run(`notice().hidden = true; byId('colony-mask-rectangle-btn').click();`);
  await check(`previewTop() === plateTop && !notice()`, 'Drawing a mask keeps the plate still without a notification');
  await check(`byId('colony-mask-rectangle-btn').getAttribute('aria-pressed') === 'true' && !byId('colony-start-mask-btn').hidden && byId('colony-preview-canvas').style.cursor === 'crosshair'`, 'Rectangle toolbar action immediately arms drawing');
  await run(`pointer('mousedown', 200, 160); pointer('mousemove', 400, 320); pointer('mouseup', 400, 320); pointer('click', 400, 320);`);
  await check(`byId('colony-summary').textContent.includes('1 of 2 markers')`, 'Window-level mask gestures apply and suppress their trailing click');
  await check(`previewTop() === plateTop && !notice()`, 'Applying a mask keeps the plate still without a notification');
  await run(`byId('colony-mask-circle-btn').click(); byId('colony-mask-circle-btn').click();`);
  await check(`byId('colony-mask-circle-btn').getAttribute('aria-pressed') === 'true' && byId('colony-mask-rectangle-btn').getAttribute('aria-pressed') === 'false'`, 'Repeated shape clicks keep drawing armed');
  await run(`byId('colony-mask-rectangle-btn').click();`);
  await check(`byId('colony-mask-rectangle-btn').getAttribute('aria-pressed') === 'true' && byId('colony-mask-circle-btn').getAttribute('aria-pressed') === 'false'`, 'Switching shape changes the active drawing tool directly');
  await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);
  await check(`byId('colony-start-mask-btn').hidden && byId('colony-mask-rectangle-btn').getAttribute('aria-pressed') === 'false' && byId('colony-summary').textContent.includes('1 of 2 markers')`, 'Escape cancels drawing while preserving the existing mask and count');
  await run(`byId('colony-clear-mask-btn').click(); byId('colony-preview-canvas').dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -500, ...point(500, 400) }));
    pointer('mousedown', 500, 400); const start = point(500, 400);
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: start.clientX + 1, clientY: start.clientY + 1 }));
    pointer('mouseup', 500, 400); pointer('click', 500, 400);`);
  await check(`byId('colony-summary').textContent.trim() === 'Colonies counted: 3'`, 'Small hand movement on the zoomed preview adds a marker');
  await run(`pointer('mousedown', 500, 400); window.dispatchEvent(new MouseEvent('mousemove', { clientX: innerWidth - 1, clientY: 200 }));
    window.dispatchEvent(new MouseEvent('mouseup', { button: 0, clientX: innerWidth - 1, clientY: 200 }));
    pointer('mousedown', 200, 600); pointer('mouseup', 200, 600); pointer('click', 200, 600);`);
  await check(`byId('colony-summary').textContent.trim() === 'Colonies counted: 4'`, 'A drag released outside does not swallow the next counting click');
  await run(`byId('colony-start-crop-btn').click(); await waitFor(() => byId('colony-cropper-image').cropper);`);
  await check(`byId('colony-auto-count-btn').disabled && byId('colony-run-btn').disabled`, 'Crop mode locks counting actions');
  await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`);
  await check(`byId('colony-cropper-shell').hidden && !byId('colony-auto-count-btn').disabled`, 'Escape tears down the real CropperJS session');
  await run(`byId('colony-start-crop-btn').click(); await waitFor(() => byId('colony-cropper-image').cropper?.getCroppedCanvas());
    byId('colony-cropper-image').cropper.setData({ x: 100, y: 100, width: 600, height: 500 }); byId('colony-apply-crop-btn').click();`);
  await check(`byId('colony-source-canvas').width === 600 && byId('colony-source-canvas').height === 500 && byId('colony-summary').textContent.trim() === 'Colonies counted: 0'`, 'Applying a real crop updates dimensions and clears old marker coordinates');
  await run(`byId('colony-reset-crop-btn').click();`);
  await check(`byId('colony-source-canvas').width === 1000 && byId('colony-source-canvas').height === 800`, 'Reset to Full Image restores the original pixels and dimensions');
  await run(`pointer('click', 300, 240); pointer('click', 210, 170); byId('colony-mask-circle-btn').click();
    pointer('mousedown', 200, 160); pointer('mousemove', 400, 320); pointer('mouseup', 400, 320); pointer('click', 400, 320);`);
  await check(`byId('colony-summary').textContent.includes('1 of 2 markers') && byId('colony-mask-circle-btn').getAttribute('aria-pressed') === 'false'`, 'Circle toolbar action draws a circular mask that excludes corner markers');
  await run(`byId('colony-mask-circle-btn').click(); byId('colony-start-mask-btn').click();`);
  await check(`byId('colony-start-mask-btn').hidden && byId('colony-mask-circle-btn').getAttribute('aria-pressed') === 'false'`, 'Visible Cancel Mask control exits drawing mode');
  await run(`byId('colony-clear-mask-btn').click();`);

  // Exercise the unchanged bundled inference path, then reset while a run is pending.
  await run(`byId('colony-auto-count-btn').click();`);
  await check(`byId('colony-preview-canvas').getAttribute('aria-busy') === 'true' && byId('colony-auto-count-btn').disabled &&
    byId('colony-auto-count-btn').textContent === 'Loading colony model and counting...'`, 'Inference shows progress on the disabled Auto Count button');
  await check(`byId('colony-mask-rectangle-btn').disabled && byId('colony-mask-circle-btn').disabled`, 'Mask toolbar locks during inference');
  await run(`await waitFor(() => !byId('colony-auto-count-btn').disabled);`);
  await check(`byId('colony-summary').textContent.includes('Model colonies counted:') && byId('colony-auto-count-btn').textContent === 'Auto Count' && !notice()`, 'Bundled ONNX inference completes and restores the button');
  await run(`byId('colony-auto-count-btn').click(); byId('colony-reset-btn').click();
    await waitFor(() => byId('colony-preview-canvas').getAttribute('aria-busy') === 'false');`);
  await check(`byId('colony-source-canvas').width === 0 && byId('colony-summary').textContent === '' && byId('colony-status').textContent.startsWith('Choose or drop')`, 'A pending real inference cannot repopulate a reset counter');
  await check(`byId('colony-mask-rectangle-btn').disabled && byId('colony-mask-circle-btn').disabled && byId('colony-start-mask-btn').hidden`, 'Empty counter disables drawing actions and hides cancellation');

  await run(`await loadPlate(); pointer('click', 300, 240); pointer('click', 500, 400); pointer('click', 700, 480);`);
  fs.mkdirSync(output, { recursive: true });
  const layouts = [];
  for (const theme of ['day', 'night']) {
  await run(`document.body.classList.toggle('theme-day', ${theme === 'day'}); document.body.classList.toggle('theme-night', ${theme === 'night'});`);
  for (const width of [1280, 1500]) {
    win.setContentSize(width, 1000);
    await run(`return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    const layout = await run(`return (() => { const box = byId('colony-preview-canvas').getBoundingClientRect();
      return { width: innerWidth, canvasWidth: box.width, canvasHeight: box.height,
        overflow: document.documentElement.scrollWidth > innerWidth }; })()`);
    assert.ok(layout.canvasWidth > 300 && !layout.overflow, JSON.stringify(layout));
    layouts.push(layout);
    fs.writeFileSync(path.join(output, `desktop-${width}${theme === 'day' ? '' : '-night'}.png`), (await win.webContents.capturePage()).toPNG());
    await run(`byId('colony-mask-circle-btn').click(); byId('colony-mask-rectangle-btn').focus();`);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
    await run(`return new Promise(resolve => requestAnimationFrame(resolve));`);
    const toolbar = await run(`return (() => {
      const bar = document.querySelector('.colony-image-toolbar').getBoundingClientRect();
      const buttons = [...document.querySelectorAll('.colony-image-toolbar > button, .colony-mask-tools button, #colony-crop-menu-btn')].filter(button => !button.hidden);
      return { height: bar.height, contained: buttons.every(button => { const box = button.getBoundingClientRect(); return box.left >= bar.left && box.right <= bar.right && box.bottom <= bar.bottom; }),
        labelled: buttons.every(button => button.getAttribute('aria-label') || button.textContent.trim()),
        focus: getComputedStyle(byId('colony-mask-circle-btn')).outlineStyle,
        active: document.activeElement.id, focusVisible: byId('colony-mask-circle-btn').matches(':focus-visible') };
    })()`);
    assert.ok(toolbar.contained && toolbar.labelled && toolbar.focus !== 'none', JSON.stringify(toolbar));
    layouts.push({ width, theme, drawing: true, ...toolbar });
    fs.writeFileSync(path.join(output, `mask-toolbar-${width}-${theme}.png`), (await win.webContents.capturePage()).toPNG());
    await run(`byId('colony-start-mask-btn').click();`);
  }
  }
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ checks, layouts }, null, 2));
  console.log(JSON.stringify({ passed: checks.length, layouts, output }));
  win.destroy(); clearTimeout(timeout); app.quit();
}
main().catch(error => { console.error(error); clearTimeout(timeout); app.exit(1); });
