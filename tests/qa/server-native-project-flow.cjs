'use strict';
const { verifyWorkflowMembers } = require('./server-workflow-members-flow.cjs');
async function runNativeProjectReadFlow({ host, plugin, waitFor, check, store, client, remoteProjectKey, otherRemote, local, fs, path, importStorageRoot, win, artifacts, BrowserWindow }) {
  await host("qaNavigation.showView('biology-notebook-view');qaNotebook.openEntry('local-page')");
  await plugin('ServerNativeProjects.refresh()');
  await waitFor(() => host("!document.getElementById('biology-notebook-extension-rail').hidden"), 'server projects appear in native Notebook');
  check(await host(`!document.querySelector('[data-module-action="open:${remoteProjectKey}"]')`), 'Other members’ projects stay hidden until authorized');
  await store.permission(client.id,'projects:read-all',true); await plugin('ServerNativeProjects.refresh()');
  await waitFor(() => host(`document.querySelector('[data-module-action="open:${remoteProjectKey}"]')!==null`), 'authorized project appears in Notebook rail');
  check(await host("document.getElementById('biology-notebook-extension-rail').textContent.includes('Other lab member')"), 'Native Notebook groups projects by member name');
  await host(`document.querySelector('[data-module-action="open:${remoteProjectKey}"]').click()`);
  try { await waitFor(() => host("qaNotebook.getSource()?.projectId==='remote-project'&&qaState.projects[0].id==='local-project'&&document.querySelector('[data-notebook-entry-id=remote-page]')&&(document.querySelector('#biology-notebook-view .module-content-identity')?.textContent||'').includes('Other lab member')"), 'remote project streams in native Notebook'); }
  catch (error) { throw new Error(`${error.message}\n${await host("(document.querySelector('#biology-notebook-view .module-content-identity')?.textContent||'')+' '+document.getElementById('biology-notebook-extension-panel').textContent")}`); }
  await host("document.querySelector('[data-notebook-entry-id=remote-page]').click()");
  await waitFor(() => host("document.getElementById('biology-notebook-result').value==='Every saved notebook result'"), 'remote native Notebook page opens');
  check(await host("(document.querySelector('#biology-notebook-view .module-content-identity')?.textContent||'').includes('Other lab member') && document.querySelector('#biology-notebook-view .module-content-identity .module-content-avatar').textContent==='OL'"), 'Member name and avatar appear beside the real Notebook page actions');
  check(await host("!(document.querySelector('#biology-notebook-view .module-content-identity')?.textContent||'').includes('My workspace') && document.querySelector('.biology-notebook-viewer-actions [data-module-action=refresh] svg')!==null"), 'Plugin supplies an inline Refresh icon and no My workspace button');
  await waitFor(() => host("document.getElementById('biology-notebook-result').readOnly && document.getElementById('save-biology-notebook-btn').disabled"), 'read-only Notebook controls');
  check(await host("!document.querySelector('.biology-notebook-viewer-actions .module-content-identity .small-note') && !document.getElementById('biology-notebook-view').textContent.includes('Read only')"), 'Member header omits the access-status subtitle');
  check(await host("!document.getElementById('biology-notebook-export-btn').disabled"), 'Read-only viewers retain native PDF export');
  check(BrowserWindow.getAllWindows().length===1, 'Viewing a member’s project uses the existing Hikari window');
  await host("qaSetLocale('zh-Hans')");
  check(await host("(document.querySelector('#biology-notebook-view .module-content-identity')?.textContent||'').includes('Other lab member') && !document.getElementById('biology-notebook-view').textContent.includes('只读') && document.querySelector('#biology-notebook-view .module-content-identity strong').textContent==='Other lab member' && document.getElementById('biology-notebook-result').value==='Every saved notebook result'"), 'Localized native labels preserve member names and saved Notebook results');
  check(await host("document.querySelector('[data-module-action=refresh]').getAttribute('aria-label')==='刷新'"), 'Plugin Refresh icon keeps its translated accessible label');
  await host("qaSetLocale('en')");
  await host("qaNotebook.openProjectDashboard('remote-project')");
  await waitFor(() => host("document.getElementById('biology-notebook-extension-header').parentElement.id==='biology-notebook-extension-home'"),'plugin header follows native project dashboard');
  check(await host("document.querySelector('#biology-notebook-extension-header [data-module-action=refresh]')!==null"),'Native dashboard keeps the plugin Refresh control visible');
  await fs.mkdir(artifacts,{recursive:true});
  await fs.writeFile(path.join(artifacts,'projects-overview.png'),(await win.webContents.capturePage()).toPNG());
  await host("qaNotebook.openEntry('remote-page')");
  await waitFor(() => host("document.querySelector('.biology-notebook-viewer-actions [data-module-action=refresh]')!==null"),'plugin Refresh returns to page actions');
  check(true,'Native page navigation returns the plugin controls to the page row');
  const root = await host('qaState.settings.storagePath');
  check(root===local && !(await fs.stat(path.join(root,'Project/Remote/paper.pdf')).then(()=>true,()=>false)), 'Streaming keeps the local workspace and creates no remote project folder');
  check(await host("qaState.notebookEntries.every(entry=>entry.id!=='remote-page')&&qaState.papers.every(paper=>paper.id!=='remote-paper')"), 'Streamed records never enter local Notebook or Papers state');
  check((await plugin("HikariPlugin.hikari.call('serverSync.streamCache')")).files===0, 'Opening projects and pages downloads no attachment files');
  check((await importStorageRoot({storagePath:local})).statePatch.notebookEntries[0].result==='Local notebook result','Remote pages do not overwrite the private Notebook');
  check(JSON.parse(await host("localStorage.getItem('qa-state')")).settings.storagePath===local, 'A read-only view does not replace the saved startup workspace');
  check(await host("qaState.labInventory.chemicals.some(record=>record.id==='shared-methanol')"),'Viewing a member’s project preserves the global Chemicals inventory');
  check(await host("document.getElementById('biology-notebook-steps').textContent.includes('All saved protocol steps')"), 'The selected page streams its protocol instructions in the native Notebook');
  await host("qaNotebook.openProjectDashboard('remote-project');document.querySelector('[data-notebook-source-action=files]').click()");
  await waitFor(()=>host("document.querySelectorAll('.notebook-source-file').length===3"),'project file metadata loads on request');
  check((await plugin("HikariPlugin.hikari.call('serverSync.streamCache')")).files===0, 'Listing project attachments transfers metadata only');
  await host("[...document.querySelectorAll('.notebook-source-file')].find(button=>button.textContent==='result.html').click()");
  await waitFor(()=>host("document.querySelector('.notebook-source-attachment pre')?.textContent.includes('Complete remote project attachment')"),'remote text preview opens inline');
  check(await host("!window.projectInjected"), 'Remote HTML is displayed as text and cannot execute');
  await host("[...document.querySelectorAll('.notebook-source-file')].find(button=>button.textContent==='paper.pdf').click()");
  await waitFor(()=>host("document.querySelector('.notebook-source-attachment canvas')?.height>0&&document.querySelector('.notebook-source-attachment').textContent.includes('1 / 2')"),'remote PDF renders inside Notebook');
  await host("[...document.querySelectorAll('.notebook-source-attachment button')].find(button=>button.textContent==='Next page').click()");
  await waitFor(()=>host("document.querySelector('.notebook-source-attachment').textContent.includes('2 / 2')"),'streamed PDF page navigation');
  check((await plugin("HikariPlugin.hikari.call('serverSync.streamCache')")).files===2, 'Only the two explicitly opened attachments enter the cache');
  await plugin("HikariPlugin.hikari.call('serverSync.streamCache',{clear:true})");
  check((await plugin("HikariPlugin.hikari.call('serverSync.streamCache')")).files===0, 'Free up space clears attachments without deleting cloud data');
  const previousSession = await host('qaNotebook.getSource()');
  await host("document.getElementById('biology-notebook-new-experiment-btn').click()");
  await waitFor(()=>host("!qaNotebook.getSource()&&!document.getElementById('biology-notebook-experiment-dialog-overlay').hidden"),'New experiment returns to local Notebook');
  let rejected = false;
  try { await plugin(`HikariPlugin.hikari.call('serverSync.streamPage',${JSON.stringify({key:previousSession.key,revision:previousSession.revision,sessionId:previousSession.sessionId,id:'remote-page'})})`); }
  catch { rejected = true; }
  check(rejected, 'Local navigation cancels the previous remote Notebook session');
  await host("document.getElementById('biology-notebook-experiment-cancel-btn').click()");
  await plugin('ServerNativeProjects.refresh()');
  await host(`document.querySelector('[data-module-action="open:${remoteProjectKey}"]').click()`);
  await waitFor(()=>host("qaNotebook.getSource()?.projectId==='remote-project'"),'reopen online Notebook after local navigation');
  await host("qaNavigation.showView('biology-notebook-view');qaNotebook.openEntry('remote-page')");
  await fs.mkdir(artifacts,{recursive:true});
  for (const mode of ['day','night']) {
    await host(`qaState.settings.appearance.mode=${JSON.stringify(mode)};qaBridge.broadcastAppContext('appearance');qaNavigation.applyAppearanceSnapshot({mode:${JSON.stringify(mode)}})`);
    for (const width of [1024,1280]) {
      win.setSize(width,1000); await new Promise(resolve=>setTimeout(resolve,100));
      check(await host("(()=>{const toolbar=document.querySelector('.biology-notebook-viewer-actions'),member=toolbar.querySelector('.module-content-identity'),box=member.getBoundingClientRect(),avatar=member.querySelector('.module-content-avatar').getBoundingClientRect(),name=member.querySelector('strong').getBoundingClientRect(),refresh=toolbar.querySelector('[data-module-action=refresh]').getBoundingClientRect(),buttons=[...['biology-notebook-edit-protocol-btn','biology-notebook-export-btn','biology-notebook-print-btn'].map(id=>document.getElementById(id)),toolbar.querySelector('[data-module-action=refresh]')].map(button=>button.getBoundingClientRect());return box.width>0&&box.left>=0&&box.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+1&&avatar.right<=name.left&&name.right<=refresh.left&&refresh.left-name.right<=20&&Math.abs((name.top+name.bottom-avatar.top-avatar.bottom)/2)<=2.5&&document.getElementById('biology-notebook-extension-header').hidden&&buttons.every(button=>button.width>0&&Math.abs((button.top+button.bottom-avatar.top-avatar.bottom)/2)<=2.5)})()"), `Member avatar and name sit directly beside Refresh/Edit/Export/Print at ${mode} ${width}px desktop`);
    }
    await fs.writeFile(path.join(artifacts,`native-notebook-${mode}.png`),(await win.webContents.capturePage()).toPNG());
    if(mode==='day'){const rect=await host("(()=>{const box=document.querySelector('.biology-notebook-viewer-head').getBoundingClientRect();return {x:Math.floor(box.x),y:Math.floor(box.y),width:Math.floor(box.width),height:Math.ceil(box.height)}})()");await fs.writeFile(path.join(artifacts,'native-notebook-header.png'),(await win.webContents.capturePage(rect)).toPNG());}
  }
  let project = await otherRemote.project(remoteProjectKey); project.collections.notebookEntries[0].result='Fresh owner result'; await otherRemote.publishProject(project);
  await host("document.querySelector('.biology-notebook-viewer-actions [data-module-action=refresh]').click()");
  await waitFor(() => host("document.getElementById('biology-notebook-result').value==='Fresh owner result'"),'refresh updates native page and preserves selection');
  check(true,'Refreshing server projects updates the open native Notebook page');
  await store.permission(client.id,'projects:read-all',false); await plugin('ServerNativeProjects.refresh()');
  try { await waitFor(() => host(`qaState.settings.storagePath===${JSON.stringify(local)}&&!qaNotebook.getSource()`),'access loss returns to own native workspace'); }
  catch(error){throw new Error(`${error.message}\n${await host("JSON.stringify({identity:(document.querySelector('#biology-notebook-view .module-content-identity')?.textContent||''),path:qaState.settings.storagePath,dirty:qaNotebook.hasUnsavedChanges()})")}`);}
  check(await host("!document.querySelector('[data-notebook-entry-id=remote-page]')"),'Losing project access removes the other member’s Notebook pages');
  await store.permission(client.id,'projects:read-all',true); await plugin('ServerNativeProjects.refresh()');
  await host("qaNavigation.showView('plugin-server-sync-view')");
}

async function runNativeProjectSharingFlow({ host, plugin, waitFor, check, status, otherRemote, otherClient, local, fs, path, importStorageRoot, win, artifacts }) {
  await host("qaNavigation.showView('biology-notebook-view');qaNotebook.openEntry('local-page')");
  await waitFor(() => host("[...document.querySelectorAll('#biology-notebook-view [data-module-action=share]')].some(button=>button.textContent==='Share')"),'native owner sharing action');
  await host("[...document.querySelectorAll('#biology-notebook-view [data-module-action=share]')].find(button=>button.textContent==='Share').click()");
  await waitFor(() => host("document.querySelector('[data-module-field=recipients]')!==null"),'native sharing editor');
  await host(`{const input=document.querySelector('[data-module-field=recipients]');input.value=${JSON.stringify(otherClient.id)};input.dispatchEvent(new Event('input',{bubbles:true}));}`);
  await plugin('ServerNativeProjects.refresh()');
  check(await host(`document.querySelector('[data-module-field=recipients]').value===${JSON.stringify(otherClient.id)}`),'Plugin refresh preserves a sharing draft');
  await waitFor(()=>host("!document.querySelector('[data-hikari-transient-toast]') || document.querySelector('[data-hikari-transient-toast]').hidden"),'workspace confirmation finishes before sharing capture',450);
  await fs.writeFile(path.join(artifacts,'project-sharing.png'),(await win.webContents.capturePage()).toPNG());
  await host("document.querySelector('.module-content-form button[type=submit]').click()");
  await waitFor(() => host("qaState.settings.storagePath.includes('/.hikari-sync/projects/') && [...document.querySelectorAll('#biology-notebook-view [data-module-action=share]')].some(button=>button.textContent==='Share'&&!button.disabled)"),'sharing finishes opening native editable project');
  const shared = (await otherRemote.projects()).projects.find(project=>project.ownerId==='qa-computer');
  check(shared?.canEdit,'Owner initiates shared editing directly from Notebook');
  await host("qaNotebook.openEntry('local-page')");
  await waitFor(() => host("!document.getElementById('biology-notebook-result').readOnly && !document.getElementById('save-biology-notebook-btn').disabled"),'native shared page editable');
  await host("{const input=document.getElementById('biology-notebook-result');input.value='Edited together in native Notebook';input.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('save-biology-notebook-btn').click();}");
  await waitFor(() => host("qaState.notebookEntries.find(page=>page.id==='local-page')?.result==='Edited together in native Notebook' && !qaNotebook.hasUnsavedChanges()"),'shared page saved');
  await host("hikariApi.serverSync({pluginId:'server-sync',action:'sync'})");
  await waitFor(async () => (await otherRemote.project(shared.key)).collections.notebookEntries.some(page=>page.result==='Edited together in native Notebook'),'native edit reaches teammate');
  check(true,'Native Notebook edits synchronize with invited editors');
  await waitFor(async () => !(await status()).result.running,'shared sync finishes');
  let conflictBase = await otherRemote.project(shared.key);
  await host("qaNotebook.openEntry('local-page')");
  await waitFor(() => host("!document.getElementById('biology-notebook-protocol-area').hidden && !document.getElementById('save-biology-notebook-btn').disabled"),'native page ready for another edit after sync');
  await host("{const input=document.getElementById('biology-notebook-result');input.value='My native conflict proposal';input.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('save-biology-notebook-btn').click();}");
  await waitFor(() => host("qaState.notebookEntries.find(page=>page.id==='local-page')?.result==='My native conflict proposal' && !qaNotebook.hasUnsavedChanges()"),'conflicting native page saves locally');
  conflictBase.collections.notebookEntries.find(page=>page.id==='local-page').result='Other native conflict proposal';
  await otherRemote.editProject(shared.key,conflictBase,conflictBase.revision);
  await host("hikariApi.serverSync({pluginId:'server-sync',action:'sync'})");
  try { await waitFor(async () => (await status()).result.collaboration?.state==='conflict','native shared edit conflict detected'); }
  catch(error){throw new Error(`${error.message}\n${JSON.stringify((await status()).result)}`);}
  await plugin('ServerNativeProjects.refresh()');
  await waitFor(() => host("document.querySelector('[data-module-action=keepLocal]')!==null"),'conflict resolution in native Notebook header');
  await host("document.querySelector('[data-module-action=keepLocal]').click()");
  await waitFor(async () => (await otherRemote.project(shared.key)).collections.notebookEntries.some(page=>page.result==='My native conflict proposal'),'native conflict choice commits');
  await waitFor(() => host("document.querySelector('[data-module-action=keepLocal]')===null"),'resolved native conflict closes');
  check(true,'Conflicting edits are resolved in the native Notebook member header');
  let project = await otherRemote.project(shared.key);
  const templateBase=(await otherRemote.templateLibrary()).entries.find(entry=>entry.id==='native-template').value;
  const definition={...templateBase,blocks:[{id:'prepare',type:'text',text:'Prepare sample',x:44,y:36},{id:'review',type:'text',text:'Review results',x:324,y:36}],links:[{id:'prepare-review',fromBlockId:'prepare',toBlockId:'review'}]};
  const {canonical:templateCanonical}=await import('../../src/server-terminal/template-merge.mjs');
  const {hash:templateHash}=require('../../src/server-terminal/files');
  await otherRemote.templateLibrary([{id:definition.id,value:definition,base:templateBase,baseHash:templateHash(templateCanonical(templateBase))}]);
  project.collections.workflowTemplates=[definition];
  project.collections.workflows=[{id:'native-workflow',templateId:'native-template',name:'Shared batch',projectId:project.project.id,blocks:project.collections.workflowTemplates[0].blocks,links:definition.links,entries:[{id:'native-run',name:'Shared batch',stepStates:{},activeBranchRootIds:[]}]}];
  await otherRemote.editProject(shared.key,project,project.revision);
  await host("hikariApi.serverSync({pluginId:'server-sync',action:'sync'})");
  await waitFor(() => host("qaState.workflows.some(workflow=>workflow.id==='native-workflow')"),'shared workflow enters native module');
  await waitFor(async () => !(await status()).result.running,'workflow import finishes');
  await host("qaNavigation.showView('workflow-management-view');qaWorkflow.render();qaWorkflow.openProcess('native-workflow')");
  await waitFor(() => host("document.querySelector('[data-workflow-step-assignee=prepare]')!==null"),'native workflow assignee control');
  await verifyWorkflowMembers({host,plugin,waitFor,check,win,fs,path,artifacts,otherClient,status});
  await host(`{const input=document.querySelector('[data-workflow-step-assignee=prepare]');input.value=${JSON.stringify(otherClient.id)};input.dispatchEvent(new Event('change',{bubbles:true}));}`);
  await waitFor(() => host(`qaState.workflows[0].entries[0].stepStates.prepare.assigneeId===${JSON.stringify(otherClient.id)}`),'native per-run assignment saves');
  await host("document.querySelector('[data-workflow-step-status=completed]').click()");
  await host("hikariApi.serverSync({pluginId:'server-sync',action:'sync'})");
  await waitFor(async () => (await otherRemote.project(shared.key)).collections.workflows[0].entries[0].stepStates.prepare.status==='completed','native workflow result reaches server');
  check((await otherRemote.project(shared.key)).collections.workflows[0].entries[0].stepStates.prepare.assigneeId===otherClient.id,'Assignment and execution happen in the native Workflow module');
  await host("document.querySelector('[data-workflow-entry-add=native-workflow]').click()");
  await waitFor(() => host("qaState.workflows[0].entries.length===2 && document.querySelector('[data-workflow-step-assignee=prepare]').value===''"),'new native run starts without another run’s assignment');
  await fs.writeFile(path.join(artifacts,'workflow-runs.png'),(await win.webContents.capturePage()).toPNG());
  await host("{const input=document.querySelector('[data-workflow-entry-select=native-workflow]');input.value='native-run';input.dispatchEvent(new Event('change',{bubbles:true}));}");
  check(await host(`document.querySelector('[data-workflow-step-assignee=prepare]').value===${JSON.stringify(otherClient.id)}`),'Native run selection retains each run’s own assignee');
  check(await host(`document.querySelector('.workflow-stepper-node [data-workflow-assignee-avatar="${otherClient.id}"]')!==null`),'Selecting a run restores that run’s assignee avatar');
  check(await host("(()=>{const node=document.querySelector('.workflow-stepper-node.has-assignee.is-finished');return !!node&&getComputedStyle(node,'::before').content.includes('✓')&&getComputedStyle(node,'::after').content.includes('Other lab member')})()"),'Completed assigned steps keep their status badge separate from the name caption');
  await new Promise(resolve=>setTimeout(resolve,100));
  await fs.writeFile(path.join(artifacts,'native-workflow-shared.png'),(await win.webContents.capturePage()).toPNG());
  await waitFor(async () => !(await status()).result.running,'workflow save sync finishes');
  await host("qaNavigation.showView('biology-notebook-view');qaNotebook.openEntry('local-page')");
  await waitFor(()=>host("document.body.dataset.activeView==='biology-notebook-view' && !document.getElementById('biology-notebook-protocol-area').hidden"),'shared Notebook is active for capture');
  await waitFor(()=>host("!document.querySelector('[data-hikari-transient-toast]') || document.querySelector('[data-hikari-transient-toast]').hidden"),'workspace confirmation finishes before shared Notebook capture',450);
  await fs.writeFile(path.join(artifacts,'native-notebook-shared.png'),(await win.webContents.capturePage()).toPNG());
  await plugin("ServerNativeProjects.home()"); await waitFor(() => host(`qaState.settings.storagePath===${JSON.stringify(local)}`),'native return to private workspace');
  check((await importStorageRoot({storagePath:local})).statePatch.notebookEntries[0].result==='Local notebook result','The private Notebook remains unchanged after shared editing');
}
module.exports = { runNativeProjectReadFlow, runNativeProjectSharingFlow };
