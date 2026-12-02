'use strict';
async function verifyWorkflowMembers({host,plugin,waitFor,check,win,fs,path,artifacts,otherClient,status}) {
  await waitFor(()=>host("qaState.workflowTemplates.some(template=>template.id==='native-template' && template.shared===true)"),'server-wide shared template in Workflow');
  check(await host("!document.querySelector('.workflow-execution-actions .module-content-identity') && !document.querySelector('.workflow-drawer-head .module-content-identity') && document.getElementById('workflow-extension-rail').hidden"),'Workflow has shared templates with no owner profile or member groups');
  const library=await plugin("HikariPlugin.hikari.call('serverSync.templateLibrary')");
  check(library.entries.some(entry=>entry.value?.id==='native-template')&&library.entries.every(entry=>!entry.value||(!entry.value.ownerId&&!entry.value.projectId)), 'The template library API exposes ownerless definitions to connected accounts');
  check(await host("!document.querySelector('.workflow-stepper-node.has-assignee')"),'Unassigned workflow steps retain a neutral dot');
  await host(`{const input=document.querySelector('[data-workflow-step-assignee=prepare]');input.value=${JSON.stringify(otherClient.id)};input.dispatchEvent(new Event('change',{bubbles:true}));}`);
  await waitFor(()=>host(`document.querySelector('.workflow-stepper-node [data-workflow-assignee-avatar="${otherClient.id}"]')!==null`),'step dot becomes assigned member avatar');
  await host("{const input=document.querySelector('[data-workflow-step-assignee=review]');input.value='qa-computer';input.dispatchEvent(new Event('change',{bubbles:true}));}");
  check(await host("!!document.querySelector('[data-workflow-step-open=review] [data-workflow-assignee-avatar=qa-computer]')"),'Different steps show the avatars of their respective assignees');
  check(await host(`(()=>{const node=document.querySelector('.workflow-stepper-node'),avatar=node.querySelector('[data-workflow-assignee-avatar]');return avatar.dataset.workflowAssigneeAvatar===${JSON.stringify(otherClient.id)}&&avatar.textContent==='OL'&&node.title==='Other lab member'&&!!document.querySelector('.workflow-drawer-spine [data-workflow-assignee-avatar="${otherClient.id}"]')})()`),'Assigned people appear on step markers in the ledger and the right panel');
  await plugin("HikariPlugin.hikari.call('app.setModuleContent',{module:'notebook',rail:null,header:null,panel:null})");
  check(await host("document.getElementById('biology-notebook-extension-rail').hidden && !!document.querySelector('.workflow-stepper-node.has-assignee')"),'Clearing Notebook plugin content preserves Workflow step assignments');
  await plugin('ServerNativeProjects.refresh()');
  for(const mode of ['day','night']) {
    await host(`qaState.settings.appearance.mode=${JSON.stringify(mode)};qaNavigation.applyAppearanceSnapshot({mode:${JSON.stringify(mode)}})`);
    for(const width of [1024,1280]) {
      win.setSize(width,1000);await new Promise(resolve=>setTimeout(resolve,100));
      check(await host("(()=>{const marker=document.querySelector('.workflow-stepper-node.has-assignee').getBoundingClientRect(),drawer=document.querySelector('.workflow-drawer').getBoundingClientRect(),control=document.querySelector('.workflow-drawer-runs > button').getBoundingClientRect(),spine=document.querySelector('.workflow-drawer-spine .has-assignee').getBoundingClientRect(),summary=document.querySelector('.workflow-drawer-details > summary').getBoundingClientRect();return marker.width>=24&&marker.width<=28&&marker.height<control.height&&Math.abs(spine.y+spine.height/2-summary.y-summary.height/2)<=3&&marker.left>=0&&drawer.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+1})()"),`Compact assignee markers align with native controls at ${mode} ${width}px desktop`);
    }
    await waitFor(()=>host("!document.querySelector('[data-hikari-transient-toast]') || document.querySelector('[data-hikari-transient-toast]').hidden"),'workspace confirmation finishes before capture',450);
    const point=await host("(()=>{const box=document.querySelector('.workflow-stepper-node.has-assignee').getBoundingClientRect();return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)}})()");
    win.webContents.sendInputEvent({type:'mouseMove',...point});await new Promise(resolve=>setTimeout(resolve,400));
    check(await host("(()=>{const node=document.querySelector('.workflow-stepper-node.has-assignee'),style=getComputedStyle(node),caption=getComputedStyle(node,'::after'),marker=node.getBoundingClientRect();return style.transform==='none'&&style.boxShadow==='none'&&caption.content.includes('Other lab member')&&caption.visibility==='visible'&&Number(caption.opacity)===1&&caption.position==='fixed'&&parseFloat(caption.top)>=marker.bottom+5&&parseFloat(caption.top)<innerHeight-24})()"),`Native assignee hover caption is visible outside the scrolling row in ${mode}`);
    check(await host("getComputedStyle(document.querySelector('.workflow-server-assignment')).fontSize===getComputedStyle(document.querySelector('.workflow-drawer-field')).fontSize"),`Assignment labels match native result fields in ${mode}`);
    await fs.writeFile(path.join(artifacts,`native-workflow-members-${mode}.png`),(await win.webContents.capturePage()).toPNG());
    if(mode==='day') {
      const rect=await host("(()=>{const box=document.querySelector('.workflow-execution-header').getBoundingClientRect();return {x:Math.floor(box.x),y:Math.floor(box.y),width:Math.floor(box.width),height:Math.ceil(box.height)+40}})()");
      await fs.writeFile(path.join(artifacts,'native-workflow-header.png'),(await win.webContents.capturePage(rect)).toPNG());
      const preview=await host("(()=>{const header=document.querySelector('.workflow-execution-header').getBoundingClientRect(),panel=document.querySelector('.workflow-drawer-step').getBoundingClientRect();return {x:Math.floor(header.x),y:Math.floor(header.y),width:Math.floor(header.width),height:Math.min(650,Math.ceil(panel.bottom-header.y)+8)}})()");
      await fs.writeFile(path.join(artifacts,'native-workflow-members-preview.png'),(await win.webContents.capturePage(preview)).toPNG());
    }
  }
  const before=(await status()).result.lastSyncAt;
  await host("document.querySelector('.workflow-execution-actions [data-module-action=workflowRefresh]').click()");
  await waitFor(async()=>{const current=(await status()).result;return !current.running&&current.lastSyncAt!==before;},'Workflow refresh completes');
  await waitFor(()=>host("qaWorkflow.getSelection().workflowId==='native-workflow' && document.querySelector('.workflow-execution-actions [data-module-action=workflowRefresh]')?.disabled===false"),'Workflow refresh preserves selection');
  check(await host("document.body.dataset.activeView==='workflow-management-view'"),'Refreshing the shared library stays in the native Workflow module');
}
module.exports={verifyWorkflowMembers};
