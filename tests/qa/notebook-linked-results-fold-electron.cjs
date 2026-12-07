// Exercise real notebook disclosures without opening or writing a user workspace.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');

async function main() {
  if (!process.versions.electron) {
    const result = require('node:child_process').spawnSync(require('electron'), [__filename], {
      encoding: 'utf8', timeout: 90000
    });
    process.stdout.write(result.stdout || '');
    process.stderr.write(result.stderr || '');
    assert.equal(result.status, 0, String(result.error || result.signal));
    return;
  }
  const { app, BrowserWindow } = require('electron');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-notebook-result-fold-'));
  const output = path.join(root, 'artifacts/notebook-linked-results-fold');
  fs.mkdirSync(output, { recursive: true });
  app.setPath('userData', path.join(scratch, 'profile'));
  app.disableHardwareAcceleration();
  await app.whenReady();
  const url = file => pathToFileURL(path.join(root, file)).href;
  const markup = fs.readFileSync(path.join(root, 'ui/html/views/biology-notebook-view.html'), 'utf8')
    .replace('class="view"', 'class="view is-active"');
  const fixture = path.join(scratch, 'index.html');
  fs.writeFileSync(fixture, `<!doctype html><html><head><meta charset="utf-8">
    <link rel="stylesheet" href="${url('styles.css')}">
    <link rel="stylesheet" href="${url('vendor/tabulator/tabulator.min.css')}">
    <script src="${url('vendor/tabulator/tabulator.min.js')}"></script>
    <style>html,body{height:100%;margin:0}body{display:block}#biology-notebook-view{height:100vh;padding:16px;box-sizing:border-box}.view{display:block}</style>
    </head><body>${markup}<script type="module">
    import {initLabNotebook} from '${url('src/renderer/modules/biology-notebook/index.js')}';
    import {defaultState} from '${url('src/renderer/modules/app-state/index.js')}';
    const state=structuredClone(defaultState);
    const protocol={id:'protocol',name:'Result fold check',steps:[{text:'Review linked results.',placeholders:[]}]};
    const page=id=>({id,projectId:'project',projectName:'Notebook result check',notebookType:'biology',notebookState:'recorded',protocolId:protocol.id,protocolName:protocol.name,protocolSnapshot:protocol,experimentName:'Page '+id,values:{},result:'Recorded observations.',resultFiles:[],resultFileRecords:[]});
    const canvas=document.createElement('canvas');canvas.width=800;canvas.height=300;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#182128';ctx.fillRect(0,0,800,300);ctx.fillStyle='white';for(let i=0;i<8;i++)ctx.fillRect(50+i*95,100+i%3*40,45,8);
    const image=canvas.toDataURL('image/png');
    Object.assign(state,{projects:[{id:'project',name:'Notebook result check'}],protocols:[protocol],notebookEntries:[page('one'),page('two')],assays:[{id:'plate',notebookEntryId:'one',name:'Plate result with a long readable sample name and condition panel',assayNumber:'CHECK-001',plateType:'96',plateLabel:'96 well',sampleAxis:'row',wellLayout:[{well:'A1',sampleId:'Demo A',concentration:'10 uM'}],latestAnalysis:{chartDataUrl:image,method:'summary',summary:'Saved module result.'}}],gelAnalyses:[{id:'gel',notebookEntryId:'one',name:'Gel result with eight sample lanes',analysisType:'sds-page',projectName:'Notebook result check',previewImageDataUrl:image}]});
    state.settings.storagePath='';state.settings.plugins=[];
    window.hikariApi={listPaperFindingTasks:async()=>({ok:true,tasks:[]})};
    const safeText=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
    const notebook=initLabNotebook({state,persist(){},createId:()=>crypto.randomUUID(),safeText,onNotebookEntriesChanged(){}});
    notebook.renderProjectOptions();notebook.renderProtocolOptions();notebook.renderEntries();
    const pause=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    window.qa={state,notebook,pause,gel:()=>document.querySelector('[data-notebook-linked-result="gel:gel"]'),plate:()=>document.querySelector('[data-notebook-linked-result="assay:plate"]')};
    notebook.openEntry('one');await notebook.renderLinkedPreviews();await pause();window.qaReady=true;
    </script></body></html>`);
  const win = new BrowserWindow({ width: 1440, height: 1000, show: false,
    webPreferences: { contextIsolation: true, sandbox: true } });
  const errors = [];
  win.webContents.on('console-message', event => { if (event.level === 3) errors.push(event.message); });
  const run = code => win.webContents.executeJavaScript(`(async()=>{${code}})()`);
  try {
    await win.loadFile(fixture);
    win.webContents.debugger.attach('1.3');
    for (let i = 0; i < 100 && !await run('return Boolean(window.qaReady)'); i++) {
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.equal(await run('return Boolean(window.qaReady)'), true, errors.join('\n'));
    assert.equal(await run('return qa.gel().open && qa.plate().open'), true, 'Results start expanded');
    await run('qa.gel().querySelector("summary").click();await qa.pause();');
    assert.equal(await run('return !qa.gel().open && qa.plate().open && !qa.gel().querySelector(".biology-notebook-linked-preview-media").checkVisibility()'), true, 'Gel folds independently and hides its image');
    await run('qa.plate().querySelector("summary").click();await qa.pause();await qa.notebook.renderLinkedPreviews();await qa.pause();');
    assert.equal(await run('return !qa.gel().open && !qa.plate().open'), true, 'Rendering preserves each fold choice');
    await run('qa.notebook.openEntry("two");await qa.pause();qa.notebook.openEntry("one");await qa.notebook.renderLinkedPreviews();await qa.pause();');
    assert.equal(await run('return !qa.gel().open && !qa.plate().open'), true, 'Page navigation preserves fold choices');
    await run('qa.gel().querySelector("summary").focus();');
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await run('await qa.pause();');
    assert.equal(await run('return qa.gel().open && !qa.plate().open'), true, 'Enter expands the focused gel');
    await run('qa.plate().querySelector("summary").focus();');
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await run('await qa.pause();');
    assert.equal(await run('return qa.plate().open && qa.gel().querySelector("img").naturalWidth===800'), true, 'Space expands the plate and preserved images load');
    const geometry = [];
    for (const width of [1280, 1600]) {
      win.setContentSize(width, 950);
      for (const theme of ['white', 'night']) {
        await run(`document.body.className='ui-neutral-compact theme-${theme}';qa.gel().open=false;qa.plate().open=false;await qa.pause();`);
        const layout = await run(`return {width:innerWidth,body:document.body.scrollWidth,headers:[qa.gel(),qa.plate()].map(node=>({text:node.querySelector('summary').textContent.trim(),height:node.getBoundingClientRect().height,chevron:node.querySelector('.biology-notebook-viewer-section-chevron').getBoundingClientRect().toJSON()}))};`);
        assert.ok(layout.body <= width + 1, 'Disclosures do not overflow the desktop');
        assert.ok(layout.headers.every(header => header.height < 150 && header.chevron.width > 0), 'Folded headers remain compact with visible shared chevrons');
        geometry.push({ theme, ...layout });
        fs.writeFileSync(path.join(output, `folded-${theme}-${width}.png`), (await win.webContents.capturePage()).toPNG());
      }
    }
    await run('qa.gel().open=true;qa.plate().open=true;await qa.pause();');
    fs.writeFileSync(path.join(output, 'expanded.png'), (await win.webContents.capturePage()).toPNG());
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output, 'verification.json'), JSON.stringify({ geometry, rendererErrors: errors,
      checks: ['Independent gel and plate folds', 'Rerender and page-navigation retention', 'Enter and Space activation', 'Original result content retained'] }, null, 2));
    console.log('Notebook linked-result fold check passed: independent folds, keyboard, rerender/navigation retention, White/Night at 1280/1600px.');
  } catch (error) {
    console.error(await run('return {gelOpen:qa.gel()?.open,plateOpen:qa.plate()?.open,gelMediaVisible:qa.gel()?.querySelector(".biology-notebook-linked-preview-media")?.checkVisibility()};').catch(() => null));
    fs.writeFileSync(path.join(output, 'failure.png'), (await win.webContents.capturePage()).toPNG());
    console.error(error.stack); process.exitCode = 1;
  } finally {
    win.destroy(); fs.rmSync(scratch, { recursive: true, force: true }); app.exit(process.exitCode || 0);
  }
}
main().catch(error => { console.error(error.stack); if (process.versions.electron) require('electron').app.exit(1); else process.exitCode = 1; });
