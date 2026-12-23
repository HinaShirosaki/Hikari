'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');

async function main() {
  if (!process.versions.electron) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-well-hover-'));
    try {
      const result = require('node:child_process').spawnSync(require('electron'), [__filename, temp], {
        encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL'
      });
      process.stdout.write(result.stdout || '');
      process.stderr.write(result.stderr || '');
      assert.equal(result.status, 0, String(result.error || result.signal || result.status));
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
    return;
  }
  const { app, BrowserWindow } = require('electron');
  const temp = process.argv[2];
  app.disableHardwareAcceleration();
  app.setPath('userData', path.join(temp, 'profile'));
  await app.whenReady();
  const url = file => pathToFileURL(path.join(root, file)).href;
  const fixture = path.join(temp, 'index.html');
  fs.writeFileSync(fixture, `<!doctype html><html><head><meta charset="utf-8">
    <link rel="stylesheet" href="${url('styles.css')}">
    <style>body{display:block;padding:24px}#host{max-width:1000px}</style>
    </head><body><main id="host"></main><script type="module">
    import {createContainerDetailRenderer} from '${url('src/renderer/modules/personal-inventory/detail-container-rendering.js')}';
    import {bindWellHoverPreview} from '${url('src/renderer/modules/personal-inventory/well-hover-preview.js')}';
    import {createDefaultWells} from '${url('src/renderer/lib/inventory-containers.js')}';
    import {i18n} from '${url('src/renderer/lib/i18n/index.js')}';
    const host = document.getElementById('host');
    const container = {id:'box',name:'Protein stocks',type:'box81'};
    container.wells = createDefaultWells(container);
    const sample = {id:'protein',code:'PRO-001',name:'GFP <control>',type:'protein',lot:'Batch 7',concentration:'2 mg/mL',
      notes:'Keep frozen.\\nAvoid repeated freeze–thaw cycles.',details:{tag:'His6',buffer:'20 mM Tris, 150 mM NaCl',molecular_weight:'27'}};
    const helpers = {
      getContainer: () => container,
      getLinkedSamples: (_section,_id,index) => index === 0 ? [sample,{id:'primer',code:'P-002',name:'GFP forward',type:'primer',details:{sequence:'ATGGTGAGCAAG'}}] : [],
      getSampleTypeColor: () => 'var(--theme-accent)',getSampleTypeLabel: type => type,
      renderSampleLegendForContainer: () => '',getWellDataForType: (_container,well) => well,
      buildSampleDotFill: types => types.length ? 'var(--theme-accent)' : ''
    };
    window.ctx = {elements:{inventorySections:host},helpers,uiState:{editingWellIndex:8}};
    const renderer = createContainerDetailRenderer({safeText:value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
      uiState:ctx.uiState,helpers,renderWellEditor:() => '<div class="well-side-editor"><input id="draft" value="Unsaved draft"></div>',renderSingleContainerEditor:() => ''});
    window.render = () => {ctx.hideWellHoverPreview?.();host.innerHTML = renderer.renderContainerDetail('-20 °C',container);bindWellHoverPreview(ctx);};
    window.hover = index => host.querySelector('[data-well-index="'+index+'"]').dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
    window.preview = () => {const el=document.querySelector('[role="tooltip"]:not([hidden])');return el ? {text:el.textContent,html:el.innerHTML,rect:el.getBoundingClientRect().toJSON()} : null;};
    window.setLanguage = language => i18n.setLocale(language);
    render();window.qaReady=true;
    </script></body></html>`);
  const win = new BrowserWindow({width:1280,height:900,show:false,webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}});
  const exec = code => win.webContents.executeJavaScript(code, true);
  const errors = [];
  win.webContents.on('console-message', event => {if(event.level >= 3) errors.push(event.message);});
  try {
    console.log('Loading hover fixture');
    await win.loadFile(fixture);
    console.log('Loaded hover fixture');
    for(let i=0;i<100 && !await exec('Boolean(window.qaReady)');i++) await new Promise(resolve=>setTimeout(resolve,30));
    assert.equal(await exec('Boolean(window.qaReady)'),true,errors.join('\n'));
    for (const width of [900,1280]) {
      console.log('Checking width',width);
      win.setSize(width,900);
      for (const night of [false,true]) {
        await exec(`document.body.classList.toggle('theme-night',${night});new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        await exec('hover(1);hover(0)');
        const card = await exec('preview()');
        for(const value of ['PRO-001','GFP <control>','Batch 7','2 mg/mL','His6','20 mM Tris','27','Keep frozen.','P-002','ATGGTGAGCAAG','Protein stocks']) assert.ok(card.text.includes(value),value);
        assert.ok(!card.html.includes('<control>'),'sample content stays plain text');
        assert.ok(card.rect.left>=0 && card.rect.right<=width && card.rect.bottom<=900,'preview stays within viewport');
        assert.deepEqual(await exec('[ctx.uiState.editingWellIndex,document.getElementById("draft").value]'),[8,'Unsaved draft']);
        assert.ok(await exec('Boolean(document.querySelector("[data-well-index=\\"0\\"]").getAttribute("aria-describedby"))'));
        if(!night) {
          const output=path.join(root,'artifacts/sample-well-hover');fs.mkdirSync(output,{recursive:true});
          fs.writeFileSync(path.join(output,'preview.png'),(await win.webContents.capturePage()).toPNG());
        }
        await exec('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))');
        assert.equal(await exec('preview()'),null);
        await exec('hover(1);hover(0);hover(1)');
        assert.equal(await exec('preview()'),null,'empty wells dismiss stale previews');
        await exec('document.getElementById("draft").focus({preventScroll:true});document.querySelector("[data-well-index=\\"0\\"]").focus({preventScroll:true});document.querySelector("[data-well-index=\\"0\\"]").dispatchEvent(new FocusEvent("focusin",{bubbles:true}))');
        assert.ok(await exec('preview()'),'keyboard focus shows preview');
        await exec('render()');
        assert.equal(await exec('preview()'),null,'rerender dismisses preview');
        await exec('ctx.uiState.cloningSampleId="protein";hover(0)');
        assert.equal(await exec('preview()'),null,'fill mode suppresses preview');
        await exec('ctx.uiState.cloningSampleId=null;hover(1);hover(0);document.dispatchEvent(new Event("scroll"))');
        assert.equal(await exec('preview()'),null,'scroll dismisses preview');
      }
    }
    assert.deepEqual(errors,[]);
    console.log('Sample well hover Electron QA passed: details, multiple samples, escaping, focus, Escape, empty wells, draft preservation, rerender, fill mode, scrolling; 2 desktop widths and 2 themes.');
  } finally { win.destroy(); }
  app.quit();
}
main().catch(error=>{console.error(error);if(process.versions.electron)require('electron').app.exit(1);else process.exitCode=1;});
