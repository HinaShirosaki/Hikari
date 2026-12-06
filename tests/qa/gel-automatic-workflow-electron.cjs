'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');

async function main() {
  if (!process.versions.electron) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-gel-auto-'));
    try {
      const result = require('node:child_process').spawnSync(require('electron'), [__filename, temp], { encoding: 'utf8', timeout: 90000, killSignal: 'SIGKILL' });
      process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
      assert.equal(result.status, 0, String(result.error || result.signal || result.stderr));
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
    return;
  }
  const { app, BrowserWindow } = require('electron');
  const temp = process.argv[2]; app.setPath('userData', path.join(temp, 'profile')); await app.whenReady();
  const plugin = path.join(root, 'src/plugins/gel'), url = file => pathToFileURL(path.join(plugin, file)).href;
  const styles = ['vendor/cropperjs/cropper.min.css', 'vendor/tabulator/tabulator.min.css', 'vendor/css/base/palette.css', 'vendor/css/base/core.css',
    'vendor/css/themes/modes.css', 'vendor/css/views/gel-palette.css', 'vendor/css/views/gel-view.css', 'vendor/css/overrides/cross-view-fixes.css',
    'vendor/css/overrides/left-rail-template.css', 'vendor/css/overrides/folder-tree-template.css', 'vendor/css/overrides/universal-left-rail-lists.css',
    'vendor/css/overrides/universal-dialogs.css', 'style.css', 'floating-workspace.css'];
  const markup = fs.readFileSync(path.join(plugin, 'vendor/gel-view.html'), 'utf8').replace('class="view"', 'class="view is-active"');
  const fixture = path.join(temp, 'index.html');
  fs.writeFileSync(fixture, `<!doctype html><html><head><meta charset="utf-8">${styles.map(file => `<link rel="stylesheet" href="${url(file)}">`).join('\n')}
    <script src="${url('vendor/cropperjs/cropper.min.js')}"></script><script src="${url('vendor/tabulator/tabulator.min.js')}"></script></head>
    <body class="plugin-gel"><div>${markup}</div><script type="module">
    import {initGelAnalysis} from '${url('workspace/index.js')}';
    import {automaticGelFixture} from '${pathToFileURL(path.join(root, 'tests/helpers/gel-automatic-fixture.mjs')).href}';
    import {rotateGelImage} from '${url('workspace/analysis/auto-geometry.js')}';
    window.qaErrors=[];window.addEventListener('error',e=>{if(!/^ResizeObserver loop/.test(e.message))qaErrors.push(e.error?.stack||e.message)});
    window.addEventListener('unhandledrejection',e=>qaErrors.push(e.reason?.stack||String(e.reason)));
    window.files=new Map(JSON.parse(localStorage.getItem('qa-files')||'[]'));window.hikariApi={storeImportedFile:async data=>{const filePath=data.targetFolder+'/'+data.fileName;files.set(filePath,data.dataBase64);return {ok:true,filePath}},
      writeJsonFile:async data=>({ok:true,filePath:data.targetFolder+'/'+data.fileName}),readFileBase64:async filePath=>({ok:true,dataBase64:files.get(filePath)||''})};
    window.gelState=JSON.parse(localStorage.getItem('qa-state')||'{"gelAnalyses":[],"settings":{"storagePath":"."}}');
    window.controller=initGelAnalysis({state:gelState,persist:async()=>{},createId:()=>crypto.randomUUID(),safeText:v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),document});controller.render();
    window.el=id=>document.getElementById(id);window.click=id=>el(id).click();
    window.loadGel=async(rotate=8)=>{const image=rotateGelImage(automaticGelFixture({absentTarget:true}),rotate),c=document.createElement('canvas');c.width=image.width;c.height=image.height;
      c.getContext('2d').putImageData(new ImageData(image.imageData.data,image.width,image.height),0,0);const blob=await new Promise(r=>c.toBlob(r));const transfer=new DataTransfer();
      transfer.items.add(new File([blob],'automatic-gel.png',{type:'image/png'}));el('gel-image-file').files=transfer.files;el('gel-image-file').dispatchEvent(new Event('change'));};
    window.save=async()=>{el('gel-form').requestSubmit();while(el('gel-form').getAttribute('aria-busy')==='true')await new Promise(r=>setTimeout(r,20));return gelState.gelAnalyses.at(-1)};
    window.runAuto=async()=>{click('gel-auto-run');while(el('gel-auto-panel').getAttribute('aria-busy')==='true')await new Promise(r=>setTimeout(r,20));await controller.waitForProcessing();return el('gel-auto-status').textContent};
    window.ready=true;</script></body></html>`);
  const win = new BrowserWindow({ width: 1400, height: 1000, show: true, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  const exec = async code => {
    const result = await win.webContents.executeJavaScript(`(async()=>{try{return {value:await eval(${JSON.stringify(code)})}}catch(error){return {error:error.stack}}})()`, true);
    if (result.error) throw new Error(result.error + '\nDuring: ' + code);
    return result.value;
  };
  async function waitFor(code) { for (let i = 0; i < 200; i++) { if (await exec(code)) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error('Timed out: ' + code); }
  const output = path.join(root, 'artifacts/gel-automatic-workflow'); fs.mkdirSync(output, { recursive: true });
  try {
    await win.loadFile(fixture); await waitFor('Boolean(window.ready)');
    assert.ok(await exec("el('gel-auto-preset').options.length>15"));
    await exec('loadGel()'); await waitFor("!el('gel-crop-mode-btn').disabled");
    const original = await exec("[el('gel-canvas').width,el('gel-canvas').height]");
    await exec("el('gel-type').value='western';el('gel-auto-mw').value='50'");
    const status = await exec('runAuto()'); assert.match(status, /5 lanes; ladder 1; 10 MW markers; 3 target windows/); assert.match(status, /lane\(s\): 4/);
    const record = await exec('save()');
    assert.equal(record.report.lanes.length, 5); assert.equal(record.manualOverrides.ladderLane, 1); assert.equal(record.report.calibration.ok, true);
    assert.equal(record.parameters.automaticTarget.mw, 50); assert.equal(record.parameters.ladderPreset, 'biorad-precision-plus');
    assert.deepEqual(record.manualOverrides.laneSegmentation.laneBandWindows.map(row => row.laneIndex), [2, 3, 5]);
    assert.ok(record.report.lanes.filter(row => row.targetBand).length === 3);
    assert.ok(await exec("el('gel-auto-undo').disabled===false"));
    await exec("el('gel-auto-status').scrollIntoView({block:'end'})");
    fs.writeFileSync(path.join(output, 'automatic-setup.png'), (await win.webContents.capturePage()).toPNG());
    const geometry = [];
    for (const width of [1400, 1100]) {
      win.setSize(width, 1000); await exec('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      const bounds = await exec("(()=>{const panel=el('gel-auto-panel'),r=panel.getBoundingClientRect();return {viewport:innerWidth,width:r.width,overflow:panel.scrollWidth>panel.clientWidth+1,fields:[...panel.querySelectorAll('input,select,button')].filter(n=>n.checkVisibility()).map(n=>({id:n.id,x:n.getBoundingClientRect().left,right:n.getBoundingClientRect().right}))}})()");
      assert.equal(bounds.overflow, false); assert.ok(bounds.fields.every(field => field.x >= 0 && field.right <= width)); geometry.push(bounds);
    }
    await exec("click('gel-auto-undo')"); assert.deepEqual(await exec("[el('gel-canvas').width,el('gel-canvas').height]"), original, 'Undo restores the original pixels and dimensions');
    await exec('runAuto()');
    await exec("localStorage.setItem('qa-state',JSON.stringify(gelState));localStorage.setItem('qa-files',JSON.stringify([...files]));controller.destroy()");
    await new Promise(resolve => { win.webContents.once('did-finish-load', resolve); win.webContents.reload(); });
    await waitFor('Boolean(window.ready)');
    await exec("document.querySelector('[data-figure-row]').click()");
    await waitFor("!el('gel-save-btn').disabled && !el('gel-crop-mode-btn').disabled");
    assert.equal(await exec("el('gel-auto-mw').value"), '50', 'Reopening restores the expected target');
    assert.match(await exec("el('gel-override-status').textContent"), /ladderMW/);
    // Real DOM interaction with an injected provider exercises ambiguity and
    // lookup failure without relying on an external service during UI QA.
    await exec("window.fetch=async()=>({ok:true,json:async()=>({results:[{primaryAccession:'P04637',sequence:{molWeight:50000},proteinDescription:{recommendedName:{fullName:{value:'p53'}}},organism:{scientificName:'Homo sapiens'}}]})});el('gel-auto-mw').value='';el('gel-auto-target').value='TP53';el('gel-auto-species').value='9606'");
    assert.match(await exec('runAuto()'), /UniProt P04637/);
    assert.equal(await exec("el('gel-auto-protein').value"), 'P04637');
    // An in-flight lookup must never apply to a replacement image.
    await exec("window.fetch=()=>new Promise(resolve=>window.finishLookup=()=>resolve({ok:true,json:async()=>({results:[]})}));el('gel-auto-target').value='ACTB';click('gel-auto-run')");
    await waitFor('Boolean(window.finishLookup)'); await exec('loadGel(0)'); await waitFor("el('gel-canvas').width===620");
    await exec('finishLookup()'); await waitFor("el('gel-auto-panel').getAttribute('aria-busy')==='false'");
    assert.equal(await exec("el('gel-canvas').width"), 620, 'Stale automatic setup does not crop a new image');
    assert.match(await exec("el('gel-auto-status').textContent"), /settings changed/);
    assert.deepEqual(await exec('qaErrors'), []);
    fs.writeFileSync(path.join(output, 'verification.json'), JSON.stringify({ original, status, record, geometry }, null, 2));
    console.log('gel-automatic-workflow-electron: passed (real upload, automatic crop/rotation, calibrated ladder, target boundaries, missing target, save/reopen, full undo, protein lookup, stale-run protection, and two desktop widths)');
    await exec('controller.destroy()');
  } finally { win.destroy(); app.quit(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; if (process.versions.electron) require('electron').app.exit(1); });
