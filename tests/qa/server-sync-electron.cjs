// Real plugin origin, permission bridge, preload/IPC, sync server and desktop UI.
// Disposable folders and a test credential vault; no production data or keychain.
const { app, BrowserWindow, ipcMain, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const { registerPluginIpc } = require('../../src/main/ipc/register-plugin-ipc');
const { registerServerSyncIpc } = require('../../src/main/ipc/register-server-sync-ipc');
const { inspectPluginFolder } = require('../../src/main/lib/inspect-plugin-folder');
const { createClientStore } = require('../../src/server-terminal/clients');
const { createSyncServer } = require('../../src/server-terminal/server');
const { createRemote } = require('../../src/main/server-sync/remote');
const { syncSqliteBundleFromSnapshot, syncBundleFromSnapshot, importStorageRoot } = require('../../src/main/storage');
const { runNativeProjectReadFlow, runNativeProjectSharingFlow } = require('./server-native-project-flow.cjs');
const { verifyMemberCards } = require('./server-members-cards-flow.cjs');
const { readSqliteBundleIndex } = require('../../src/main/storage/storage-sql-read');
const { STORAGE } = require('../../src/shared/ipc/channels');
const { hash } = require('../../src/server-terminal/files');

const root = path.resolve(__dirname, '../..');
const temp = fsSync.realpathSync(fsSync.mkdtempSync(path.join(os.tmpdir(), 'hikari-server-sync-electron-')));
const artifacts = path.join(root, 'artifacts/server-sync');
app.setPath('userData', path.join(temp, 'profile'));
app.setPath('sessionData', path.join(temp, 'session'));
app.on('window-all-closed', () => {});
let win, servers, sync, server, frame, checks = 0, lastCheck = '';
const errors = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (value, description) => { assert.ok(value, description); checks++; lastCheck = description; };
const url = file => pathToFileURL(path.join(root, file)).href;
function projectPdf() {
  const content = 'BT /F1 18 Tf 30 100 Td (Project PDF preview) Tj ET';
  const second = 'BT /F1 18 Tf 30 100 Td (Project PDF second page) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 160] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 160] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    `<< /Length ${second.length} >>\nstream\n${second}\nendstream`];
  let pdf = '%PDF-1.4\n', offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length+1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

async function run() {
  await app.whenReady();
  const local = path.join(temp, 'local'); await fs.mkdir(local);
  await fs.writeFile(path.join(local, 'from-local.txt'), 'local content');
  const store = createClientStore(path.join(temp, 'server')); await store.init();
  const client = await store.add('qa-computer', 'QA computer');
  const otherClient = await store.add('qa-other', 'Other lab member');
  const remote = await store.folder(client.id);
  await fs.writeFile(path.join(remote, 'from-server.txt'), 'server content');
  server = createSyncServer({ root: path.join(temp, 'server') }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const serverUrl = `http://127.0.0.1:${server.address().port}`;
  const otherRemote = createRemote({ url: serverUrl, token: otherClient.token, clientId: otherClient.id });
  await otherRemote.templateLibrary([{id:'native-template',base:null,baseHash:null,value:{id:'native-template',name:'Shared preparation',blocks:[{id:'prepare',type:'text',text:'Prepare sample',x:44,y:36}],links:[]}}]);
  const projectText = Buffer.from('Complete remote project attachment\n<script>window.projectInjected=true</script>');
  const projectPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXZsAAAAASUVORK5CYII=', 'base64');
  const pdf = projectPdf();
  const remoteProject = { protocol: 1, workspaceId: hash('remote-workspace'), project: { id: 'remote-project', name: 'Remote research project' },
    collections: { notebookEntries: [{ id:'remote-page', notebookType:'biology',projectId:'remote-project',projectName:'Remote research project',protocolId:'remote-protocol',protocolName:'Complete protocol',result:'Every saved notebook result', references:{paperIds:['remote-paper']} }],
      protocols:[{id:'remote-protocol',name:'Complete protocol',steps:[{text:'All saved protocol steps'}]}],
      papers:[{id:'remote-paper',title:'Project paper',comments:[{text:'Full annotation'}]}],
      assays:[{id:'remote-assay',values:[[1,2],[3,4]]}],gelAnalyses:[{id:'remote-gel',bands:[1,2]}],
      sequences:[] },
    files: [{path:'Project/Remote/result.html',hash:hash(projectText),size:projectText.length},
      {path:'Project/Remote/preview.png',hash:hash(projectPng),size:projectPng.length},
      {path:'Project/Remote/paper.pdf',hash:hash(pdf),size:pdf.length}],unavailable:[] };
  await otherRemote.prepareProject(remoteProject);
  await otherRemote.uploadProjectFile(hash(projectText), projectText); await otherRemote.uploadProjectFile(hash(projectPng), projectPng);
  await otherRemote.uploadProjectFile(hash(pdf), pdf);
  const remoteProjectKey = (await otherRemote.publishProject(remoteProject)).project.key;
  await fs.mkdir(path.join(local,'Project','Local_research_project'),{recursive:true});
  await fs.writeFile(path.join(local,'Project','Local_research_project','result.txt'),'Local project file');
  const otherChemical = { id: 'shared-methanol', name: 'Shared Methanol', casNumber: '67-56-1', location: 'Stockroom', amountInStock: '2' };
  await otherRemote.chemicals([{ id: otherChemical.id, base: null, baseHash: null, value: otherChemical }]);
  const dialog = { showOpenDialog: async () => ({ canceled: false, filePaths: [local] }) };
  const vault = { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'qa',
    encryptString: text => Buffer.from(text), decryptString: bytes => bytes.toString() };
  servers = registerPluginIpc({ app, ipcMain, session, dialog, fs });
  sync = registerServerSyncIpc({ app, ipcMain, dialog, safeStorage: vault, projectRoot: temp, getMainWindow: () => win });
  ipcMain.handle(STORAGE.SYNC_SQLITE_BUNDLE, async (_event, input) => {
    assert.ok(input.snapshot.settings.storagePath === local || input.snapshot.settings.storagePath.startsWith(path.join(local, '.hikari-sync') + path.sep));
    await syncSqliteBundleFromSnapshot({ sqlitePath: path.join(input.snapshot.settings.storagePath, 'hikari-chemicals.index.sqlite'), snapshot: input.snapshot });
    return { ok: true };
  });
  ipcMain.handle(STORAGE.AUTO_SAVE, async (_event, input) => ({ ok: true, ...await syncBundleFromSnapshot({ snapshot: input.data }) }));
  ipcMain.handle(STORAGE.IMPORT_ROOT, async (_event, input) => ({ ok: true, ...await importStorageRoot({ storagePath: input.storagePath }) }));
  ipcMain.handle(STORAGE.ENSURE_DIRECTORY, async (_event, input) => { await fs.mkdir(input.path, { recursive: true }); return { ok: true, path: input.path }; });
  const plugin = await inspectPluginFolder({ fs, folderPath: process.env.HIKARI_SERVER_SYNC_PLUGIN_PATH || path.join(root, 'plugins/server-sync') });
  check(plugin.ok, 'Installable manifest validates');
  await fs.writeFile(path.join(temp, 'preload.cjs'), `
    const { contextBridge, ipcRenderer } = require('electron');
    const { createPluginApi } = require(${JSON.stringify(path.join(root, 'src/main/preload/api/plugin-api.js'))});
    const { createStorageApi } = require(${JSON.stringify(path.join(root, 'src/main/preload/api/storage-api.js'))});
    contextBridge.exposeInMainWorld('hikariApi', { ...createPluginApi(ipcRenderer), ...createStorageApi(ipcRenderer),
      listPaperFindingTasks: async () => ({ ok: true, tasks: [] }),
      syncSqliteBundle: payload => ipcRenderer.invoke(${JSON.stringify(STORAGE.SYNC_SQLITE_BUNDLE)}, payload) });
  `);
  const hostCsp = (await fs.readFile(path.join(root, 'index.html'), 'utf8')).match(/<meta http-equiv="Content-Security-Policy"[\s\S]*?>/)[0];
  const chemicalView = await fs.readFile(path.join(root, 'ui/html/views/lab-common-inventory-view.html'), 'utf8');
  const notebookView = await fs.readFile(path.join(root, 'ui/html/views/biology-notebook-view.html'), 'utf8');
  const workflowView = await fs.readFile(path.join(root, 'ui/html/views/workflow-management-view.html'), 'utf8');
  const protocolView = await fs.readFile(path.join(root, 'ui/html/views/protocol-management-view.html'), 'utf8');
  await fs.writeFile(path.join(temp, 'index.html'), `<!doctype html><html><head>${hostCsp}<link rel="stylesheet" href="${url('styles.css')}"></head>
    <body style="margin:0"><nav id="app-dock-nav"></nav><button id="app-more-btn">More</button><div id="app-more-menu" hidden></div><div class="workspace-main" style="width:100vw;height:100vh">${chemicalView}${notebookView}${workflowView}${protocolView}</div><script type="module" src="host.mjs"></script></body></html>`);
  await fs.writeFile(path.join(temp, 'host.mjs'), `
    import { installPlugins } from ${JSON.stringify(url('src/renderer/app/plugin-loader.js'))};
    import { createNavigationShell } from ${JSON.stringify(url('src/renderer/app/navigation-shell.js'))};
    import { createTopbarSearchController, buildViewAliasMap, buildSearchScopeMap } from ${JSON.stringify(url('src/renderer/app/topbar-search.js'))};
    import { createPluginBridge } from ${JSON.stringify(url('src/renderer/app/plugin-bridge.js'))};
    import { installChemicalServerSync } from ${JSON.stringify(url('src/renderer/app/chemical-server-sync.js'))};
    import { installProjectServerSync } from ${JSON.stringify(url('src/renderer/app/project-server-sync.js'))};
    import { initLabCommonInventory } from ${JSON.stringify(url('src/renderer/modules/lab-common-inventory/index.js'))};
    import { initLabNotebook } from ${JSON.stringify(url('src/renderer/modules/biology-notebook/index.js'))};
    import { i18n } from ${JSON.stringify(url('src/renderer/lib/i18n/index.js'))};
    import { translateTree } from ${JSON.stringify(url('src/renderer/lib/i18n/dom.js'))};
    import { createStorageImportController } from ${JSON.stringify(url('src/renderer/app/storage-import.js'))};
    import { normalizeStateStoragePaths } from ${JSON.stringify(url('src/renderer/modules/app-state/storage-path-normalizer.js'))};
    import { installServerProjectReadOnly } from ${JSON.stringify(url('src/renderer/app/server-project-readonly.js'))};
    import { maySaveServerProject, isServerProjectTemporary } from ${JSON.stringify(url('src/renderer/lib/server-project-context.js'))};
    import { initWorkflowManagement } from ${JSON.stringify(url('src/renderer/modules/workflow/index.js'))};
    import { initProtocolManagement } from ${JSON.stringify(url('src/renderer/modules/protocol/index.js'))};
    import { defaultState } from ${JSON.stringify(url('src/renderer/modules/app-state/index.js'))};
    import { safeText } from ${JSON.stringify(url('src/renderer/lib/app-utils.js'))};
    window.qaState = {...structuredClone(defaultState),settings:{...structuredClone(defaultState.settings),plugins:[${JSON.stringify({ ...plugin, enabled: true })}], appearance:{mode:'day'},
      storagePath:${JSON.stringify(local)}, inventoryLocations:['Stockroom'], personalInfo:{}}, samples:[], members:[], messages:[],
      projects:[{id:'local-project',name:'Local research project'}],protocols:[{id:'local-protocol',name:'Local method',steps:[]}],
      notebookEntries:[{id:'local-page',notebookType:'biology',projectId:'local-project',projectName:'Local research project',protocolId:'local-protocol',protocolName:'Local method',result:'Local notebook result'}],
      labInventory:{chemicals:[{id:'local-ethanol',name:'Local Ethanol',casNumber:'64-17-5',location:'Stockroom',amountInStock:'5'}],
        blocks:[],lastLocationNumber:0,locationCodeMap:{},locationCodeNextByLocation:{}}};
    const persist = async () => { if(!maySaveServerProject(qaState))return {ok:false,error:'This server project is read only.'};if(!isServerProjectTemporary(qaState))localStorage.setItem('qa-state',JSON.stringify(qaState)); return hikariApi.autoSaveDataFile(qaState); };
    const importer=createStorageImportController({state:qaState,persist,persistState:value=>{if(!isServerProjectTemporary(qaState))localStorage.setItem('qa-state',JSON.stringify(value));},normalizeStateStoragePaths,windowObject:window});
    let nextChemical = 0;
    window.qaInventory = initLabCommonInventory({state:qaState,persist,createId:()=> 'qa-chemical-'+(++nextChemical),safeText});
    qaInventory.renderAll();
    window.qaNotebook=initLabNotebook({state:qaState,persist,createId:()=>crypto.randomUUID(),safeText});
    window.qaWorkflow=initWorkflowManagement({state:qaState,persist,createId:()=>crypto.randomUUID(),safeText,onOpenNotebookEntry:id=>{qaNavigation.showView('biology-notebook-view');qaNotebook.openEntry(id);}});
    window.qaProtocols=initProtocolManagement({state:qaState,persist,createId:()=>crypto.randomUUID(),safeText,onProtocolsChanged(){}});
    const renderNotebook=()=>{qaNotebook.renderProjectOptions();qaNotebook.renderProtocolOptions();qaNotebook.renderEntries();qaWorkflow.render();qaProtocols.renderList();};
    renderNotebook();
    installChemicalServerSync({state:qaState,api:hikariApi,isReady:()=>true,persist,render:()=>qaInventory.renderAll(),
      isEditing:()=>!document.getElementById('chemical-dialog-overlay').hidden});
    installProjectServerSync({state:qaState,api:hikariApi,isReady:()=>true,persist,render:renderNotebook,
      isEditing:()=>qaNotebook.hasUnsavedChanges(),flushPendingSaves:()=>persist(),windowObject:window,documentObject:document,
      openWorkspace:async(next,initialize)=>{
        if(initialize){importer.refreshWorkspaceForStorageRoot(next);await initialize();}
        else {const result=await importer.runStorageRootImport(next,{resetWorkspace:true,persistMergedState:true});if(!result.ok)throw new Error(result.error);}
      }});
    window.qaBridge = createPluginBridge({state:qaState, windowObject:window, api:hikariApi,getModules:()=>({biologyNotebook:qaNotebook,workflowManagement:qaWorkflow,protocol:qaProtocols}),showView:id=>qaNavigation.showView(id)});
    window.qaApps=[];
    installPlugins({state:qaState, documentObject:document, appRegistry:qaApps, bridge:qaBridge, api:hikariApi});
    window.qaNavigation=createNavigationShell({VIEWS:{HOME:'lab-common-inventory-view',AGENT:'agent-view',SEQUENCE_VIEWER:'sequence-viewer-view'},
      TITLES:{},APP_DOCK_ORDER:[],APP_REGISTRY:qaApps,moduleRuntime:{renderView(){}},sharedLeftRailRuntime:{ensureHandles(){},syncWidth(){}},
      executeTopbarSearch(){},documentObject:document,windowObject:window});
    qaNavigation.initNavigation();qaNavigation.showView('plugin-server-sync-view');
    window.qaSearch=createTopbarSearchController({state:qaState,VIEWS:{},TITLES:{},apps:qaApps,
      globalViewAliases:buildViewAliasMap({apps:qaApps}),searchScopeTargets:buildSearchScopeMap({apps:qaApps}),
      showView:qaNavigation.showView,getActiveViewId:qaNavigation.getActiveViewId,setSearchInputValue(){},topbarSearchInput:null,windowObject:window});
    installServerProjectReadOnly({state:qaState,documentObject:document,windowObject:window});
    window.qaSetLocale=locale=>{i18n.setLocale(locale);translateTree(document);};
    window.qaReady = true;
  `);
  win = new BrowserWindow({ width: 1280, height: 1000, show: false, webPreferences: {
    contextIsolation: true, nodeIntegration: false, sandbox: false, preload: path.join(temp, 'preload.cjs')
  } });
  win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(`${event.message} (${event.sourceId}:${event.lineNumber})`); });
  await win.loadFile(path.join(temp, 'index.html'));
  await win.webContents.executeJavaScript("addEventListener('error',event=>console.error(event.error?.stack||event.message))");
  async function waitFor(predicate, description, attempts = 250) {
    for (let index = 0; index < attempts; index++) {
      try { if (await predicate()) return; } catch {}
      await pause(20);
    }
    throw new Error(`Timeout: ${description}\n${errors.join('\n')}`);
  }
  await waitFor(async () => {
    frame = win.webContents.mainFrame.frames.find(item => item.url.startsWith('http://127.0.0.1:'));
    return frame && frame.executeJavaScript("document.getElementById('state')?.textContent === 'Disconnected'");
  }, 'plugin starts');
  const evaluate = code => frame.executeJavaScript(code, true);
  const click = (id, target = evaluate) => target(`document.getElementById(${JSON.stringify(id)}).click()`);
  const set = (id, value, target = evaluate) => target(`{
    const input=document.getElementById(${JSON.stringify(id)}); input.value=${JSON.stringify(value)};
    input.dispatchEvent(new Event('input',{bubbles:true})); input.dispatchEvent(new Event('change',{bubbles:true}));
  }`);
  check(await evaluate("typeof window.hikariApi === 'undefined'"), 'Plugin cannot access preload directly');
  check(await evaluate("(()=>{try{parent.document.body;return false}catch{return true}})()"), 'Plugin document is isolated from the host');
  await set('server-url', serverUrl); await set('client-id', client.id); await set('client-token', client.token);
  await click('choose-folder');
  await waitFor(() => evaluate(`document.getElementById('local-folder').textContent === ${JSON.stringify(local)}`), 'native folder grant');
  await set('interval-unit', '1'); await set('interval', '30');
  await click('connect');
  await waitFor(() => evaluate("document.getElementById('state').textContent === 'Connected' && document.getElementById('last-sync').textContent !== '—'"), 'first sync');
  check(await fs.readFile(path.join(local, 'from-server.txt'), 'utf8') === 'server content', 'UI connection downloads server files');
  check(await fs.readFile(path.join(remote, 'from-local.txt'), 'utf8') === 'local content', 'UI connection uploads local files');
  check(await evaluate("document.getElementById('client-token').value === ''"), 'Token input clears after secure save');
  const status = () => win.webContents.executeJavaScript("hikariApi.serverSync({pluginId:'server-sync',action:'status'})");
  const host = code => win.webContents.executeJavaScript(code, true);
  check(await host("!document.querySelector('[data-app-id=plugin-server-sync-members]') && !document.querySelector('#plugin-server-sync-members-view iframe')"), 'Unauthorized accounts have no Members navigation entry or loaded module');
  check(await host("qaSearch.getSearchSuggestions('Members').length===0"), 'Unauthorized Members is absent from module search');
  await store.permission(client.id, 'members:manage', true);
  let membersFrame;
  const memberEvaluate = code => membersFrame.executeJavaScript(code, true);
  await waitFor(async () => {
    membersFrame=win.webContents.mainFrame.frames.find(item=>item.url.endsWith('/members.html'));
    return membersFrame && await memberEvaluate("!document.getElementById('members-module').hidden && document.querySelectorAll('.member-card').length===2");
  }, 'authorized Members module appears', 750);
  await host("{const button=document.querySelector('[data-app-id=plugin-server-sync-members]');if(button.closest('#app-more-menu'))document.getElementById('app-more-btn').click();button.click();}");
  check(await host("document.body.dataset.activeView==='plugin-server-sync-members-view' && !document.getElementById('plugin-server-sync-view').classList.contains('is-active')"), 'Members opens as its own Hikari module from navigation');
  check(await host("qaSearch.getSearchSuggestions('Members').some(item=>item.target.viewId==='plugin-server-sync-members-view')"), 'Authorized Members is available through module search');
  check(await memberEvaluate(`document.querySelector('[data-id="${client.id}"] [data-action="memberRevoke"]').disabled`), 'The current account cannot revoke itself');
  await set('member-id', 'qa-created', memberEvaluate); await set('member-name', 'Created through Members', memberEvaluate); await click('save-member', memberEvaluate);
  await waitFor(() => memberEvaluate("!document.getElementById('member-credential').hidden && document.querySelector('[data-id=qa-created]')!==null"), 'account created inside plugin');
  const issued = await memberEvaluate("document.getElementById('member-issued-token').value");
  check((await store.authenticate(issued))?.id === 'qa-created', 'The plugin issues a working one-time credential');
  check(await memberEvaluate("!document.getElementById('member-list').textContent.includes(document.getElementById('member-issued-token').value)"), 'Member lists never contain issued tokens');
  await memberEvaluate("document.querySelector('[data-id=qa-created] [data-action=edit]').click()");
  await set('member-name', '<b>Edited member</b>', memberEvaluate);
  await memberEvaluate("document.getElementById('member-project-access').click()"); await click('save-member', memberEvaluate);
  await waitFor(async () => (await store.load()).clients.find(member=>member.id==='qa-created')?.permissions?.includes('projects:read-all'), 'member project access saved');
  check(await memberEvaluate("document.querySelector('[data-id=qa-created] h3').textContent==='<b>Edited member</b>' && !document.querySelector('[data-id=qa-created] h3 b')"), 'Member names render safely as text');
  await memberEvaluate("document.querySelector('[data-id=qa-created] [data-action=edit]').click()");
  await set('member-name', 'Avery Chen', memberEvaluate); await click('save-member', memberEvaluate);
  await waitFor(() => memberEvaluate("document.querySelector('[data-id=qa-created] h3').textContent==='Avery Chen'"), 'edited name refreshes its card');
  await memberEvaluate("document.querySelector('[data-id=qa-created] [data-action=memberRotateToken]').click()");
  await waitFor(() => memberEvaluate(`document.getElementById('member-issued-token').value!=='' && document.getElementById('member-issued-token').value!==${JSON.stringify(issued)}`), 'rotated token appears');
  check(await store.authenticate(issued) === null, 'Rotating a token invalidates the previous credential');
  const newToken = await memberEvaluate("document.getElementById('member-issued-token').value");
  await fs.writeFile(path.join(await store.folder('qa-created'), 'keep.txt'), 'Retained data');
  await memberEvaluate("document.querySelector('[data-id=qa-created] [data-action=memberRevoke]').click()");
  await waitFor(() => memberEvaluate("document.querySelector('[data-id=qa-created]').textContent.includes('Revoked')"), 'member access revoked');
  check(await store.authenticate(newToken) === null && await fs.readFile(path.join(await store.folder('qa-created'), 'keep.txt'), 'utf8') === 'Retained data', 'Revoking access retains the account files');
  check(await memberEvaluate("document.getElementById('member-issued-token').value===''"), 'An issued credential clears on the next member operation');
  await host("qaNavigation.showView('plugin-server-sync-view')");
  check((await status()).result.projects.count === 1, 'Saved local projects publish on the same sync cycle');
  await runNativeProjectReadFlow({ host, plugin:evaluate, waitFor, check, store, client, remoteProjectKey, otherRemote, local, fs, path, importStorageRoot, win, artifacts, status, BrowserWindow });
  check((await status()).result.chemicals.records === 2, 'Worker syncs shared inventory alongside files');
  check(await host("qaState.labInventory.chemicals.some(record=>record.id==='shared-methanol') && document.getElementById('chemical-list').textContent.includes('Shared Methanol')"), 'Shared Chemicals updates real inventory state and rendered list');
  check((await readSqliteBundleIndex(path.join(local, 'hikari-chemicals.index.sqlite'))).inventoryChemicals.length === 2, 'Shared records persist in the real SQLite bundle');
  check((await otherRemote.chemicals([])).entries.some(entry => entry.id === 'local-ethanol' && entry.value), 'Another client receives the local chemical');
  await host(`document.getElementById('chemical-open-add-btn').click();
    document.getElementById('chemical-name').value='Form Added Acetone';
    document.getElementById('chemical-cas').value='67-64-1';
    document.getElementById('chemical-location').value='Stockroom';
    document.getElementById('chemical-form').requestSubmit();`);
  await click('sync-now');
  await waitFor(async () => (await otherRemote.chemicals([])).entries.some(entry => entry.value?.name === 'Form Added Acetone'), 'chemical created through form reaches other client');
  check(true, 'Chemical creation through the actual form reaches another user');
  await waitFor(async () => !(await status()).result.running, 'chemical form sync finishes');
  const sharedSnapshot = await otherRemote.chemicals([]);
  const baseChemical = sharedSnapshot.entries.find(entry => entry.id === 'shared-methanol').value;
  const { canonical } = await import('../../src/server-terminal/chemical-records.mjs');
  await otherRemote.chemicals([{id:baseChemical.id,base:baseChemical,baseHash:hash(canonical(baseChemical)),value:null}]);
  await host("document.getElementById('chemical-open-add-btn').click();document.getElementById('chemical-name').value='Unsubmitted draft';");
  await win.webContents.executeJavaScript("hikariApi.serverSync({pluginId:'server-sync',action:'sync'})");
  await waitFor(async () => !(await status()).result.running, 'editor deferral');
  check(await host("document.getElementById('chemical-name').value==='Unsubmitted draft' && qaState.labInventory.chemicals.some(record=>record.id==='shared-methanol')"), 'Open chemical draft defers shared changes without losing form data');
  await host("document.getElementById('chemical-cancel-btn').click()");
  await win.webContents.executeJavaScript("hikariApi.serverSync({pluginId:'server-sync',action:'sync'})");
  await waitFor(() => host("!qaState.labInventory.chemicals.some(record=>record.id==='shared-methanol')"), 'remote chemical deletion');
  check(await host("!document.getElementById('chemical-list').textContent.includes('Shared Methanol')"), 'Another user’s chemical deletion updates the live list');
  await waitFor(async () => !(await status()).result.running, 'shared deletion finishes');
  await waitFor(() => evaluate("!document.getElementById('sync-now').disabled"), 'plugin actions refresh');
  check((await status()).result.settings.intervalSeconds === 30, 'Seconds selection reaches the main-process timer');
  check(!(await evaluate("JSON.stringify(document.body.textContent)")).includes(client.token), 'Saved token is never rendered');
  await click('toggle');
  await waitFor(() => evaluate("document.getElementById('state').textContent === 'Paused'"), 'pause control');
  check((await status()).result.nextSyncAt === null, 'Pause clears next run');
  await fs.writeFile(path.join(local, 'manual.txt'), 'manual sync'); await click('sync-now');
  await waitFor(async () => { try { return await fs.readFile(path.join(remote, 'manual.txt'), 'utf8') === 'manual sync'; } catch { return false; } }, 'manual sync while paused');
  await win.webContents.executeJavaScript(`hikariApi.serverSync({pluginId:'server-sync',action:'configure',params:{url:${JSON.stringify(serverUrl)},clientId:${JSON.stringify(client.id)},token:'',localFolder:${JSON.stringify(local)},intervalSeconds:604799}})`);
  await waitFor(() => evaluate("document.getElementById('interval').value === '604799'"), 'saved long seconds interval');
  check(await evaluate("document.getElementById('interval').max === '604800' && document.getElementById('interval').checkValidity()"), 'Restored seconds intervals retain the full range');
  await set('interval-unit', '3600'); await set('interval', '2'); await click('connect');
  await waitFor(async () => (await status()).result.settings.intervalSeconds === 7200, 'hours selection');
  check((await status()).result.settings.intervalSeconds === 7200, 'Hours selection saves a user-defined period');
  await waitFor(async () => !(await status()).result.running, 'sync completes');
  await waitFor(() => evaluate("document.getElementById('state').textContent === 'Connected' && document.getElementById('next-sync').textContent !== '—'"), 'completed status is rendered');
  await fs.mkdir(artifacts, { recursive: true });
  await host("qaNavigation.showView('plugin-server-sync-view')");
  await evaluate('scrollTo(0,0)');
  await waitFor(()=>host("!document.querySelector('[data-hikari-transient-toast]') || document.querySelector('[data-hikari-transient-toast]').hidden"),'workspace confirmation finishes before plugin captures',450);
  for (const mode of ['day', 'white', 'night']) {
    await win.webContents.executeJavaScript(`qaState.settings.appearance.mode=${JSON.stringify(mode)};qaBridge.broadcastAppContext('appearance')`);
    await waitFor(() => evaluate(`document.documentElement.dataset.theme===${JSON.stringify(mode)}`), `theme ${mode}`);
    for (const width of [1280, 1024]) {
      win.setSize(width, 1000); await pause(80);
      const geometry = await evaluate(`({width:innerWidth, scroll:document.documentElement.scrollWidth,
        controls:[...document.querySelectorAll('input,select,button')].filter(e=>!e.hidden&&e.getBoundingClientRect().width>0).every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})})`);
      check(geometry.scroll <= geometry.width && geometry.controls, `${mode} ${width}px: controls fit desktop width`);
    }
    win.setSize(1280, 1000); await pause(80);
    await fs.writeFile(path.join(artifacts, `plugin-${mode}.png`), (await win.webContents.capturePage()).toPNG());
  }
  await verifyMemberCards({ host, memberEvaluate, waitFor, check, win, fs, path, artifacts });
  await store.permission(client.id, 'members:manage', false);
  await waitFor(() => host("!document.querySelector('[data-app-id=plugin-server-sync-members]') && !document.querySelector('#plugin-server-sync-members-view iframe')"), 'revoked management permission removes Members', 750);
  check(await host("document.body.dataset.activeView==='plugin-server-sync-view'"), 'Losing authorization unloads Members and returns to Server Sync');
  check(await host("qaSearch.getSearchSuggestions('Members').length===0 && (qaNavigation.showView('plugin-server-sync-members-view'),document.body.dataset.activeView==='plugin-server-sync-view')"), 'Revoked Members cannot be reopened by search or a direct view request');
  await runNativeProjectSharingFlow({ host, plugin:evaluate, waitFor, check, status, otherRemote, otherClient, local, fs, path, importStorageRoot, win, artifacts });
  await host("qaNavigation.showView('plugin-server-sync-view')");
  await click('disconnect');
  await waitFor(() => evaluate("document.getElementById('state').textContent === 'Disconnected'"), 'disconnect');
  check((await status()).result.configured === false, 'Disconnect removes saved connection');
  check(await fs.readFile(path.join(local, 'from-server.txt'), 'utf8') === 'server content', 'Disconnect retains local files');
  check(errors.length === 0, `No renderer errors: ${errors.join('\n')}`);
  console.log(`server-sync-electron: ${checks} checks passed; screenshots: ${artifacts}`);
}

const timeout = setTimeout(() => { console.error('server-sync-electron timed out'); app.exit(1); }, 90000);
run().then(() => 0, async error => {
  console.error(error); console.error(`Last check: ${lastCheck}\n${errors.join('\n')}`);
  if(win&&!win.isDestroyed())console.error(await win.webContents.executeJavaScript("hikariApi.serverSync({pluginId:'server-sync',action:'status'}).then(value=>JSON.stringify(value.result))").catch(()=>''));
  if (win && !win.isDestroyed()) console.error(await win.webContents.executeJavaScript("JSON.stringify({view:document.body.dataset.activeView,path:window.qaState?.settings.storagePath,identity:document.getElementById('biology-notebook-extension-header')?.textContent,dirty:window.qaNotebook?.hasUnsavedChanges()})").catch(() => 'Could not inspect failed fixture.'));
  return 1;
}).then(async code => {
  clearTimeout(timeout); sync?.stop(); win?.destroy();
  await servers?.closeAll();
  server?.closeAllConnections(); if (server?.listening) await new Promise(resolve => server.close(resolve));
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {}); app.exit(code);
});
