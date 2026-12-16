// Run: node node_modules/electron/cli.js tests/qa/agent-slash-actions-electron.cjs
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const root = path.resolve(__dirname, '../..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-slash-actions-'));
app.setPath('userData', path.join(scratch, 'profile'));
app.disableHardwareAcceleration();
let win, checks = 0;
const check = (condition, message) => { assert.ok(condition, message); checks++; };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const url = file => pathToFileURL(path.join(root, file)).href;

async function main() {
  await app.whenReady();
  const view = fs.readFileSync(path.join(root, 'ui/html/views/agent-view.html'), 'utf8').replace('class="view"', 'class="view is-active"');
  const fixture = path.join(scratch, 'view.html');
  fs.writeFileSync(fixture, `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${url('styles.css')}"><style>
    body{display:block;margin:0;height:100vh;overflow:hidden;background:var(--theme-surface)}
    #agent-view{height:100vh}.agent-session-rail{display:none!important}.agent-chat-layout{grid-template-columns:minmax(0,1fr)!important;gap:0!important}
    .agent-chat-panel{padding:0!important}.agent-review-overlay{display:none!important}
    body.qa-rail #agent-view{width:390px;margin-left:auto;border-left:1px solid var(--theme-border)}
  </style></head><body class="ui-neutral-compact theme-day" data-agent-availability="connected">${view}</body></html>`);
  win = new BrowserWindow({ width: 1280, height: 900, show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_event, details) => { if (details.level === 'error') errors.push(details.message); });
  await win.loadFile(fixture);
  const run = code => win.webContents.executeJavaScript(code, true);
  const waitFor = async code => {
    for (let i = 0; i < 100; i++) { if (await run(code)) return; await pause(20); }
    throw new Error(`Timed out: ${code}\n${errors.join('\n')}`);
  };
  await run(`(async () => {
    const { initAgentChat } = await import(${JSON.stringify(url('src/renderer/modules/agent-chat/index.js'))});
    const { AGENT_SLASH_ACTIONS } = await import(${JSON.stringify(url('src/renderer/modules/agent-chat/slash-actions.js'))});
    window.qaActionCount = AGENT_SLASH_ACTIONS.length;
    window.qaState = { settings:{ agent:{}, llm:{provider:'codex'} }, projects:[], protocols:[], notebookEntries:[], papers:[], agentChat:{messages:[]} };
    window.qaRequests = []; window.qaComplete = null;
    window.hikariApi = { agentChat: request => { qaRequests.push(request); return new Promise(resolve => qaComplete=resolve); } };
    window.qaChat = initAgentChat({ document, windowObject:window, state:qaState, persist(){}, createId:()=>crypto.randomUUID(),
      safeText:text=>String(text??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'), loadPersistentSessions:false });
    qaChat.render();
    window.qaInput = document.getElementById('agent-message-input');
    window.qaMenu = document.getElementById('agent-message-input-actions-menu');
    window.qaType = value => { qaInput.focus(); qaInput.value=value; qaInput.setSelectionRange(value.length,value.length); qaInput.dispatchEvent(new InputEvent('input',{bubbles:true})); };
    window.qaKey = (key, extras={}) => qaInput.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...extras}));
  })()`);
  check(await run('!document.querySelector(".agent-slash-action-btn")'), 'Composer has no slash toolbar button');
  await run('qaType("/")');
  check(await run('qaMenu.matches(":popover-open") && qaMenu.querySelectorAll("[role=option]").length===qaActionCount && qaActionCount===22'), 'Slash shows user-facing workflows');
  check(await run('!["clarify","scratch","image","ask-user","container","image-output"].some(id=>qaMenu.querySelector(`[data-slash-action="${id}"]`))'), 'Internal helper actions stay out of the menu');
  check(await run('qaInput.getAttribute("aria-expanded")==="true" && document.activeElement===qaInput && qaInput.getAttribute("aria-activedescendant").endsWith("protocol")'), 'Listbox keeps the textarea focused and exposes its active option');
  await run('qaKey("End")');
  check(await run('qaInput.getAttribute("aria-activedescendant").endsWith("interactive") && qaMenu.querySelector(".agent-slash-menu-options").scrollTop>0'), 'End reaches the final function and scrolls it into view');
  await run('qaKey("Home")');
  check(await run('qaInput.getAttribute("aria-activedescendant").endsWith("protocol") && qaMenu.querySelector(".agent-slash-menu-options").scrollTop===0'), 'Home returns to the first function');
  await run('qaKey("ArrowDown");qaKey("Enter")');
  check(await run('qaInput.value==="Create a plugin that " && qaMenu.hidden && qaRequests.length===0'), 'Enter selects an action without submitting');
  await run('qaType("/read-paper")');
  check(await run('qaMenu.querySelectorAll("[role=option]").length===1 && qaMenu.textContent.includes("Read a paper")'), 'Typing filters actions');
  await run('qaKey("Escape")');
  check(await run('qaMenu.hidden && qaInput.value==="/read-paper" && !qaInput.hasAttribute("aria-activedescendant")'), 'Escape dismisses without changing the draft');
  await run('qaType("/p");qaKey("Tab")');
  check(await run('qaInput.value==="Create a protocol for " && qaRequests.length===0'), 'Tab selects without sending');
  await run('qaType("/plu");qaKey("Enter",{isComposing:true})');
  check(await run('qaRequests.length===0 && qaInput.value==="/plu"'), 'IME Enter neither selects nor submits');
  await run('qaKey("Escape");qaType("/plu");qaMenu.querySelector("[data-slash-action=plugin]").click();qaType(qaInput.value+"calculates serial dilutions")');
  check(await run('qaInput.value==="Create a plugin that calculates serial dilutions" && qaRequests.length===0'), 'Mouse selection prepares an editable request without sending');
  await run('qaType("https://example.org/a/b")');
  check(await run('qaMenu.hidden'), 'URLs do not trigger the picker');
  await run('qaState.settings.agent.disabledMcpToolNames=["plugin_create"];qaType("/")');
  check(await run('!qaMenu.querySelector("[data-slash-action=plugin]")'), 'Disabled app actions are hidden');
  await run('qaType("/unknown")');
  check(await run('qaMenu.textContent.includes("No matching actions") && !qaInput.hasAttribute("aria-activedescendant")'), 'No matches has a clear accessible state');
  await run('qaType("/sample_lookup")');
  check(await run('qaMenu.querySelectorAll("[role=option]").length===0'), 'Menu search uses functions rather than internal tool names');
  await run('qaType("/");document.body.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}))');
  check(await run('qaMenu.hidden'), 'Outside click dismisses the menu');
  await run('qaState.settings.agent.disabledMcpToolNames=[];qaType("/papers antibody stability");qaKey("Enter")');
  await waitFor('qaRequests.length===1');
  check(await run('qaRequests[0].message==="Search papers about antibody stability" && qaState.agentChat.messages[0].text===qaRequests[0].message'), 'Direct command reaches real agent IPC as an explicit visible request');
  await waitFor('qaInput.disabled');
  check(await run('qaMenu.hidden'), 'Busy composer closes and disables actions');
  await run('qaComplete({ok:true,assistant_message:"Done."})');
  await waitFor('!qaInput.disabled');

  const out = path.join(root, 'artifacts', 'agent-slash-actions');
  fs.mkdirSync(out, { recursive: true });
  for (const [theme, width, rail] of [['day',1280,false],['night',1100,false],['day',1100,true]]) {
    win.setSize(width, 900);
    await run(`document.body.className='ui-neutral-compact theme-${theme}${rail ? ' qa-rail' : ''}';qaType('/');`);
    await pause(100);
    const geometry = await run(`(()=>{const r=qaMenu.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom,viewport:innerWidth,viewHeight:innerHeight,scrollWidth:qaMenu.scrollWidth,clientWidth:qaMenu.clientWidth};})()`);
    check(geometry.x>=0 && geometry.y>=0 && geometry.right<=geometry.viewport && geometry.bottom<=geometry.viewHeight && geometry.width>250 && geometry.height>100 && geometry.scrollWidth<=geometry.clientWidth, `Menu fits ${theme} ${rail?'rail':'main'} desktop viewport`);
    fs.writeFileSync(path.join(out, `${theme}-${rail?'rail':'main'}.png`), (await win.webContents.capturePage()).toPNG());
    await run('qaKey("Escape")');
  }
  await run(`(async()=>{const {i18n}=await import(${JSON.stringify(url('src/renderer/lib/i18n/index.js'))});i18n.setLocale('zh-Hans');qaType('/创建');})()`);
  check(await run('qaMenu.textContent.includes("创建插件") && qaMenu.querySelectorAll("[role=option]").length>0 && qaMenu.querySelectorAll("[role=option]").length<qaActionCount'), 'Localized labels can be searched');
  const railMarkup = fs.readFileSync(path.join(root, 'ui/html/shell/end.html'), 'utf8');
  const homeMarkup = fs.readFileSync(path.join(root, 'ui/html/views/home-view.html'), 'utf8');
  await run(`(async()=>{
    const {initAgentChat}=await import(${JSON.stringify(url('src/renderer/modules/agent-chat/index.js'))});
    const {i18n}=await import(${JSON.stringify(url('src/renderer/lib/i18n/index.js'))});i18n.setLocale('en');qaKey('Escape');
    document.body.className='ui-neutral-compact theme-day has-agent-chat-rail-expanded';document.getElementById('agent-view').hidden=true;
    const parsed=new DOMParser().parseFromString(${JSON.stringify(railMarkup)},'text/html');
    const rail=parsed.getElementById('universal-agent-chat-rail');rail.hidden=false;rail.setAttribute('aria-hidden','false');rail.dataset.state='expanded';
    rail.style.cssText='position:fixed;inset:20px 20px 20px auto;width:390px;height:auto;z-index:10';document.body.append(rail);
    const homeDoc=new DOMParser().parseFromString(${JSON.stringify(homeMarkup)},'text/html');
    const home=homeDoc.getElementById('home-agent-overlay');document.body.append(home);
    window.qaOtherChats=[];
    for(const prefix of ['agent-rail','home-agent']){
      const state={...qaState,agentChat:{messages:[]}};
      const chat=initAgentChat({document,windowObject:window,idPrefix:prefix,state,persist(){},createId:()=>crypto.randomUUID(),safeText:t=>String(t??''),loadPersistentSessions:false});chat.render();qaOtherChats.push(chat);
    }
    const railInput=document.getElementById('agent-rail-message-input');railInput.focus();railInput.value='/';railInput.dispatchEvent(new InputEvent('input',{bubbles:true}));
  })()`);
  check(await run('document.getElementById("agent-rail-message-input-actions-menu").matches(":popover-open") && document.getElementById("agent-rail-message-input-actions-menu").querySelectorAll("[role=option]").length===qaActionCount'), 'The actual side-rail composer gets every function');
  check(await run(`(()=>{const r=document.getElementById('agent-rail-message-input-actions-menu').getBoundingClientRect();return r.width>260&&r.height>100&&r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight;})()`), 'Actual rail popup has readable geometry inside the viewport');
  await pause(150);
  fs.writeFileSync(path.join(out,'actual-rail.png'),(await win.webContents.capturePage()).toPNG());
  await run(`document.getElementById('agent-rail-message-input-actions-menu').querySelector('[data-slash-action=plugin]').click()`);
  check(await run('document.getElementById("agent-rail-message-input").value==="Create a plugin that " && qaInput.value==="/创建"'), 'Rail action selection preserves the main composer draft');
  await run(`document.getElementById('universal-agent-chat-rail').hidden=true;document.getElementById('home-agent-overlay').hidden=false;const homeInput=document.getElementById('home-agent-message-input');homeInput.focus();homeInput.value='/';homeInput.dispatchEvent(new InputEvent('input',{bubbles:true}));`);
  check(await run('document.getElementById("home-agent-message-input-actions-menu").matches(":popover-open") && document.getElementById("home-agent-message-input-actions-menu").querySelectorAll("[role=option]").length===qaActionCount'), 'The actual Home conversation gets every function');
  await pause(150);
  fs.writeFileSync(path.join(out,'actual-home.png'),(await win.webContents.capturePage()).toPNG());
  await run(`document.getElementById('home-agent-message-input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));`);
  check(await run('document.getElementById("home-agent-message-input").value==="Create a protocol for " && qaRequests.length===1'), 'Home selection prepares a request without sending it');
  check(errors.length===0, errors.join('\n'));
  fs.writeFileSync(path.join(out, 'electron-report.json'), JSON.stringify({ checks, errors, surfaces: ['main composer', 'actual side-rail composer', 'actual Home conversation', '390px desktop rail geometry'], backend: 'Captured real renderer agent IPC; model response stubbed' }, null, 2));
  console.log(`Agent slash actions Electron QA passed: ${checks} checks.`);
}

main().then(() => finish(0), error => { console.error(error); return finish(1); });
function finish(code) { win?.destroy(); fs.rmSync(scratch,{recursive:true,force:true}); app.exit(code); }
