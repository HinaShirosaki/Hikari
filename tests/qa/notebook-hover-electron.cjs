// Exercise real notebook renderers and browser pointer/focus events with isolated data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');

if (!process.versions.electron) {
  const result = require('node:child_process').spawnSync(require('electron'), [__filename], {
    encoding: 'utf8', timeout: 60000
  });
  process.stdout.write(result.stdout || '');
  process.stderr.write(result.stderr || '');
  assert.equal(result.status, 0, String(result.error || result.signal));
} else {
  const { app, BrowserWindow } = require('electron');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-notebook-hover-'));
  app.setPath('userData', path.join(scratch, 'profile'));
  app.disableHardwareAcceleration();
  app.whenReady().then(async () => {
    let win;
    const artifacts = path.join(root, 'artifacts/notebook-hover');
    const url = file => pathToFileURL(path.join(root, file)).href;
    try {
      fs.mkdirSync(artifacts, { recursive: true });
      const fixture = path.join(scratch, 'fixture.html');
      const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
        .replace(/<meta http-equiv="Content-Security-Policy"[\s\S]*?\/>/, '')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
        .replace('<head>', `<head><base href="${url('')}/">`);
      fs.writeFileSync(fixture, html);
      win = new BrowserWindow({ width: 1440, height: 960, show: false,
        webPreferences: { contextIsolation: true, sandbox: true } });
      await win.loadFile(fixture);
      win.webContents.debugger.attach('1.3');
      const run = code => win.webContents.executeJavaScript(`(async () => { ${code} })()`)
        .catch(error => { throw new Error(`Browser step failed: ${code.slice(0, 180)}: ${error.message}`); });
      await run(`
        const { initSharedLeftRailResizers } = await import(${JSON.stringify(url('src/renderer/app/shared-left-rail.js'))});
        const { createNavigationShell } = await import(${JSON.stringify(url('src/renderer/app/navigation-shell.js'))});
        const { APP_REGISTRY, APP_DOCK_ORDER } = await import(${JSON.stringify(url('src/renderer/modules/app-registry.generated.js'))});
        const { VIEWS, TITLES } = await import(${JSON.stringify(url('src/renderer/modules/views.js'))});
        const { initLabNotebook } = await import(${JSON.stringify(url('src/renderer/modules/biology-notebook/index.js'))});
        document.getElementById('app-loading-cover').remove();
        document.body.className = 'ui-neutral-compact theme-white';
        localStorage.setItem('hikari_shared_left_rail_width_v2','360');
        window.rails = initSharedLeftRailResizers({ document, windowObject: window });
        window.shell = createNavigationShell({ VIEWS, TITLES, APP_REGISTRY, APP_DOCK_ORDER,
          sharedLeftRailRuntime: rails, moduleRuntime: { renderView() {}, renderAgentChatRail() {} },
          executeTopbarSearch() {}, documentObject: document, windowObject: window });
        shell.initNavigation(); shell.showView('biology-notebook-view');
        const protocol = { id:'prot',name:'CalB thermal shift',steps:[{id:'s',text:'Compare against the control.',placeholders:[]}] };
        const entry = (id,name,status='executed') => ({id,experimentName:name,notebookType:'biology',
          notebookState:status,projectId:'p',projectName:'CalB Lipase Thermostability',protocolId:'prot',
          protocolName:protocol.name,protocolSnapshot:protocol,updatedAt:'2026-11-30T01:00:00Z',
          values:{},result:'',resultFiles:[],resultFileRecords:[]});
        const suggestion = entry('suggested','Confirm CalB thermal-shift reproducibility','suggested');
        suggestion.agentDraftMeta = {rationale:'Compare the next condition against the recorded control.'};
        window.state = {projects:[{id:'p',name:'CalB Lipase Thermostability'}],protocols:[protocol],
          notebookEntries:[suggestion,entry('short','Control'),
            entry('long','A deliberately long notebook experiment name with <user text> that cannot fit inside the sidebar'),
            ...Array.from({length:24},(_,i)=>entry('row-'+i,'CalB comparison '+(i+1)))],
          workflows:[],samples:[],assays:[],settings:{storagePath:''}};
        window.notebook = initLabNotebook({state,persist(){},createId:()=>crypto.randomUUID(),
          safeText:value=>String(value||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
          onNotebookEntriesChanged(){},onProjectsChanged(){} });
        notebook.renderProjectOptions(); notebook.renderEntries();
        window.row = id => document.querySelector('[data-notebook-entry-id="'+id+'"]');
        window.card = () => [...document.querySelectorAll('.folder-tree-template__hover-card')].find(el=>!el.hidden);
        window.scrollRail = document.querySelector('.biology-notebook-project-scroll');
        window.pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
      `);
      const point = async (selector, edge = 'center') => run(`
        const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return {x:${edge === 'left' ? 'box.left+4' : 'box.left+box.width/2'},y:box.top+Math.min(box.height/2,24)};
      `);
      const move = async position => {
        await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type:'mouseMoved',...position });
        await run('await pause(40);');
      };
      const hover = async (id, suffix = '') => move(await point(`[data-notebook-entry-id="${id}"]${suffix ? ' '+suffix : ''}`));
      const check = async (code, message) => assert.equal(await run(`return !!(${code});`), true, message);
      const results = [];
      for (const width of [1024,1440]) {
        win.setSize(width,960);
        for (const theme of ['white','night']) {
          await run(`document.body.classList.remove('theme-white','theme-night');document.body.classList.add('theme-${theme}');scrollRail.scrollTop=0;await pause(180);`);
          await move({x:700,y:50});
          await hover('suggested');
          assert.equal(await run(`return document.querySelectorAll('.folder-tree-template__hover-card:not([hidden])').length;`), 1, 'Local and remote renderers share one preview');
          await check(`card().textContent.includes('recorded control')`, 'Suggested brief includes its rationale');
          await hover('suggested','.biology-notebook-page-badge');
          await check(`!!card()`, 'Moving within a row preserves its brief');
          await hover('short');
          await check(`!card()`, 'A row without preview content clears the previous brief immediately');
          await hover('long');
          await check(`card()?.textContent===row('long').querySelector('.biology-notebook-page-name').textContent && !card().querySelector('user')`, 'Clipped names display their full text without interpreting markup');
          await run(`scrollRail.scrollTop=100;await pause(60);`);
          await check(`!card()`, 'Scrolling the parent rail dismisses the brief');
          await move({x:700,y:50});
          await run(`scrollRail.scrollTop=0;await pause(60);`);
          await hover('suggested');
          const cardPoint = await point('.folder-tree-template__hover-card:not([hidden])','left');
          const rowBox = await run(`const b=row('suggested').getBoundingClientRect();return {right:b.right,top:b.top};`);
          await move({x:rowBox.right+4,y:cardPoint.y});
          await move(cardPoint);
          await run('await pause(220);');
          await check(`!!card()`, 'The pointer can cross the gap and read the brief');
          await move({x:900,y:700});
          await run('await pause(220);');
          await check(`!card()`, 'Leaving the preview dismisses it');
          await hover('suggested');
          await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
          await check(`!card()`, 'Escape dismisses the brief');
          await hover('suggested','.biology-notebook-page-name');
          await check(`!card()`, 'Escape keeps the brief dismissed while moving within the same row');
          await move({x:900,y:700});
          await hover('suggested');
          await check(`!!card()`, 'Re-entering a row reopens its brief');
          await run(`window.previousRow=row('suggested');state.notebookEntries[0].agentDraftMeta.rationale='Fresh brief after the notebook refresh.';notebook.renderEntries();await pause(40);`);
          await check(`!previousRow.isConnected && !previousRow.hasAttribute('aria-describedby') && (!card() || card().textContent.includes('Fresh brief'))`, 'Re-rendering clears old anchors and only displays current notebook content');
          await run(`state.notebookEntries[0].agentDraftMeta.rationale='Compare the next condition against the recorded control.';notebook.renderEntries();`);
          await move({x:900,y:700});
          await run(`row('long').setAttribute('aria-describedby','existing-description');row('long').focus({focusVisible:true});await pause(40);`);
          await check(`!!card() && row('long').getAttribute('aria-describedby').split(' ').includes(card().id)`, 'Focused rows are associated with their brief');
          await run(`document.getElementById('biology-notebook-search').focus();await pause(40);`);
          await check(`!card() && row('long').getAttribute('aria-describedby')==='existing-description'`, 'Focus exit hides the brief and preserves existing accessibility descriptions');
          await hover('suggested');
          await run(`shell.showView('home-view');await pause(40);`);
          await check(`!card()`, 'Navigating away dismisses the brief');
          await run(`shell.showView('biology-notebook-view');await pause(40);`);
          await move({x:900,y:700});
          await hover('long');
          const geometry = await run(`const b=card().getBoundingClientRect();return {left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:innerWidth,height:innerHeight};`);
          assert(geometry.left>=8 && geometry.top>=8 && geometry.right<=geometry.width-8 && geometry.bottom<=geometry.height-8, 'Preview stays inside the viewport');
          if (width===1440 && theme==='white') {
            fs.writeFileSync(path.join(artifacts,'clipped-name.png'),(await win.webContents.capturePage()).toPNG());
            await hover('suggested');
            fs.writeFileSync(path.join(artifacts,'suggested-brief.png'),(await win.webContents.capturePage()).toPNG());
          }
          await move({x:900,y:700});
          await run(`row('suggested').dataset.suggestionReason='A long rationale that remains readable and scrollable. '.repeat(200);`);
          await hover('suggested');
          const longBrief = await run(`const el=card(),b=el?.getBoundingClientRect();return {scrollHeight:el?.scrollHeight,clientHeight:el?.clientHeight,right:b?.right,bottom:b?.bottom,width:innerWidth,height:innerHeight,textLength:el?.textContent.length};`);
          assert(longBrief.scrollHeight>longBrief.clientHeight && longBrief.right<=longBrief.width-8 && longBrief.bottom<=longBrief.height-8, 'Long briefs stay bounded and scrollable: '+JSON.stringify(longBrief));
          await run(`card().scrollTop=40;await pause(40);`);
          await check(`!!card()`, 'Scrolling within the brief keeps it open');
          win.setSize(width-40,960);
          await run('await pause(40);');
          await check(`!card()`, 'Resizing dismisses the brief');
          win.setSize(width,960);
          await run('notebook.renderEntries();');
          results.push({width,theme,geometry});
        }
      }
      // Keep default clipped-label support for the DNA library's shared helper.
      await run(`
        const {attachRailHoverCard}=await import(${JSON.stringify(url('src/renderer/lib/folder-tree.js'))});
        const host=document.createElement('div');host.style.cssText='position:fixed;left:600px;top:500px;width:120px;z-index:999';
        host.innerHTML='<button data-test-library-row style="display:block;width:100%;min-width:0"><span class="folder-tree-template__leaf-label" style="display:block;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">A long DNA library record name that should be shown in full</span></button>';
        document.body.append(host);attachRailHoverCard(host,{rowSelector:'[data-test-library-row]'});
      `);
      await move({x:900,y:700});
      await move(await point('[data-test-library-row]'));
      const fallback = await run(`const label=document.querySelector('[data-test-library-row] span');return {text:card()?.textContent,scrollWidth:label.scrollWidth,clientWidth:label.clientWidth};`);
      assert.equal(fallback.text,'A long DNA library record name that should be shown in full','Shared DNA label fallback still works: '+JSON.stringify(fallback));
      await check(`document.querySelectorAll('.folder-tree-template__hover-card:not([hidden])').length===1`, 'Moving across different lists keeps only the current preview visible');
      fs.writeFileSync(path.join(artifacts,'geometry.json'),JSON.stringify(results,null,2));
      console.log('PASS notebook hover: one shared preview, real pointer transitions, scrolling, Escape, focus/ARIA, rerender, navigation, viewport geometry, and DNA fallback across '+results.length+' desktop/theme combinations');
    } finally {
      win?.destroy();
      fs.rmSync(scratch,{recursive:true,force:true});
      app.quit();
    }
  }).catch(error=>{console.error(error);app.exit(1);});
}
