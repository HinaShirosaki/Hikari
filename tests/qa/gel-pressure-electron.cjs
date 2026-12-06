'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');
const outputIndex = process.argv.indexOf('--output');
const output = path.resolve(outputIndex >= 0 ? process.argv[outputIndex + 1] : path.join(root, 'artifacts/gel-pressure-test'));

async function main() {
  if (!process.versions.electron) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-gel-pressure-'));
    try {
      const child = require('node:child_process').spawn(require('electron'), [__filename, '--profile', temp, '--output', output,
        ...(process.argv.includes('--preview-only') ? ['--preview-only'] : [])], { stdio: 'inherit' });
      process.exitCode = await new Promise(resolve => child.once('exit', (code, signal) => { if (signal) console.error(signal); resolve(code ?? 1); }));
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
    return;
  }
  const { app, BrowserWindow } = require('electron');
  const profile = process.argv[process.argv.indexOf('--profile') + 1]; app.setPath('userData', path.join(profile, 'profile'));
  await app.whenReady();
  const plugin = path.join(root, 'src/plugins/gel'), url = file => pathToFileURL(path.join(plugin, file)).href;
  const styles = ['vendor/cropperjs/cropper.min.css', 'vendor/tabulator/tabulator.min.css', 'vendor/css/base/palette.css', 'vendor/css/base/core.css',
    'vendor/css/themes/modes.css', 'vendor/css/views/gel-palette.css', 'vendor/css/views/gel-view.css', 'vendor/css/overrides/cross-view-fixes.css',
    'vendor/css/overrides/left-rail-template.css', 'vendor/css/overrides/folder-tree-template.css', 'vendor/css/overrides/universal-left-rail-lists.css',
    'vendor/css/overrides/universal-dialogs.css', 'style.css', 'floating-workspace.css'];
  const markup = fs.readFileSync(path.join(plugin, 'vendor/gel-view.html'), 'utf8').replace('class="view"', 'class="view is-active"');
  const fixture = path.join(profile, 'fixture.html');
  fs.writeFileSync(fixture, `<!doctype html><html><head><meta charset="utf-8">${styles.map(file => `<link rel="stylesheet" href="${url(file)}">`).join('\n')}
    <script src="${url('vendor/cropperjs/cropper.min.js')}"></script><script src="${url('vendor/tabulator/tabulator.min.js')}"></script></head><body class="plugin-gel"><div id="gel-host"></div>
    <script type="module">import{initGelAnalysis}from '${url('workspace/index.js')}';
    window.qaErrors=[];addEventListener('error',e=>{if(!/^ResizeObserver loop/.test(e.message))qaErrors.push(e.error?.stack||e.message)});addEventListener('unhandledrejection',e=>qaErrors.push(e.reason?.stack||String(e.reason)));
    window.el=id=>document.getElementById(id);window.delay=ms=>new Promise(r=>setTimeout(r,ms));
    window.wait=async test=>{for(let i=0;i<600;i++){if(test())return;await delay(20)}throw Error('Renderer wait timed out')};
    window.mount=async()=>{window.controller?.destroy();el('gel-host').innerHTML=${JSON.stringify(markup)};window.gelState={gelAnalyses:[],settings:{storagePath:'.'}};window.notifications=[];
      window.hikariApi={storeImportedFile:async data=>({ok:true,filePath:data.targetFolder+'/'+data.fileName}),writeJsonFile:async data=>({ok:true,filePath:data.targetFolder+'/'+data.fileName})};
      window.controller=initGelAnalysis({state:gelState,persist:async()=>{},createId:()=>crypto.randomUUID(),safeText:v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),onNotify:text=>notifications.push(text),document});controller.render();await controller.ready;};
    window.runCase=async payload=>{await mount();const bytes=Uint8Array.from(atob(payload.png),c=>c.charCodeAt(0)),transfer=new DataTransfer();transfer.items.add(new File([bytes],payload.id+'.png',{type:'image/png'}));
      el('gel-image-file').files=transfer.files;el('gel-image-file').dispatchEvent(new Event('change'));await wait(()=>!el('gel-crop-mode-btn').disabled&&el('gel-canvas').width>1);await delay(40);
      el('gel-type').value='western';el('gel-auto-preset').value=payload.preset;el('gel-auto-mw').value=String(payload.mw);el('gel-auto-ladder').value=payload.ladder||'';
      const original=[el('gel-canvas').width,el('gel-canvas').height],started=performance.now();el('gel-auto-run').click();await wait(()=>el('gel-auto-panel').getAttribute('aria-busy')==='false');await controller.waitForProcessing();
      const status=el('gel-auto-status').textContent,dimensions=[el('gel-canvas').width,el('gel-canvas').height],declined=el('gel-auto-undo').disabled;
      let saved=null;if(!declined){el('gel-form').requestSubmit();await wait(()=>el('gel-form').getAttribute('aria-busy')!=='true');saved=gelState.gelAnalyses.find(row=>row.id===el('gel-id').value);}
      const elapsedMs=performance.now()-started;el('gel-auto-status').scrollIntoView({block:'end'});
      return{status,declined,dimensions,original,elapsedMs,notifications,saved:saved?{manualOverrides:saved.manualOverrides,parameters:saved.parameters,report:saved.report}:null};};
    window.undoCase=()=>{el('gel-auto-undo').click();return[el('gel-canvas').width,el('gel-canvas').height]};window.ready=true;</script></body></html>`);
  const win = new BrowserWindow({ width: 1400, height: 1000, show: false, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  const exec = async code => {
    const result = await win.webContents.executeJavaScript(`(async()=>{try{return{value:await eval(${JSON.stringify(code)})}}catch(error){return{error:error.stack}}})()`, true);
    if (result.error) throw new Error(result.error); return result.value;
  };
  if (process.argv.includes('--preview-only')) {
    try {
      await win.loadFile(path.join(output, 'report.html')); await new Promise(resolve => setTimeout(resolve, 400));
      assert.equal(await exec("document.querySelectorAll('.case').length"), 100);
      const expectedFailures = JSON.parse(fs.readFileSync(path.join(output, 'results.json'), 'utf8')).summary.fail;
      assert.equal(await exec("(()=>{document.getElementById('status').value='fail';filter();return [...document.querySelectorAll('.case')].filter(n=>!n.hidden).length})()"), expectedFailures);
      await exec("document.getElementById('status').value='all';filter()");
      fs.writeFileSync(path.join(output, 'report-preview.png'), (await win.webContents.capturePage()).toPNG());
      console.log('Report rendering checked: 100 cases, failure filter, and preview.');
    } finally { win.destroy(); app.quit(); }
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
  const core = JSON.parse(fs.readFileSync(path.join(output, 'results.json'), 'utf8'));
  const rows = [], uiOutput = path.join(output, 'electron'); fs.mkdirSync(uiOutput, { recursive: true });
  try {
    await win.loadFile(fixture);
    for (let i = 0; i < 200 && !await exec('Boolean(window.ready)'); i++) await new Promise(resolve => setTimeout(resolve, 25));
    for (const truth of manifest.cases) {
      const expected = core.results.find(row => row.id === truth.id), differences = [];
      let actual = null;
      try {
        const payload = { id: truth.id, png: fs.readFileSync(path.join(output, 'cases', truth.id, 'input.png')).toString('base64'),
          preset: truth.inputPreset, mw: truth.targetMw, ladder: truth.explicitLadderLane };
        actual = await exec(`runCase(${JSON.stringify(payload)})`);
        if (Boolean(expected.error) !== actual.declined) differences.push('Core/UI disagree on declining setup');
        if (!expected.error && actual.saved && expected.automatic) {
          const before = expected.automatic.overrides, after = actual.saved.manualOverrides;
          const compare = (label, first, second) => { if (JSON.stringify(first) !== JSON.stringify(second)) differences.push(label); };
          compare('Lane count differs', expected.report.lanes.length, actual.saved.report?.lanes.length);
          compare('Ladder lane differs', before.ladderLane, after.ladderLane);
          compare('Assigned MW identities differ', before.ladderBands.map(row => row.mw), after.ladderBands.map(row => row.mw));
          compare('Target lane selections differ', before.laneSegmentation.laneBandWindows.map(row => row.laneIndex), after.laneSegmentation.laneBandWindows.map(row => row.laneIndex));
          if (Math.abs(actual.dimensions[0] - expected.automatic.width) > 2 || Math.abs(actual.dimensions[1] - expected.automatic.height) > 2) differences.push('Crop dimensions differ by more than 2 px');
          for (const row of before.laneSegmentation.laneBandWindows) {
            const other = after.laneSegmentation.laneBandWindows.find(item => item.laneIndex === row.laneIndex);
            if (other && (Math.abs(other.bandTop - row.bandTop) > 2 || Math.abs(other.bandBottom - row.bandBottom) > 2)) differences.push(`Target boundaries differ by more than 2 px in lane ${row.laneIndex}`);
          }
          if (actual.saved.parameters.automaticTarget?.mw !== truth.targetMw) differences.push('Saved target MW differs');
        } else if (!expected.error) differences.push('No saved analysis from completed setup');
        if (truth.variant === 5 || differences.length) fs.writeFileSync(path.join(uiOutput, `${truth.id}.png`), (await win.webContents.capturePage()).toPNG());
        if (!actual.declined) assert.deepEqual(await exec('undoCase()'), actual.original, 'Undo restores uploaded dimensions');
      } catch (error) { differences.push(error.stack || error.message); }
      rows.push({ id: truth.id, pass: !differences.length, differences, actual });
      fs.writeFileSync(path.join(uiOutput, `${truth.id}.json`), JSON.stringify(rows.at(-1), null, 2));
      if (rows.length % 10 === 0) console.log(`Electron ${rows.length}/100; ${rows.filter(row => !row.pass).length} UI/core parity failures so far`);
    }
    const errors = await exec('qaErrors');
    const report = { cases: rows.length, pass: rows.filter(row => row.pass).length, fail: rows.filter(row => !row.pass).length,
      rendererErrors: errors, storage: 'Temporary profile; file/storage bridge writes stubbed; actual UI upload, processing, save serialization, and undo exercised', results: rows };
    fs.writeFileSync(path.join(output, 'electron-results.json'), JSON.stringify(report, null, 2));
    await exec('controller.destroy()');
    await win.loadFile(path.join(output, 'report.html')); await new Promise(resolve => setTimeout(resolve, 400));
    fs.writeFileSync(path.join(output, 'report-preview.png'), (await win.webContents.capturePage()).toPNG());
    console.log(JSON.stringify({ cases: report.cases, pass: report.pass, fail: report.fail, rendererErrors: errors }, null, 2));
    if (report.fail || errors.length) process.exitCode = 1;
  } finally { win.destroy(); app.quit(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; if (process.versions.electron) require('electron').app.exit(1); });
