// Real Plotly/DOM QA, including a second Electron process using an isolated profile.
// Run: node tests/qa/assay-chart-electron.cjs
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');
if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-assay-chart-'));
  const output = path.join(root, 'artifacts/assay-chart-style');
  fs.mkdirSync(output, { recursive: true });
  for (const phase of ['edit', 'restart', 'workspace', 'workspace-restart']) {
    const result = spawnSync(require('electron'), [__filename, temp, output, phase], { encoding: 'utf8', timeout: 120000 });
    if (result.status !== 0) {
      process.stderr.write(result.stdout || ''); process.stderr.write(result.stderr || '');
      throw result.error || new Error(`Electron ${phase} failed: ${result.status}`);
    }
    process.stdout.write(result.stdout || '');
  }
  fs.rmSync(temp, { recursive: true, force: true });
  console.log(`Assay chart screenshots and exports: ${output}`);
} else {
  const { app, BrowserWindow } = require('electron');
  const [temp, output, phase] = process.argv.slice(2);
  app.setPath('userData', path.join(temp, 'profile'));
  const url = (file) => pathToFileURL(path.join(root, file)).href;
  const moduleUrl = (file) => url(`src/renderer/modules/assay/plotly/${file}.js`);
  let html = `<!doctype html><html><head><meta charset="utf-8">
    <link rel="stylesheet" href="${url('styles.css')}">
    <style>
      body { display:block; margin:0; background:white; }
      #qa { display:grid; grid-template-columns:280px minmax(0,1fr); height:100vh; }
      #rail { overflow:auto; padding:16px; background:var(--theme-surface); }
      #workspace { overflow:auto; min-width:0; padding:24px; }
      #chart { min-height:480px; }
      .qa-heading { margin:0 0 20px; font:600 18px Arial; }
      #chart-title { margin:0; }
    </style>
    <script src="${url('vendor/plotly/plotly.min.js')}"></script></head>
    <body><main id="qa"><aside id="rail"><details id="assay-chart-format-panel" class="foldable-section" open>
      <summary class="foldable-section__summary">Chart Format</summary><div class="foldable-section__body">
      <div id="controls"></div></div></details></aside>
      <section id="workspace"><p class="qa-heading">Assay analysis · dose response</p>
      <div id="chart"></div></section></main>
    <script type="module">
      import {createDefaultChartStyle} from '${moduleUrl('chart-style-model')}';
      import {createChartStyleStore} from '${moduleUrl('chart-style-store')}';
      import {mountChartControls} from '${moduleUrl('chart-controls')}';
      import {createAssayPlotlyRenderer} from '${moduleUrl('plotly-renderer')}';
      const realReact = Plotly.react.bind(Plotly);
      let pending = Promise.resolve();
      Plotly.react = (...args) => pending = realReact(...args);
      const host = document.getElementById('chart');
      let controls;
      const fitted = {chartType:'line', xLabel:'Concentration (nM)', yLabel:'Response (%)', showErrorBars:true, series:[
        {label:'Compound A',data:[{x:1,y:96},{x:10,y:81},{x:100,y:34},{x:1000,y:8}],markers:[{x:1,y:95,yVariance:3},{x:10,y:80,yVariance:5},{x:100,y:35,yVariance:4},{x:1000,y:9,yVariance:2}]},
        {label:'Compound B',data:[{x:1,y:98},{x:10,y:94},{x:100,y:75},{x:1000,y:23}],markers:[{x:1,y:99,yVariance:2},{x:10,y:92,yVariance:4},{x:100,y:76,yVariance:5},{x:1000,y:22,yVariance:3}]}]};
      const bars = {chartType:'bar',xLabel:'Treatment',yLabel:'Response (%)',showErrorBars:true,series:[
        {label:'Response',data:[{x:'Vehicle',y:95,yVariance:4,points:[91,95,99]},{x:'Compound A',y:31,yVariance:3,points:[28,31,34]},{x:'Compound B',y:69,yVariance:5,points:[64,69,74]}]}]};
      let model = fitted;
      const saved = JSON.parse(localStorage.getItem('assay-qa-record') || 'null');
      const assay = saved || {id:'qa-assay', chartStyle:{...createDefaultChartStyle(),title:'Reporter response',xScale:'log10'}};
      const renderer = createAssayPlotlyRenderer({onTitleEdit:patch=>store.setStyle(patch)});
      const store = createChartStyleStore({initialStyle:assay.chartStyle, onChange:style=>{
        assay.chartStyle=style;
        localStorage.setItem('assay-qa-record',JSON.stringify(assay));
        render();
      }});
      function render() {
        const info=renderer.render(host,model,store.getStyle());
        store.setContext({...info,hasFittedCurve:model===fitted,headers:['Treatment','Mean'],numericHeaders:['Mean']});
        controls?.refresh();
      }
      render();
      controls=mountChartControls(document.getElementById('controls'),{store,promptForName:()=> 'QA style'});
      const q=key=>document.querySelector('[data-cc="'+key+'"]');
      window.qa={store,renderer,host,controls,assay,
        ready:()=>pending,
        set:(key,value)=>{const field=q(key);if(field.type==='checkbox')field.checked=value;else field.value=value;field.dispatchEvent(new Event('change',{bubbles:true}));},
        click:key=>q(key).click(),
        tab:id=>document.querySelector('[data-cc-tab="'+id+'"]').click(),
        picker:(key,value)=>{q(key).querySelector('button').click();document.querySelector('.assay-chart-picker__menu[style*="display: grid"] [data-value="'+value+'"]').click();},
        textSize:value=>{const field=document.querySelector('[aria-label="Font size (pt)"]');field.value=value;field.dispatchEvent(new Event('change',{bubbles:true}));},
        model:type=>{model=type==='bar'?bars:fitted;render();},
        render,
        validation:()=>q('validation').textContent,
        saved:()=>JSON.parse(localStorage.getItem('assay-qa-record')),
        q
      };
    </script></body></html>`;
  if (phase.startsWith('workspace')) html = require('../support/assay-workspace-qa.cjs')({ root, url });
  fs.writeFileSync(path.join(temp, 'qa.html'), html);
  let win;
  const errors = [];
  async function run() {
    await app.whenReady();
    win = new BrowserWindow({ show:false, width:1280, height:800, webPreferences:{contextIsolation:true,nodeIntegration:false} });
    win.webContents.on('console-message', (_event, level, message) => { if (level >= 3 && !String(message).includes('Content Security Policy')) errors.push(message); });
    await win.loadFile(path.join(temp, 'qa.html'));
    const js = (code) => win.webContents.executeJavaScript(code);
    for (let i=0;i<100;i++) {
      if (await js('Boolean(window.qa)')) break;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    await js('qa.ready()');
    const settle = async () => { await js('qa.ready()'); await new Promise(resolve=>setTimeout(resolve,80)); };
    const edit = async (key,value) => { await js(`qa.set(${JSON.stringify(key)},${JSON.stringify(value)})`); await settle(); };
    const shot = async (name) => { await settle(); fs.writeFileSync(path.join(output,name+'.png'), (await win.webContents.capturePage()).toPNG()); };
    if (phase.startsWith('workspace')) {
      assert.equal(await js('qa.initialChartRendered'),true,'opening an assay renders Chart view before any control changes');
      assert.equal(await js('Boolean(qa.host?.data?.length)'),true,'the production Assay module renders the saved plate');
      const captions=await js(`[...document.querySelectorAll('.assay-chart-style-actions > button')]
        .map(b=>({key:b.dataset.cc,text:b.dataset.hoverCaption,content:getComputedStyle(b,'::after').content}))`);
      assert.equal(captions.length,4);
      assert.ok(captions.every(c=>c.text&&c.content===JSON.stringify(c.text)),`Chart Format icon buttons show hover captions: ${JSON.stringify(captions)}`);
      const reset=await js(`(()=>{const b=document.querySelector('.assay-chart-style-actions [data-cc=resetBtn]');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
      win.webContents.sendInputEvent({type:'mouseMove',x:reset.x,y:reset.y});await new Promise(r=>setTimeout(r,500));
      assert.equal(await js("getComputedStyle(document.querySelector('.assay-chart-style-actions [data-cc=resetBtn]'),'::after').opacity"),'1','hovering shows the caption');
      await shot('workspace-hover-caption');
      const rawBefore=await js('JSON.stringify(qa.state.assays[0].resultValues)');
      const dataBefore=await js('JSON.stringify(qa.host.data.map(trace=>({x:trace.x,y:trace.y})))');
      const tableBefore=await js("document.querySelector('#assay-analysis-summary-table table')?.textContent");
      assert.ok(tableBefore, 'the Analysis Results tab holds the computed analysis rows');
      assert.equal(await js("document.getElementById('assay-analysis-data-source').value"),'raw');
      assert.equal(await js("document.querySelector('#assay-analysis-data-source option[value=transformed]').disabled"),true,'Table2 is unavailable until a transform exists');
      assert.equal(await js("document.querySelector('#assay-result-table-panel').hidden"),false);
      assert.equal(await js("document.getElementById('assay-workspace-data').hidden"),true,'Chart view excludes the data workspace');
      assert.equal(await js("document.querySelector('.assay-results-controls-panel #assay-analysis-panel')"),null,'the left rail contains navigation only');
      assert.equal(await js("document.querySelector('#universal-agent-chat-rail #assay-analysis-panel') !== null"),true,'analysis controls share the host chat rail');
      await js("document.getElementById('assay-workspace-view-data').click()");await settle();
      assert.equal(await js("Boolean(document.querySelector('#assay-result-table .tabulator-row'))"),true,'the spreadsheet renders when Data becomes visible');
      assert.equal(await js("document.getElementById('assay-workspace-chart').hidden"),true,'Data view excludes the chart workspace');
      assert.equal(await js("document.getElementById('assay-workspace-data').hidden"),false);
      await js("document.getElementById('assay-workspace-view-summary').click()");await settle();
      assert.equal(await js("document.getElementById('assay-workspace-data').hidden"),true,'Analysis Results has its own workspace');
      assert.equal(await js("document.getElementById('assay-workspace-chart').hidden"),true);
      assert.equal(await js("document.querySelector('#assay-analysis-summary-table table').checkVisibility()"),true,'computed rows are visible');
      assert.equal(await js("document.querySelector('#assay-analysis-summary-table table').textContent"),tableBefore);
      assert.equal(await js("Boolean(qa.host?.data?.length)"),true,'viewing the results preserves the chart');
      await js("document.getElementById('assay-workspace-view-data').click();document.querySelector('#assay-show-empty-rows').click()");await settle();
      assert.equal(await js("Tabulator.findTable(document.querySelector('#assay-result-table .tabulator'))[0].getRows('active').length"),8);
      await js("document.querySelector('#assay-show-empty-rows').click()");await settle();
      assert.equal(await js("Tabulator.findTable(document.querySelector('#assay-result-table .tabulator'))[0].getRows('active').length"),2);
      assert.equal(await js('qa.module.hasUnsavedChanges()'),false,'view filtering preserves the clean plate snapshot');
      await js("document.getElementById('assay-workspace-view-chart').click()");await settle();
      assert.equal(await js("document.getElementById('assay-workspace-data').hidden"),true);
      assert.equal(await js('JSON.stringify(qa.host.data.map(trace=>({x:trace.x,y:trace.y})))'),dataBefore,'view switching preserves chart data');
      if (phase === 'workspace') {
        await js("qa.tab('frame')");await edit('frameStrokeWidth',2.25);
        assert.equal(await js('qa.state.assays[0].chartStyle.frameStrokeWidth'),3,'real Assay onChartStyleChanged persists the target record');
        await js("qa.tab('text')");await edit('textTarget','yTitle');await edit('titleText','Measured response');
        assert.equal(await js('qa.module.hasUnsavedChanges()'),false,'formatting does not dirty the plate data');
        assert.equal(await js('JSON.stringify(qa.host.data.map(trace=>({x:trace.x,y:trace.y})))'),dataBefore,'formatting preserves plotted scientific data');
        assert.equal(await js("document.querySelector('#assay-analysis-summary-table table')?.textContent"),tableBefore,'formatting preserves analysis results');
        await shot('08-assay-workspace');
        await require('../support/assay-cell-editing.cjs')({ js, settle, win });
        await require('../support/assay-workspace-layout.cjs')({ js, settle, shot, win });
        await require('../support/assay-group-selection.cjs')({ js, settle, shot, win });
        fs.writeFileSync(path.join(temp,'workspace-expected.json'),JSON.stringify(await js('qa.getStyle()')));
      } else {
        const expected=JSON.parse(fs.readFileSync(path.join(temp,'workspace-expected.json'),'utf8'));
        assert.deepEqual(await js('qa.getStyle()'),expected,'production Assay load preserves saved formatting after restart');
        assert.equal(await js('qa.host.layout.annotations[1].text'),'Measured response');
        assert.equal(await js('Object.keys(qa.state.assays[0].resultValues).length'),16,'all well results survive restart');
        await shot('09-assay-workspace-restarted');
        // Tabulator re-focuses the transformed grid on every re-render; that must not
        // scroll the workspace down to it or take focus from the control in use.
        win.setContentSize(1280,640);
        await js("document.querySelector('#assay-show-empty-rows').click();document.getElementById('assay-transform-open-btn').click()");await settle();
        await js("document.getElementById('assay-analyze-workspace').scrollTop=0;document.getElementById('assay-analysis-toggle-btn').focus();const k=document.getElementById('assay-analysis-kind');k.value='summary';k.dispatchEvent(new Event('change',{bubbles:true}))");
        await settle();await new Promise(resolve=>setTimeout(resolve,300));
        assert.ok(await js("document.getElementById('assay-analyze-workspace').scrollHeight>document.getElementById('assay-analyze-workspace').clientHeight"),'the workspace can scroll');
        assert.equal(await js("document.getElementById('assay-analyze-workspace').scrollTop"),0,'an analysis re-render keeps the workspace scroll');
        assert.equal(await js('document.activeElement.id'),'assay-analysis-toggle-btn','an analysis re-render keeps focus on the control in use');
        assert.equal(await js("document.getElementById('assay-workspace-data').hidden"),false,'creating a transform opens the data workspace');
        assert.equal(await js("document.getElementById('assay-analysis-data-source').value"),'transformed','a new transformed plate becomes the analysis source');
        await js("Tabulator.findTable(document.querySelector('#assay-derived-plate-table .tabulator'))[0].getRow(0).getCell('c1').setValue('=Table1:A1*2')");await settle();
        const firstMean = () => js("(() => { const a=qa.state.assays[0].latestAnalysis; return Number(a.rows[0][a.headers.indexOf('Mean')]); })()");
        const setSource = async source => {
          await js(`(() => { const s=document.getElementById('assay-analysis-data-source');s.value=${JSON.stringify(source)};s.dispatchEvent(new Event('change',{bubbles:true})); })()`);
          await settle();
        };
        assert.equal(await firstMean(),188,'Table2 supplies the computed formula response');
        await js("document.getElementById('assay-workspace-view-summary').click()");await settle();
        const transformedSummary = await js("document.querySelector('#assay-analysis-summary-table table').textContent");
        await setSource('raw');
        assert.equal(await firstMean(),95,'Table1 supplies the original replicate responses');
        assert.equal(await js("document.querySelector('#assay-analysis-summary-table table').checkVisibility()"),true,'changing the source keeps Analysis Results open');
        assert.notEqual(await js("document.querySelector('#assay-analysis-summary-table table').textContent"),transformedSummary,'results update to reflect the new source');
        await js("document.getElementById('assay-workspace-view-data').click()");await settle();
        assert.equal(await js("document.getElementById('assay-data-tab-transformed').getAttribute('aria-selected')"),'true','the data tab survives a visit to Analysis Results');
        assert.equal(await js("document.getElementById('assay-workspace-chart-source').textContent"),'Plate results · Table1','chart source follows the selection while Table2 still exists');
        assert.equal(await js('qa.state.assays[0].analysisDataSource'),'raw');
        await win.loadFile(path.join(temp,'qa.html'));
        for (let i=0;i<100 && !(await js('Boolean(window.qa)'));i++) await new Promise(resolve=>setTimeout(resolve,50));
        await settle();
        assert.equal(await js("document.getElementById('assay-analysis-data-source').value"),'raw','the explicit source survives reloading the saved assay');
        assert.equal(await js("document.querySelector('#assay-analysis-data-source option[value=transformed]').disabled"),false,'the saved Table2 remains available');
        await js("const k=document.getElementById('assay-analysis-kind');k.value='summary';k.dispatchEvent(new Event('change',{bubbles:true}))");await settle();
        await setSource('transformed');
        assert.equal(await firstMean(),188,'the saved formulas remain selectable after reload');
        assert.equal(await js('qa.state.assays[0].latestAnalysis.dataSource'),'transformed','saved analysis metadata identifies the source');
        await js("document.getElementById('assay-analysis-toggle-btn').click();document.getElementById('assay-workspace-view-data').click()");
        await shot('14-analysis-data-source');
        await js("document.getElementById('assay-transform-clear-btn').click()");await settle();
        assert.equal(await js("document.getElementById('assay-analysis-data-source').value"),'raw','removing Table2 restores Table1');
        assert.equal(await js("document.querySelector('#assay-analysis-data-source option[value=transformed]').disabled"),true);
      }
      const styleBeforeAgent = await js('JSON.stringify(qa.getStyle())');
      await js("document.getElementById('assay-workspace-format-btn').click()");await settle();
      await js(`qa.module.renderAgentPlotlyGraph({id:'qa-agent',figure:{data:[{type:'scatter',x:[1,2],y:[2,3]}],
          layout:{annotations:[{text:'Preserved annotation',x:1,y:2,showarrow:false}],
            shapes:[{type:'line',x0:1,x1:2,y0:2,y1:2}]}}})`);
      for (let i=0;i<100 && !(await js("Boolean(document.querySelector('[data-assay-agent-plotly-chart]')?._fullLayout)"));i++) await settle();
      assert.deepEqual(await js("[...document.querySelectorAll('[data-cc-tab]')].map(e=>e.textContent)"),['Frame','Axis','Data Series','Text'],'agent plots retain four formatting tabs');
      assert.equal(await js("document.querySelector('[data-cc-tab=elements], [data-cc-panel=elements], [data-plot-element]')"),null,'Elements controls are removed');
      await js("document.querySelector('[data-cc-tab=frame]').focus()");
      win.webContents.focus();
      win.webContents.sendInputEvent({type:'keyDown',keyCode:'End'});
      win.webContents.sendInputEvent({type:'keyUp',keyCode:'End'});
      await settle();
      assert.equal(await js("document.activeElement.dataset.ccTab"),'text','End selects the last remaining tab');
      win.webContents.sendInputEvent({type:'keyDown',keyCode:'Right'});
      win.webContents.sendInputEvent({type:'keyUp',keyCode:'Right'});
      await settle();
      assert.equal(await js("document.activeElement.dataset.ccTab"),'frame','keyboard navigation wraps across four tabs');
      assert.ok(await js("Plotly.toImage(document.querySelector('[data-assay-agent-plotly-chart]'),{format:'svg'}).then(svg=>decodeURIComponent(svg).includes('Preserved annotation'))"),'agent annotations remain exportable');
      assert.ok(await js("document.querySelector('[data-assay-agent-plotly-chart]').layout.shapes.some(shape=>shape.type==='line' && shape.x0===1 && shape.x1===2 && shape.y0===2 && shape.y1===2)"),'agent shapes remain rendered alongside the chart frame');
      assert.equal(await js('JSON.stringify(qa.getStyle())'),styleBeforeAgent,'viewing agent formatting preserves saved chart style');
      await shot('21-agent-format-'+phase);
      assert.equal(await js('JSON.stringify(qa.state.assays[0].resultValues)'),rawBefore,'plate values remain intact');
      console.log('Production Assay module '+phase+' passed');
    } else if (phase === 'restart') {
      const actual = await js('qa.store.getStyle()');
      const expected = JSON.parse(fs.readFileSync(path.join(temp,'expected.json'),'utf8'));
      assert.deepEqual(actual,expected,'all formatting survives a new Electron process');
      assert.equal(await js('qa.saved().id'),'qa-assay');
      assert.equal(await js('qa.host._fullLayout.yaxis.tickfont.size'),expected.textStyles.yTicks.fontSize);
      await js("qa.tab('axis')");
      assert.equal(await js("qa.q('yTickPreset').value"),'20','saved tick interval restores its preset selection');
      assert.equal(await js("qa.q('xMajorTicks').value"),'10','major tick density survives restarting');
      assert.equal(await js('qa.host.layout.xaxis.nticks'),10,'the saved density applies to the reopened plot');
      await shot('06-restarted');
      console.log('Electron restart persistence passed');
    } else {
      // Native and agent plots share the same four formatting tabs.
      assert.deepEqual(await js("[...document.querySelectorAll('[role=tab]:not([hidden])')].map(e=>e.textContent)"),['Frame','Axis','Data Series','Text']);
      await js("qa.q('frameStyle').querySelector('button').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))");
      assert.equal(await js("document.activeElement.getAttribute('role')"),'option','frame preview opens from the keyboard');
      await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
      assert.equal(await js("document.activeElement.getAttribute('aria-label')"),'Frame style','Escape returns focus to the picker');
      const menuScroll = await js(`(() => {
        const open = () => { qa.q('frameStyle').querySelector('button').click();
          return [...document.querySelectorAll('.assay-chart-picker__menu')].find((m) => m.style.display === 'grid'); };
        const menu = open();
        menu.dispatchEvent(new Event('scroll'));
        const survivesOwnScroll = menu.style.display === 'grid';
        document.getElementById('workspace').dispatchEvent(new Event('scroll'));
        const closedByAncestorScroll = menu.style.display === 'none';
        return { survivesOwnScroll, closedByAncestorScroll };
      })()`);
      assert.deepEqual(menuScroll,{survivesOwnScroll:true,closedByAncestorScroll:true},'a picker list scrolls itself but closes when the page behind it scrolls');
      const compactFrameInputs = await js(`(() => {
        const swatch = qa.q('frameStroke').getBoundingClientRect();
        const number = qa.q('frameStrokeWidth').getBoundingClientRect();
        const background = qa.q('backgroundColor').getBoundingClientRect();
        const panel = qa.q('backgroundColor').closest('.assay-chart-style-panel').getBoundingClientRect();
        return { swatch: swatch.width, number: number.width, background: background.width, panel: panel.width };
      })()`);
      assert.ok(compactFrameInputs.number <= 96, 'short numeric fields stay compact');
      assert.ok(Math.abs(compactFrameInputs.swatch - compactFrameInputs.number) <= 1, 'a swatch matches the numeric field beside it');
      assert.ok(compactFrameInputs.background <= compactFrameInputs.panel / 2, 'an unpaired swatch stays a chip instead of spanning the panel');
      await shot('01-frame');
      const before = await js('JSON.stringify(qa.store.getStyle())');
      await js("qa.tab('series');qa.set('seriesTarget','1');qa.tab('text');qa.set('textTarget','yTicks')");
      assert.equal(await js('JSON.stringify(qa.store.getStyle())'),before,'target selection does not edit style');
      await js("qa.tab('axis')");
      const majorLabels = () => js("qa.host.querySelectorAll('.ytick text').length");
      await edit('yMajorTicks',2);const sparse = await majorLabels();
      await edit('yMajorTicks',10);const dense = await majorLabels();
      assert.ok(sparse < dense, 'higher density displays more major labels');
      await edit('yMajorTicks',11);
      assert.equal(await js('qa.host.layout.yaxis.nticks'),10,'out-of-range entries preserve the last valid count');
      await edit('yMajorTicks','');
      assert.equal(await js('qa.host.layout.yaxis.nticks'),undefined,'clearing the field restores Auto');
      await edit('yMajorTicks',10);
      assert.equal(await js('qa.host.layout.xaxis.nticks'),undefined,'Y density leaves X ticks untouched');
      await edit('yTickPreset','20');
      assert.equal(await js('qa.host.layout.yaxis.dtick'),20,'a linear preset changes the rendered tick spacing');
      assert.equal(await js("qa.q('yMajorTicks').disabled"),true,'a fixed interval takes priority over density');
      assert.equal(await js('qa.store.getStyle().xTick'),null,'Y preset leaves X ticks untouched');
      assert.equal(await js("qa.q('yTick').closest('label').hidden"),true,'custom field stays compact until requested');
      const axisColumns = await js(`(() => {
        const x = qa.q('xScale').getBoundingClientRect(), y = qa.q('yScale').getBoundingClientRect();
        return { sameRow: Math.abs(x.y - y.y) < 1, leftOfY: x.right <= y.left + 1 };
      })()`);
      assert.deepEqual(axisColumns,{sameRow:true,leftOfY:true},'X and Y axis controls sit side by side');
      await shot('10-tick-presets');
      const beforeCustom = await js('JSON.stringify(qa.store.getStyle())');
      await edit('yTickPreset','custom');
      assert.equal(await js('JSON.stringify(qa.store.getStyle())'),beforeCustom,'choosing Custom preserves the current chart');
      assert.equal(await js('document.activeElement.dataset.cc'),'yTick','Custom focuses the numeric entry');
      await edit('yTick',7.5);
      assert.equal(await js('qa.host.layout.yaxis.dtick'),7.5);
      await edit('yTick',0);
      assert.equal(await js('qa.host.layout.yaxis.dtick'),7.5,'invalid custom intervals preserve the last valid chart');
      assert.match(await js('qa.validation()'),/greater than zero/);
      await edit('yTick',7.5);
      await edit('xTickPreset','2');
      assert.equal(await js("qa.q('yTickPreset').value"),'custom','editing one axis retains the other custom interval');
      assert.equal(await js("qa.q('yTick').value"),'7.5');
      assert.equal(await js('qa.host.layout.xaxis.dtick'),2,'each column edits its own axis');
      await edit('xTickPreset','auto');
      await shot('11-tick-custom');
      await edit('yTickPreset','auto');
      assert.equal(await js('qa.store.getStyle().yTick'),null,'Auto clears the explicit interval');
      assert.equal(await majorLabels(),dense,'the saved density resumes with an automatic interval');
      for (const [scale,base] of [['log10',10],['log2',2],['ln',Math.E]]) {
        await edit('xScale',scale);await edit('xTickPreset','2');
        assert.ok(Math.abs(await js('qa.host.layout.xaxis.dtick') - 2*Math.log10(base)) < 1e-12,'log presets use the selected base');
      }
      await edit('xTickPreset','custom');
      await js("qa.click('resetTabBtn')");await settle();
      assert.equal(await js("qa.q('xTickPreset').value"),'auto','Axis reset restores Auto and exits custom entry');
      assert.equal(await js("qa.q('yMajorTicks').value"),'','Axis reset restores default density');
      for (const axis of ['x', 'y']) {
        await edit(`${axis}RangeAuto`,false);
        assert.equal(await js('qa.validation()'),'','leaving both bounds blank keeps automatic limits');
        await edit(`${axis}Min`,0);
        const range = await js(`qa.host._fullLayout.${axis}axis.range`);
        assert.equal(range[0],0,'a lone zero minimum starts at the frame');
        assert.ok(range[1]>0,'the blank maximum still autoscales');
        await edit(`${axis}Max`,120);
        assert.deepEqual(await js(`qa.host._fullLayout.${axis}axis.range`),[0,120],'both explicit bounds apply exactly');
        await edit(`${axis}Min`,'');
        assert.equal(await js(`qa.host._fullLayout.${axis}axis.range[1]`),120,'the maximum can be set independently');
      }
      await edit('xMax','');await edit('xMin',2000);
      assert.ok(await js('qa.host._fullLayout.xaxis.range[1]>2000'),'an empty window beyond the data keeps the axis ascending');
      await edit('xMin',0);await edit('xMax',120);await edit('yMin',0);
      await js("qa.tab('frame')");
      for (const style of ['box', 'l-shape']) {
        await js(`qa.picker('frameStyle',${JSON.stringify(style)})`);await settle();
        assert.equal(await js(`(() => {
          const svg = qa.host.querySelector('.main-svg');
          const frame = svg.querySelector('.shapelayer path').getBBox();
          const xTick = svg.querySelector('path.xtick.ticks').transform.baseVal.getItem(0).matrix;
          const yTick = svg.querySelector('path.ytick.ticks').transform.baseVal.getItem(0).matrix;
          return frame.x === xTick.e && frame.y + frame.height === yTick.f;
        })()`),true,`${style} frame and zero ticks share the same origin in the preview SVG`);
      }
      await edit('showHorizontalGrid',true);await js("qa.picker('gridStyle','dotted')");await settle();
      assert.equal(await js('qa.store.getStyle().gridStyle'),'dotted');
      assert.equal(await js('qa.host._fullLayout.yaxis.griddash'),'dot','the grid pattern picker restyles the grid lines');
      await shot('01b-dotted-grid');
      await js("qa.picker('gridStyle','solid')");await edit('showHorizontalGrid',false);
      // Typing into a number box restyles the plot without Enter or blur, and a value that is
      // still being typed ("1.50") keeps its text.
      const typeInto = async (key, text) => {
        await js(`(()=>{const f=qa.q(${JSON.stringify(key)});f.focus();f.select();})()`);
        for (const ch of text) { win.webContents.insertText(ch); await new Promise(r=>setTimeout(r,30)); }
        await settle();
      };
      await typeInto('frameStrokeWidth','1.50');
      assert.equal(await js("qa.q('frameStrokeWidth').value"),'1.50','a half-typed number keeps its text');
      assert.equal(await js('document.activeElement === qa.q("frameStrokeWidth")'),true,'typing keeps focus');
      assert.equal(await js('qa.store.getStyle().frameStrokeWidth'),2,'the frame updates while typing (1.5 pt = 2 px)');
      await typeInto('frameStrokeWidth','3');
      assert.equal(await js('qa.host.layout.shapes[0].line.width'),4,'the plot redraws on each keystroke');
      await js("qa.tab('axis')");
      await typeInto('yMax','1');
      assert.equal(await js("qa.q('validation').hidden"),true,'a half-typed limit does not flash an error');
      await typeInto('yMax','150');
      assert.equal(await js('qa.store.getStyle().yRange.max'),150,'axis limits apply while typing');
      await edit('yMax',120);await js("qa.tab('frame')");await edit('frameStrokeWidth',1.5);
      await js("qa.picker('frameStyle','offset');qa.tab('axis')");await settle();
      const yTickPaths = () => js("qa.host.querySelectorAll('path.ytick.ticks').length");
      const majorOnly = await yTickPaths();
      await edit('yMinorTicks','low');const lowTicks = await yTickPaths();
      await edit('yMinorTicks','high');
      assert.equal(await js('qa.host._fullLayout.yaxis.minor.nticks'),10,'the minor tick density select reaches Plotly');
      const highTicks = await yTickPaths();
      assert.ok(majorOnly < lowTicks && lowTicks < highTicks, `denser minor ticks draw more ticks: ${majorOnly} < ${lowTicks} < ${highTicks}`);
      await shot('02b-minor-high');
      await edit('yMinorTicks','off');
      assert.equal(await js('qa.store.getStyle().axisStyles.y.minorTicks'),false);
      await js("qa.click('resetTabBtn')");await settle();
      await edit('yTickPreset','20');
      await edit('xScale','log10');await edit('xTickPreset','1');
      await edit('xRangeAuto',false);
      await edit('xMin',0);await edit('xMax',1000);
      assert.match(await js('qa.validation()'),/greater than zero/);
      await edit('xMin',1);
      assert.deepEqual(await js('qa.host.layout.xaxis.range'),[0,3]);
      await edit('xTickDir','inside');
      assert.equal(await js('qa.host.layout.xaxis.ticks'),'inside');
      assert.equal(await js('qa.host.layout.yaxis.ticks'),'outside');
      await edit('xMin',10000);
      assert.deepEqual(await js('qa.host.layout.xaxis.range'),[0,3],'invalid range retains last valid figure');
      await edit('xMin',1);
      await edit('xTickAngle',20);
      await shot('02-axis');
      await js("qa.tab('series')");
      await edit('seriesTarget','0');await edit('pointSize',7.5);await edit('color','#4575b4');await edit('lineWidth',3);
      await js("qa.picker('pointShape','square')");await settle();
      assert.equal(await js('qa.host.data[1].marker.size'),10);
      assert.equal(await js('qa.host.data[3].marker.size'),6);
      assert.equal(await js('qa.host.data[0].line.width'),4);
      await edit('seriesTarget','');await edit('color','#9b87c9');
      assert.equal(await js('qa.host.data[1].marker.size'),10,'global color preserves size override');
      await edit('seriesTarget','1');await edit('color','#1fc3e6');
      await edit('errorThickness',1.5);
      await shot('03-data-series');
      await js("qa.tab('text')");
      const fontOption = await js(`(() => {
        document.querySelector('.assay-chart-text-bar__font button').click();
        const menu = [...document.querySelectorAll('.assay-chart-picker__menu')].find((m) => m.style.display === 'grid');
        const first = menu.querySelector('.assay-chart-picker__option');
        const shown = { text: first.textContent.trim(), family: first.title };
        document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        return shown;
      })()`);
      assert.equal(fontOption.text,fontOption.family,'a font option names the family once, in its own face');
      await edit('textTarget','yTicks');
      await js('qa.textSize(15)');await settle();
      assert.equal(await js('qa.host.layout.yaxis.tickfont.size'),20);
      assert.equal(await js('qa.host.layout.xaxis.tickfont.size'),40/3);
      await js("document.querySelector('[aria-label=Bold]').click()");await settle();
      assert.equal(await js('qa.host.layout.yaxis.tickfont.weight'),700);
      await edit('textTarget','xTitle');await edit('titleText','Dose (nM)');await edit('titleOffset',42);
      await shot('12-text-title');
      await js("qa.host.emit('plotly_relayout',{'annotations[0].x':0.3})");await settle();
      assert.equal(await js('qa.store.getStyle().xTitlePos'),0.3);
      await edit('textTarget','yTicks');await shot('04-text');
      const frameRect = await js("[...document.querySelectorAll('[role=tab]:not([hidden])')].map(e=>{let r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,scroll:e.scrollWidth,client:e.clientWidth}})");
      assert.ok(frameRect.every(r=>r.y===frameRect[0].y && r.scroll<=r.client+1),'tabs stay on one line without clipping');
      await js("document.querySelector('[data-cc-tab=frame]').focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))");
      assert.equal(await js('document.activeElement.dataset.ccTab'),'text');
      const styleBeforeReset = await js('qa.store.getStyle()');
      await js("qa.tab('frame');qa.click('resetTabBtn')");await settle();
      assert.deepEqual(await js('qa.store.getStyle().textStyles'),styleBeforeReset.textStyles,'frame reset preserves text');
      await js("qa.click('presetSaveBtn')");
      assert.equal(await js("localStorage.getItem('hikari_assay_chart_presets_v1').includes('QA style')"),true);
      await js('qa.model("bar")');await settle();await js("qa.tab('axis')");
      assert.equal(await js('qa.q("xNumericFields").hidden'),true,'category axis hides numeric controls');
      assert.equal(await js('qa.q("yNumericFields").hidden'),false,'the Y column stays available on a category chart');
      await edit('xMajorTicks',2);
      assert.equal(await js('qa.host.layout.xaxis.nticks'),2,'category labels can use a sparser density');
      await js("qa.tab('series')");await edit('barLabels',true);await edit('barOutlineWidth',2);
      assert.equal(await js('qa.host.data[0].marker.line.width'),8/3);
      await edit('legendPosition','bottom');await shot('05-bars');
      await js('qa.model("line")');await settle();
      await edit('xTickPreset','auto');await edit('xMajorTicks',10);
      // The legend and chart title are dragged on the figure like the axis titles.
      const drag = async (selector, dx, dy) => {
        const at = await js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'center'});
          const b=el.getBoundingClientRect();return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}})()`);
        const send = (type, x, y) => win.webContents.sendInputEvent({type,x,y,button:'left',clickCount:1,modifiers:type==='mouseMove'?['leftButtonDown']:[]});
        send('mouseDown',at.x,at.y);
        for (let i=1;i<=6;i++) { send('mouseMove',at.x+dx*i/6,at.y+dy*i/6); await new Promise(r=>setTimeout(r,16)); }
        send('mouseUp',at.x+dx,at.y+dy); await settle();
      };
      await js("qa.store.setStyle({title:'Drag me'})");await settle();
      const titleBefore = await js("qa.host.layout.annotations[2].y");
      await drag('.annotation[data-index=\"2\"] .annotation-text', 60, -20);
      const titleAfter = await js('qa.store.getStyle()');
      assert.ok(titleAfter.titlePos > 0.5, 'dragging the chart title right moves it along');
      assert.ok(await js("qa.host.layout.annotations[2].y") > titleBefore, 'dragging the chart title up moves it away from the plot');
      await drag('.legend .bg', -80, 60);
      const legendStyle = await js('qa.store.getStyle()');
      assert.ok(Number.isFinite(legendStyle.legendX) && Number.isFinite(legendStyle.legendY), 'a dropped legend is saved');
      assert.equal(await js('qa.host.layout.legend.x'), legendStyle.legendX, 'the legend redraws where it was dropped');
      await shot('05b-dragged-legend-title');
      await edit('legendPosition','top');
      assert.equal(await js('qa.store.getStyle().legendX'), null, 'picking a legend position resets a dragged legend');
      await js("qa.store.setStyle({title:''})");await settle();
      await js("document.getElementById('qa').style.gridTemplateColumns='420px minmax(0,1fr)';qa.render();qa.tab('frame')");await settle();
      const wideRail = await js(`(() => {
        const panel = document.querySelector('[data-cc-panel=frame]');
        const spin = getComputedStyle(qa.q('frameStrokeWidth')).appearance;
        return { height: panel.getBoundingClientRect().height, spin };
      })()`);
      assert.equal(wideRail.spin,'textfield','numeric fields drop their spinners');
      assert.ok(wideRail.height <= 560, 'the Frame panel stays dense on a wide rail: '+wideRail.height);
      await shot('13-wide');
      win.setSize(900,700);await js("document.getElementById('qa').style.gridTemplateColumns='240px minmax(0,1fr)';qa.render();qa.tab('frame')");await settle();
      const narrow = await js("[...document.querySelectorAll('[role=tab]:not([hidden])')].map(e=>({y:e.getBoundingClientRect().y,w:e.clientWidth,s:e.scrollWidth}))");
      assert.ok(narrow.every(r=>r.y===narrow[0].y&&r.s<=r.w+1),'tabs fit a 240px rail');
      await shot('07-narrow');
      const scrollBefore = await js("document.getElementById('workspace').scrollTop=60;document.getElementById('workspace').scrollTop");
      await edit('frameStrokeWidth',2);
      assert.equal(await js("document.getElementById('workspace').scrollTop"),scrollBefore,'style edits preserve workspace scrolling');
      for (const format of ['png','svg']) {
        const dataUrl = await js(`qa.renderer.toImage('${format}')`);
        const [meta,encoded] = dataUrl.split(/,(.*)/s);
        const bytes = meta.includes(';base64') ? Buffer.from(encoded,'base64') : Buffer.from(decodeURIComponent(encoded));
        fs.writeFileSync(path.join(output,`chart-export.${format}`),bytes);
        assert.ok(bytes.length>1000,'export contains the figure');
        if (format === 'svg') {
          const geometry = await js(`(() => {
            const wrapper=document.createElement('div');wrapper.style.cssText='position:absolute;left:-10000px;top:0;opacity:0';
            wrapper.innerHTML=${JSON.stringify(bytes.toString())};document.body.appendChild(wrapper);
            const svg=wrapper.querySelector('svg'),outer=svg.getBoundingClientRect();
            const texts=[...svg.querySelectorAll('.gtitle,.xtick text,.ytick text,.annotation-text,.legendtext')];
            const clipped=texts.filter(el=>{const r=el.getBoundingClientRect();return r.left<outer.left-1||r.top<outer.top-1||r.right>outer.right+1||r.bottom>outer.bottom+1}).map(el=>el.textContent);
            const ticks=[...svg.querySelectorAll('.xtick text')].map(el=>el.textContent);
            const liveTicks=[...qa.host.querySelectorAll('.xtick text')].map(el=>el.textContent);
            wrapper.remove();return {clipped,ticks,liveTicks};
          })()`);
          assert.deepEqual(geometry.clipped,[],'exported titles, ticks and legend stay inside the image');
          assert.deepEqual(geometry.ticks,geometry.liveTicks,'export keeps the same endpoint ticks as the live chart');
        }
      }
      fs.writeFileSync(path.join(temp,'expected.json'),JSON.stringify(await js('qa.store.getStyle()')));
      console.log('Electron controls, Plotly rendering, exports and responsive layout passed');
    }
    assert.deepEqual(errors,[],'no renderer errors');
    await win.webContents.session.flushStorageData();
    win.destroy();app.exit(0);
  }
  run().catch(error=>{console.error(error);console.error(errors);app.exit(1);});
}
