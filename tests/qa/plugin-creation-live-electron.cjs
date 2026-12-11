// Opt-in live model test of the full Hikari application. Uses a separate profile
// and the existing Hikari sign-in; no agent or MCP responses are stubbed.
// HIKARI_LIVE_PLUGIN_TEST=1 node node_modules/electron/cli.js tests/qa/plugin-creation-live-electron.cjs
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

if (process.env.HIKARI_LIVE_PLUGIN_TEST !== '1') {
  console.error('Set HIKARI_LIVE_PLUGIN_TEST=1 to authorize a real agent request.');
  app.exit(1);
}
const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'artifacts', 'plugin-creation-live');
const replay = process.env.HIKARI_LIVE_PLUGIN_REPLAY === '1';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-live-plugin-'));
const runtimeHome = path.join(temp, 'codex-home');
const storage = path.join(temp, 'TestData3');
const existingHome = process.env.HIKARI_LIVE_AUTH_HOME
  || path.join(os.homedir(), 'Library/Application Support/Hikari/Config/codex-cli-home');
fs.mkdirSync(runtimeHome, { recursive: true });
fs.mkdirSync(storage, { recursive: true });
fs.mkdirSync(output, { recursive: true });
// Keep credentials out of artifacts and logs. The temporary copy is removed
// when the test exits; the user's existing runtime is never modified.
fs.copyFileSync(path.join(existingHome, 'auth.json'), path.join(runtimeHome, 'auth.json'));
fs.chmodSync(path.join(runtimeHome, 'auth.json'), 0o600);
const previousConfig = fs.readFileSync(path.join(existingHome, 'config.toml'), 'utf8');
const model = previousConfig.match(/^model\s*=\s*"([^"\n]+)"/m)?.[1] || 'gpt-6.1-sol';
const effort = previousConfig.match(/^model_reasoning_effort\s*=\s*"([^"\n]+)"/m)?.[1] || 'high';
fs.writeFileSync(path.join(runtimeHome, 'config.toml'), `model = ${JSON.stringify(model)}\nmodel_reasoning_effort = ${JSON.stringify(effort)}\n`, { mode: 0o600 });
process.env.HIKARI_APP_DATA_ROOT = path.join(temp, 'AppData');
process.env.HIKARI_CODEX_HOME = runtimeHome;
const existingCli = path.join(existingHome, 'bin', 'codex');
if (fs.existsSync(existingCli)) process.env.HIKARI_CODEX_CLI = existingCli;
app.setPath('userData', path.join(temp, 'profile'));
app.setPath('sessionData', path.join(temp, 'session'));
app.disableHardwareAcceleration();

const pluginId = 'agent-dilution-live-test';
const request = 'Create and install a local workspace plugin named "Dilution Test" with id "agent-dilution-live-test" and version 1.0.0. It should calculate a dilution using C1 × V1 = C2 × V2. Include labelled number inputs for stock concentration, target concentration and final volume, a Calculate button, and clearly labelled stock-volume and solvent-volume outputs. Use initial values 100, 10 and 1000; these should produce 100 stock and 900 solvent. Reject empty, nonpositive or nonfinite values and a target concentration greater than the stock. Use no host permissions and keep the calculation entirely in the plugin. Make it a workspace, not a Tools panel. Create the working plugin in Hikari rather than giving me code to install manually. Do not reload the app; I will reload and test it after creation.';
if (!replay) fs.writeFileSync(path.join(output, 'request.txt'), request + '\n');
const report = replay ? JSON.parse(fs.readFileSync(path.join(output, 'report.json'), 'utf8')) : { live_agent: true, full_app: true, source_root: root, model, reasoning_effort: effort,
  plugin_id: pluginId, request, checks: [], progress: [], errors: [], started_at: new Date().toISOString() };
let win;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (value, name) => { assert.ok(value, name); report.checks.push(name); };
const saveReport = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
require('../../src/main/app/start-main-app.js').startMainApp();

async function main() {
  await app.whenReady();
  for (let i = 0; i < 200 && !win; i++) {
    win = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'));
    if (!win) await pause(50);
  }
  assert(win, 'Full Hikari window did not open');
  win.webContents.on('console-message', (_event, details) => { if (details.level === 'error') report.errors.push(details.message); });
  const run = code => win.webContents.executeJavaScript(code, true);
  const waitFor = async (code, timeout = 60000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { if (await run(code)) return; await pause(200); }
    throw new Error(`Timed out: ${code}`);
  };
  await waitFor('Boolean(window.hikariApi && document.getElementById("agent-message-input"))');
  const seed = { settings: { storagePath: storage, language: 'en', appearance: { theme: 'day' },
    llm: { provider: 'codex', model, reasoningEffort: effort },
    agent: { externalSkillsEnabled: false, disabledExternalSkillNames: [], disabledMcpToolNames: [] },
    startup: { defaultViewId: 'agent-view', rememberLastView: false } } };
  await run(`localStorage.setItem('hikari_state_v1',${JSON.stringify(JSON.stringify(seed))})`);
  await win.reload();
  await waitFor('document.body.dataset.agentAvailability === "connected"', 120000);
  await waitFor('!document.getElementById("agent-send-btn").disabled && document.getElementById("agent-view").classList.contains("is-active")');
  await waitFor(`(()=>{const cover=document.getElementById('app-loading-cover');return !cover || cover.hidden || getComputedStyle(cover).display==='none';})()`, 120000);
  check(await run('Boolean(window.hikariApi.agentChat && window.hikariApi.onPluginCreationRequest)'), 'Full production preload and plugin-creation listener are available');
  const login = await run('window.hikariApi.getCodexLlmStatus()');
  report.login = { ok: login?.ok, connected: login?.connected, logged_in: login?.loggedIn, status: login?.status };
  if (!replay) {
  console.log(`Starting live plugin request with ${model} (${effort}).`);
  await run(`window.qaLiveProgress=[];window.hikariApi.onAgentProgress(p=>qaLiveProgress.push({stage:p.stage,tool_name:p.tool_name,status:p.status}));document.getElementById('agent-message-input').value=${JSON.stringify(request)};document.getElementById('agent-send-btn').click();`);
  await waitFor(`JSON.parse(localStorage.getItem('hikari_state_v1')).agentChat?.messages?.some(message=>message.role==='user')`);
  const deadline = Date.now() + 600000;
  let lastNotice = Date.now();
  while (Date.now() < deadline) {
    const done = await run(`(()=>{const s=JSON.parse(localStorage.getItem('hikari_state_v1'));return s.agentChat?.messages?.at(-1)?.role==='assistant'&&!document.getElementById('agent-send-btn').disabled;})()`);
    if (done) break;
    if (Date.now() - lastNotice > 30000) {
      report.progress = await run('qaLiveProgress'); saveReport();
      console.log('Live agent is working:', JSON.stringify(report.progress.slice(-3)));
      lastNotice = Date.now();
    }
    await pause(1000);
  }
  const result = await run(`(()=>{const s=JSON.parse(localStorage.getItem('hikari_state_v1'));return {messages:s.agentChat?.messages,plugin:s.settings?.plugins?.find(p=>p.id===${JSON.stringify(pluginId)}),busy:document.getElementById('agent-send-btn').disabled,progress:qaLiveProgress};})()`);
  report.progress = result.progress;
  report.messages = result.messages;
  report.plugin = result.plugin;
  saveReport();
  check(!result.busy, 'Live agent turn completed');
  check(Boolean(result.plugin), 'The agent created and registered the requested plugin');
  check(result.plugin.enabled && result.plugin.permissions.length === 0, 'Permission-free generated plugin is enabled');
  fs.cpSync(result.plugin.path, path.join(output, pluginId), { recursive: true });
  } else {
    // Reuse the real agent-authored source through the full application's
    // authenticated MCP host. This checks new storage behavior without another
    // model request or a mocked creation service.
    const sourceRoot = path.join(output, pluginId);
    const manifest = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'plugin.json'), 'utf8'));
    const files = fs.readdirSync(sourceRoot, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => path.relative(sourceRoot, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
      .filter(file => !['plugin.json', 'hikari.js'].includes(file))
      .map(file => ({ path: file, content: fs.readFileSync(path.join(sourceRoot, file), 'utf8') }));
    const { createAgentMcpHostToolRunner } = require('../../src/main/agent/mcp-contract/host-client.js');
    const { createAgentMcpGateway } = require('../../src/main/agent/mcp-contract/gateway.js');
    const gateway = createAgentMcpGateway({ runTool: createAgentMcpHostToolRunner({ env: process.env }) });
    const created = await gateway.callGatewayTool('plugin_create', { action: 'create', request_id: 'storage-replay', manifest, files });
    check(created.ok, JSON.stringify(created));
    const expectedPath = path.join(storage, 'Generated Plugin', pluginId);
    check(created.output.source_path === expectedPath, 'Full Hikari creation saves the folder under TestData3/Generated Plugin');
    check(fs.existsSync(path.join(expectedPath, 'plugin.json')), 'Generated source exists in the designated root');
    check(await run(`JSON.parse(localStorage.getItem('hikari_state_v1')).settings.plugins.some(p=>p.path===${JSON.stringify(expectedPath)})`), 'Real Settings registration uses the designated-root path');
    report.storage_location_check = { ok: true, root_folder: 'TestData3', relative_path: `Generated Plugin/${pluginId}`, source_path: expectedPath };
  }
  report.saved_source_path = path.join(output, pluginId);
  await run(`document.querySelector('.app-nav-btn[data-view="setting-view"]')?.click();document.querySelector('[data-settings-target="plugins"]')?.click();`);
  await pause(250);
  fs.writeFileSync(path.join(output, 'settings.png'), (await win.webContents.capturePage()).toPNG());
  await win.reload();
  await waitFor(`(()=>{const cover=document.getElementById('app-loading-cover');return !cover || cover.hidden || getComputedStyle(cover).display==='none';})()`, 120000);
  await waitFor(`Boolean(document.getElementById('plugin-${pluginId}-view')?.querySelector('iframe')?.src.startsWith('http://127.0.0.1:'))`);
  let frame;
  for (let i = 0; i < 200; i++) {
    const src = await run(`document.getElementById('plugin-${pluginId}-view').querySelector('iframe').src`);
    frame = win.webContents.mainFrame.frames.find(candidate => candidate.url.startsWith(new URL(src).origin));
    if (frame && await frame.executeJavaScript('document.readyState === "complete"')) break;
    await pause(50);
  }
  check(Boolean(frame), 'Generated plugin loads in the real sandboxed plugin host after reload');
  await run(`document.querySelector('.app-nav-btn[data-view="plugin-${pluginId}-view"]')?.click()`);
  await waitFor(`document.body.dataset.activeView === 'plugin-${pluginId}-view'`);
  report.plugin_dom = await frame.executeJavaScript(`({title:document.title,inputs:Array.from(document.querySelectorAll('input')).map(i=>({id:i.id,name:i.name,type:i.type,value:i.value})),buttons:Array.from(document.querySelectorAll('button')).map(b=>({id:b.id,text:b.textContent})),text:document.body.innerText})`);
  await frame.executeJavaScript(`Array.from(document.querySelectorAll('button')).find(b=>/calculate/i.test(b.textContent)).click()`);
  const calculation = await frame.executeJavaScript('document.body.innerText');
  report.calculation_text = calculation;
  check(/100(?:\.0+)?/.test(calculation) && /900(?:\.0+)?/.test(calculation), 'Live agent-generated calculator produces the expected 100 and 900 outputs');
  if (replay) {
    report.ui_cases = await frame.executeJavaScript(`(()=>{
      const stock=document.getElementById('stock-concentration'),target=document.getElementById('target-concentration'),volume=document.getElementById('final-volume');
      const button=Array.from(document.querySelectorAll('button')).find(b=>/calculate/i.test(b.textContent));
      const cases=[];
      for(const values of [[200,20,500],[100,100,123],['',10,1000],[100,0,1000],[100,10,-1],[10,100,1000],[100,10,'1e309']]){
        [stock,target,volume].forEach((input,i)=>{input.value=values[i];input.dispatchEvent(new Event('input',{bubbles:true}));});button.click();
        cases.push({inputs:values,stock:document.getElementById('stock-volume').textContent,solvent:document.getElementById('solvent-volume').textContent,error:document.getElementById('error').hidden?'':document.getElementById('error').textContent});
      }
      [stock,target,volume].forEach((input,i)=>{input.value=[100,10,1000][i];input.dispatchEvent(new Event('input',{bubbles:true}));});button.click();
      return cases;
    })()`);
    check(report.ui_cases[0].stock === '50' && report.ui_cases[0].solvent === '450', 'Second dilution produces 50 stock and 450 solvent');
    check(report.ui_cases[1].stock === '123' && report.ui_cases[1].solvent === '0', 'Equal concentrations correctly need zero solvent');
    for (const item of report.ui_cases.slice(2)) check(Boolean(item.error) && item.stock === '—' && item.solvent === '—', `Invalid inputs are rejected: ${JSON.stringify(item.inputs)}`);
    report.ui_replayed_without_new_model_request = true;
  }
  await pause(500);
  fs.writeFileSync(path.join(output, 'plugin.png'), (await win.webContents.capturePage()).toPNG());
  report.completed_at = new Date().toISOString();
  report.ok = true;
  delete report.failure;
  saveReport();
  console.log(`Live Hikari plugin creation passed: ${report.checks.length} checks. Artifacts: ${output}`);
}

main().then(() => finish(0), error => {
  report.ok = false; report.failure = error.stack; saveReport(); console.error(error); return finish(1);
});
function finish(code) {
  win?.destroy();
  fs.rmSync(temp, { recursive: true, force: true });
  app.exit(code);
}
