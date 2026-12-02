const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');

async function main() {
  if (!process.versions.electron) {
    const result = require('node:child_process').spawnSync(require('electron'), [__filename], { encoding: 'utf8', timeout: 90000 });
    process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
    assert.equal(result.status, 0, String(result.error || result.signal || 'Primer adjustment Electron QA failed'));
    return;
  }
  const { app, BrowserWindow } = require('electron');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-primer-adjust-'));
  const output = path.join(root, 'artifacts/primer-adjustment');
  fs.mkdirSync(output, { recursive: true });
  app.setPath('userData', path.join(temp, 'profile'));
  app.on('window-all-closed', () => {});
  await app.whenReady();
  const url = file => pathToFileURL(path.join(root, file)).href;
  const fixture = path.join(temp, 'index.html');
  fs.writeFileSync(fixture, `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${url('styles.css')}">
    <style>body{display:block;padding:24px}#primer{margin:120px}</style></head><body>
    <h2>DNA sequence viewer</h2><div id="primer"></div><div id="menu"></div>
    <script type="module">
      import {createPrimerAdjustmentDialog} from '${url('src/renderer/modules/sequence-viewer/primer-adjustment-dialog.js')}';
      import {renderPrimerHoverSection,renderPrimerAdjustButton} from '${url('src/renderer/modules/sequence-viewer/primer-hover.js')}';
      import {buildRecordGenbankText} from '${url('src/renderer/modules/sequence-viewer/storage.js')}';
      import {parseInputRecords} from '${url('src/renderer/modules/sequence-viewer/parsing.js')}';
      const dna=(length,seed)=>{let s=seed>>>0;return Array.from({length},()=>{s^=s<<13;s>>>=0;s^=s>>>17;s^=s<<5;s>>>=0;return 'ACGT'[s%4]}).join('')};
      window.host={name:'Host vector',sequence:dna(240,90),topology:'linear',features:[]};
      window.donor={name:'Donor insert',sequence:dna(190,22),topology:'linear',features:[]};
      window.original=donor.sequence.slice(70,94)+host.sequence.slice(90,118);
      host.features=[{id:'primer',name:'Insert forward',type:'primer_bind',strand:1,primerSequence:original,segments:[{start:90,end:118}],qualifiers:{experiment:'keep',primer_5_template:'donor',primer_3_template:'host'},source:'primer_design',description:"Designed forward | Tm 100.0 C | 24 nt 5' tail not annotated"}];
      window.record=host;window.entryId='host';window.writes=[];window.requests=[];window.failTemplate=false;
      window.adjuster=createPrimerAdjustmentDialog({rootDocument:document,getSelectedRecord:()=>record,getEntryId:()=>entryId,
        getStoragePath:()=>'/isolated/qa',
        getBridge:()=>({sequenceLibraryGet:async ({id})=>{requests.push(id);return failTemplate?{ok:false,error:'Missing'}:{ok:true,gbkText:buildRecordGenbankText(id==='donor'?donor:host)}}}),
        onApply:async (current,previous,feature)=>{record={...current,features:current.features.map(item=>item===previous?feature:item)};writes.push(buildRecordGenbankText(record));render()}});
      window.render=()=>{document.getElementById('primer').innerHTML=renderPrimerHoverSection(record.features[0],record.sequence,{allowPcr:true});document.getElementById('menu').innerHTML=renderPrimerAdjustButton(record.features[0],{menu:true})};
      window.reload=()=>{record=parseInputRecords(writes.at(-1)).records[0];render()};render();window.qaReady=true;
    </script></body></html>`);
  const win = new BrowserWindow({ width: 1280, height: 940, show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', event => { if (event.level >= 3) errors.push(event.message); });
  const exec = code => win.webContents.executeJavaScript(code, true);
  const click = selector => exec(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const waitFor = async code => {
    for (let i = 0; i < 100; i++) { if (await exec(code)) return; await new Promise(resolve => setTimeout(resolve, 20)); }
    throw new Error('Timed out: ' + code);
  };
  const sequenceExpression = `Array.from(document.querySelectorAll('.primer-annealing-oligo-base')).sort((a,b)=>Number(a.dataset.primerIndex)-Number(b.dataset.primerIndex)).map(node=>node.textContent).join('')`;
  const sequence = () => exec(sequenceExpression);
  const ready = () => waitFor(`document.querySelector('dialog')?.open&&document.querySelector('dialog').getAttribute('aria-busy')==='false'`);
  const resize = (side, key) => exec(`(()=>{const h=document.querySelector('[data-annealing-length-handle="${side}"]');h.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},bubbles:true}))})()`);
  try {
    await win.loadFile(fixture); await waitFor('window.qaReady');
    await click('#primer [data-sequence-primer-adjust]');
    await ready();
    assert.equal(await exec(`document.querySelectorAll('[data-primer-adjust-name],.sequence-viewer-primer-adjust-ends,[data-primer-adjust-view],[data-primer-adjust-sequence],[data-primer-adjust-note]').length`), 0, 'the removed controls and duplicate text are absent');
    assert.deepEqual(await exec('requests'), ['donor'], 'saved endpoint templates load automatically');
    await resize('5', 'ArrowLeft');
    await resize('3', 'ArrowRight');
    const expected = await exec(`donor.sequence.slice(69,94)+host.sequence.slice(90,119)`);
    assert.equal(await sequence(), expected);
    assert.equal(await exec('record.features[0].primerSequence'), await exec('original'), 'draft does not mutate the DNA');
    assert.equal(await exec(`document.querySelectorAll('[data-annealing-length-handle]').length`), 2);
    await exec(`(()=>{const h=document.querySelector('[data-annealing-length-handle="5"]');h.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))})()`);
    assert.equal(await sequence(), await exec(`donor.sequence.slice(68,94)+host.sequence.slice(90,119)`));
    const handle = await exec(`(()=>{const e=document.querySelector('[data-annealing-length-handle="5"]');e.scrollIntoView({block:'nearest',inline:'center'});const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    const beforeDrag = await sequence();
    win.webContents.sendInputEvent({ type: 'mouseDown', ...handle, button: 'left', clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseMove', x: handle.x - 45, y: handle.y });
    await waitFor(`(${sequenceExpression})!==${JSON.stringify(beforeDrag)}`);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor(`(${sequenceExpression})===${JSON.stringify(beforeDrag)}`);
    win.webContents.sendInputEvent({ type: 'mouseUp', x: handle.x - 45, y: handle.y, button: 'left', clickCount: 1 });
    assert.equal(await exec(`document.querySelector('dialog').open`), true, 'Escape cancels the drag without closing the window');
    await click('[data-primer-adjust-close]');
    assert.equal(await exec('writes.length'), 0, 'Cancel writes nothing');
    await click('#menu [data-sequence-primer-adjust]');
    await ready();
    await resize('5', 'ArrowLeft');
    await resize('3', 'ArrowRight');
    await click('[data-primer-adjust-apply]');
    await waitFor('writes.length===1');
    await exec('reload()');
    assert.equal(await exec('record.features[0].primerSequence'), expected);
    assert.deepEqual(await exec('record.features[0].segments'), [{ start: 90, end: 119 }]);
    assert.equal(await exec('record.features[0].qualifiers.primer_5_template'), 'donor');
    assert.equal(await exec('record.features[0].qualifiers.experiment'), 'keep');
    assert.match(await exec('record.features[0].description'), /25 nt 5' tail not annotated/);
    assert.doesNotMatch(await exec('record.features[0].description'), /Tm 100\.0 C/);
    await click('#primer [data-sequence-primer-adjust]');
    await ready();
    assert.equal(await sequence(), expected, 'reopening preserves the full oligo and template choices');
    const presentation = await exec(`(()=>{const card=getComputedStyle(document.querySelector('.primer-annealing-scroll')),primer=getComputedStyle(document.querySelector('.primer-annealing-outline'));return {border:card.borderTopWidth,background:card.backgroundColor,fill:primer.fill,stroke:primer.stroke}})()`);
    assert.deepEqual(presentation, { border: '0px', background: 'rgba(0, 0, 0, 0)', fill: 'none', stroke: 'none' }, 'the alignment has no card or primer highlight');
    for (const width of [1280, 1024, 800]) {
      win.setSize(width, 940);
      await new Promise(resolve => setTimeout(resolve, 60));
      const bounds = await exec(`(()=>{const e=document.querySelector('.sequence-viewer-primer-adjust-dialog'),r=e.getBoundingClientRect();return {left:r.left,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight,overflow:e.scrollWidth>e.clientWidth}})()`);
      assert.ok(bounds.left >= 0 && bounds.right <= bounds.width + 1 && bounds.bottom <= bounds.height + 1 && !bounds.overflow, JSON.stringify(bounds));
      const gap = await exec(`(()=>{const svg=document.querySelector('.primer-annealing-duplex'),base=svg.querySelector('[data-reference-strand="1"]');return svg.getBoundingClientRect().bottom-base.getBoundingClientRect().bottom})()`);
      assert.ok(gap >= 0 && gap <= 14, 'the forward duplex has no unused lower row: ' + gap);
      fs.writeFileSync(path.join(output, 'primer-adjustment-' + width + '.png'), (await win.webContents.capturePage()).toPNG());
    }
    await exec(`entryId='different'`);
    await resize('3', 'ArrowLeft');
    await click('[data-primer-adjust-apply]');
    assert.match(await exec(`document.querySelector('[data-primer-adjust-error]').textContent`), /changed/);
    assert.equal(await exec('writes.length'), 1, 'stale windows cannot write to another entry');
    await click('[data-primer-adjust-close]');
    await exec(`entryId='host';failTemplate=true;record.features[0].qualifiers.primer_3_template='missing';render()`);
    await click('#primer [data-sequence-primer-adjust]');
    await ready();
    assert.match(await exec(`document.querySelector('[data-primer-adjust-error]').textContent`), /unavailable/);
    const unavailableSequence = await sequence();
    await resize('3', 'ArrowRight');
    assert.equal(await sequence(), unavailableSequence, 'an unavailable remembered source cannot silently use the host');
    await click('[data-primer-adjust-close]');
    await exec(`(()=>{const rc=text=>[...text].reverse().map(base=>({A:'T',C:'G',G:'C',T:'A'})[base]).join('');record={...host,features:[{id:'reverse',name:'Reverse primer',type:'primer_bind',strand:-1,segments:[{start:90,end:118}],primerSequence:rc(host.sequence.slice(90,118))}]};render()})()`);
    await click('#primer [data-sequence-primer-adjust]');
    await ready();
    const reverseBounds = await exec(`(()=>{const svg=document.querySelector('.primer-annealing-duplex'),r=svg.getBoundingClientRect();return [...svg.querySelectorAll('[data-annealing-length-handle]')].map(node=>{const h=node.getBoundingClientRect();return h.top>=r.top&&h.bottom<=r.bottom})})()`);
    assert.deepEqual(reverseBounds, [true, true], 'the reverse primer retains both complete drag handles');
    assert.deepEqual(errors, []);
    console.log('Primer adjustment Electron QA passed: compact window, automatic separate templates, keyboard, drag cancel, apply/cancel, GenBank reload, template failure, stale-entry guard and three desktop widths.');
  } finally {
    win.destroy(); app.quit(); fs.rmSync(temp, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; if (process.versions.electron) require('electron').app.exit(1); });
