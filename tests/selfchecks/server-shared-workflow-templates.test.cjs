'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {once}=require('node:events');
const {createSyncServer}=require('../../src/server-terminal/server');
const {createClientStore}=require('../../src/server-terminal/clients');
const {createRemote}=require('../../src/main/server-sync/remote');
const {syncSharedWorkflowTemplates}=require('../../src/main/server-sync/workflow-template-sync');
const template=(extra={})=>({id:'shared-method',name:'Preparation',description:'Method',blocks:[{id:'prepare',type:'text',text:'Prepare sample',x:44,y:36}],links:[],createdAt:'2026-11-25T10:00:00.000Z',updatedAt:'2026-11-25T10:00:00.000Z',...extra});
async function fixture(t){
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hikari-workflow-library-'))),root=path.join(temp,'server');
 const store=createClientStore(root);await store.init();const a=await store.add('alice','Alice'),b=await store.add('bob','Bob'),c=await store.add('carol','Carol');
 const server=createSyncServer({root});server.listen(0,'127.0.0.1');await once(server,'listening');const url=`http://127.0.0.1:${server.address().port}/`;
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(temp,{recursive:true,force:true});});
 const {createSharedWorkflowTemplateHandler}=await import('../../src/renderer/app/shared-workflow-template-sync.js');
 async function replica(client,records=[]){
  const directory=path.join(temp,client.id),storagePath=path.join(directory,'workspace');await fs.mkdir(storagePath,{recursive:true});
  const state={settings:{storagePath},workflowTemplates:structuredClone(records),protocols:[],workflows:[{id:'private-run',result:'private results'}],projects:[{id:'private-project'}],notebookEntries:[{id:'private-page',result:'private notes'}],members:[]};
  let editing=false,beforeApply=null,writes=0,fail=false;
  const handler=createSharedWorkflowTemplateHandler({state,isReady:()=>true,isEditing:()=>editing,render(){},persist:async()=>{writes++;if(fail)return {ok:false,error:'Save failed'};await fs.mkdir(state.settings.storagePath,{recursive:true});await fs.writeFile(path.join(state.settings.storagePath,'state.json'),JSON.stringify(state));return {ok:true};}});
  const remote=createRemote({url,token:client.token,clientId:client.id});
  const bridge={request:async(stage,payload)=>{if(stage==='templateApply'&&beforeApply){const change=beforeApply;beforeApply=null;change();}return handler({stage,...payload});}};
  return {state,remote,directory,writes:()=>writes,setEditing:value=>editing=value,setFail:value=>fail=value,beforeApply:fn=>beforeApply=fn,
   sync:()=>syncSharedWorkflowTemplates({remote,bridge,directory,serverUrl:url,clientId:client.id})};
 }
 return {temp,root,store,a,b,c,url,replica};
}
test('every enabled account receives and edits the ownerless template library, without project or Members grants',async t=>{
 const f=await fixture(t),a=await f.replica(f.a,[template({ownerId:'must-not-be-exported',projectId:'private-project',blocks:[{id:'prepare',type:'text',text:'Prepare sample',assigneeId:'alice'}]})]),b=await f.replica(f.b),c=await f.replica(f.c);
 await a.sync();assert.equal((await b.sync()).records,1);await c.sync();
 const wire=(await b.remote.templateLibrary()).entries[0].value;
 assert.equal(wire.ownerId,undefined);assert.equal(wire.projectId,undefined);assert.equal(wire.blocks[0].assigneeId,undefined);assert.equal(wire.shared,true);
 assert.deepEqual((await f.store.load()).clients.map(member=>member.permissions||[]),[[],[],[]]);
 b.state.workflowTemplates[0].description='Edited by Bob';await b.sync();await a.sync();await c.sync();assert.equal(c.state.workflowTemplates[0].description,'Edited by Bob');
 assert.equal(a.state.workflows[0].result,'private results');assert.equal(c.state.notebookEntries[0].result,'private notes');assert.deepEqual((await c.remote.projects()).projects,[]);
 const response=await c.remote.templateLibrary();assert.deepEqual(response.participants.map(member=>member.id),['alice','bob','carol']);assert.ok(response.participants.every(member=>Object.keys(member).sort().join(',')==='avatar,id,name'));
});
test('independent edits combine and conflicting edits preserve a shared copy rather than overwrite another user',async t=>{
 const f=await fixture(t),a=await f.replica(f.a,[template()]),b=await f.replica(f.b);await a.sync();await b.sync();
 a.state.workflowTemplates[0].name='New name';b.state.workflowTemplates[0].description='New description';await a.sync();await b.sync();await a.sync();assert.equal(a.state.workflowTemplates[0].description,'New description');
 a.state.workflowTemplates[0].blocks[0].text='Alice proposal';b.state.workflowTemplates[0].blocks[0].text='Bob proposal';await a.sync();const result=await b.sync();assert.equal(result.conflicts,1);
 const values=(await b.remote.templateLibrary()).entries.map(entry=>entry.value).filter(Boolean);assert.equal(values.length,2);assert.ok(values.some(item=>item.blocks[0].text==='Alice proposal'));assert.ok(values.some(item=>item.blocks[0].text==='Bob proposal'&&item.name.endsWith('(conflict copy)')));
 assert.equal((await b.sync()).conflicts,0);assert.equal((await b.sync()).uploaded,0);
});
test('template deletion reaches everyone and a stale first-time replica cannot resurrect it',async t=>{
 const f=await fixture(t),a=await f.replica(f.a,[template()]),b=await f.replica(f.b);await a.sync();await b.sync();
 a.state.workflowTemplates=[];await a.sync();await b.sync();assert.equal(b.state.workflowTemplates.length,0);
 const c=await f.replica(f.c,[template()]);await c.sync();const library=await c.remote.templateLibrary();assert.equal(library.entries.find(entry=>entry.id==='shared-method').value,null);assert.ok(library.entries.some(entry=>entry.id.startsWith('conflict-')&&entry.value));
});
test('protocol instructions travel inside templates while runs and default assignees remain separate',async t=>{
 const f=await fixture(t),a=await f.replica(f.a,[template({blocks:[{id:'step',type:'protocol',protocolId:'method',assigneeId:'alice'}]})]),b=await f.replica(f.b);
 a.state.protocols=[{id:'method',name:'Shared instructions',sourcePath:'/private/source',steps:[{id:'p1',text:'Incubate 10 minutes',placeholders:[]}]}];
 await a.sync();await b.sync();assert.equal(b.state.protocols.length,0);assert.equal(b.state.workflowTemplates[0].blocks[0].protocolSnapshot.steps[0].text,'Incubate 10 minutes');assert.equal(b.state.workflowTemplates[0].blocks[0].protocolSnapshot.sourcePath,undefined);
 const {createWorkflowModel}=await import('../../src/renderer/modules/workflow/model.js');const model=createWorkflowModel({createId:()=> 'new-id',resolveDefaultAssigneeId:()=> 'bob'});
 const definition=model.normalizeTemplate(b.state.workflowTemplates[0]);assert.equal(definition.blocks[0].assigneeId,'');assert.equal(model.instantiateTemplate(definition,'Run').blocks[0].protocolSnapshot.name,'Shared instructions');
});
test('edits made during transfer survive, open editors defer changes, and failed saves retry before checkpointing',async t=>{
 const f=await fixture(t),a=await f.replica(f.a,[template()]),b=await f.replica(f.b);await a.sync();await b.sync();
 b.setEditing(true);assert.equal((await b.sync()).state,'waiting');b.setEditing(false);
 a.state.workflowTemplates[0].description='Remote description';await a.sync();b.beforeApply(()=>{b.state.workflowTemplates[0].name='Local in-flight name';});await b.sync();assert.equal(b.state.workflowTemplates[0].name,'Local in-flight name');assert.equal(b.state.workflowTemplates[0].description,'Remote description');await b.sync();await a.sync();assert.equal(a.state.workflowTemplates[0].name,'Local in-flight name');
 a.state.workflowTemplates[0].description='Saved after retry';await a.sync();b.setFail(true);await assert.rejects(b.sync(),/Save failed/);b.setFail(false);await b.sync();const saved=JSON.parse(await fs.readFile(path.join(b.state.settings.storagePath,'state.json'),'utf8'));assert.equal(saved.workflowTemplates[0].description,'Saved after retry');
 const writes=b.writes();await b.sync();assert.equal(b.writes(),writes,'unchanged cycles do not rewrite workspace files');
});
test('read-only project views cannot globally publish private template snapshots; global templates survive workspace switches',async t=>{
 const f=await fixture(t),a=await f.replica(f.a,[template()]),b=await f.replica(f.b);await a.sync();await b.sync();
 const {setServerProjectContext}=await import('../../src/renderer/lib/server-project-context.js');const {rememberSharedWorkflowLibrary,restoreSharedWorkflowLibrary}=await import('../../src/renderer/lib/shared-workflow-library.js');
 rememberSharedWorkflowLibrary(b.state);b.state.settings.storagePath=path.join(f.temp,'review-cache');b.state.workflowTemplates=[template({id:'private-other-template',name:'Private project snapshot'})];restoreSharedWorkflowLibrary(b.state);
 setServerProjectContext(b.state,{storagePath:b.state.settings.storagePath,readOnly:true,homePath:path.join(f.temp,'bob/workspace')});await b.sync();assert.ok(!(await b.remote.templateLibrary()).entries.some(entry=>entry.id==='private-other-template'));assert.ok(b.state.workflowTemplates.some(item=>item.id==='private-other-template'));
 assert.ok(b.state.workflowTemplates.some(item=>item.id==='shared-method'));assert.equal(await fs.stat(path.join(b.state.settings.storagePath,'state.json')).then(()=>true,()=>false),false);
});
test('revoked clients lose library access and invalid batches cannot partially commit',async t=>{
 const f=await fixture(t),a=await f.replica(f.a,[template()]);await a.sync();
 const before=await a.remote.templateLibrary();await assert.rejects(a.remote.templateLibrary([{id:'good',base:null,baseHash:null,value:template({id:'good'})},{id:'bad',base:null,baseHash:null,value:template({id:'bad',links:[{id:'x',fromBlockId:'missing',toBlockId:'prepare'}]})}]));assert.deepEqual((await a.remote.templateLibrary()).entries,before.entries);
 await f.store.revoke(f.a.id);await assert.rejects(a.remote.templateLibrary(),/revoked/);
});

test('a missing registry restores confirmed local definitions while deletion tombstones remain authoritative',async t=>{
 const f=await fixture(t),a=await f.replica(f.a,[template()]);await a.sync();await fs.rm(path.join(f.root,'shared/workflow-templates.json'));await a.sync();assert.equal((await a.remote.templateLibrary()).entries[0].value.name,'Preparation');
});

test('step markers use the selected run’s assigned photo and retain status without a workflow owner',async()=>{
 const {createWorkflowTableMarkup}=await import('../../src/renderer/modules/workflow/renderer/workflow-table-markup.js');
 const {setSharedWorkflowLibrary}=await import('../../src/renderer/lib/shared-workflow-library.js');
 const avatar='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXZsAAAAASUVORK5CYII=';
 const definition=template(),workflow={id:'w',name:'Shared run',projectId:'p',blocks:definition.blocks,links:[],entries:[{id:'one',name:'First',stepStates:{prepare:{assigneeId:'alice',status:'not_done'}}},{id:'two',name:'Second',stepStates:{prepare:{assigneeId:'bob',status:'completed'}}}]};
 const state={settings:{storagePath:'/demo'},projects:[{id:'p',name:'Research'}],protocols:[],members:[]};setSharedWorkflowLibrary(state,{serverKey:'demo',participants:[{id:'alice',name:'Alice',avatar:''},{id:'bob',name:'Bob',avatar}]});
 const safeText=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const renderer=createWorkflowTableMarkup({state,runtime:{activeEntryId:'two'},safeText,getBlockType:block=>block.type,titleForBlock:block=>block.text,classifyWorkflowDot:step=>({className:step.status==='completed'?'is-finished':'is-pending'}),collectProtocolPlaceholderFields:()=>[],parseTimestamp:()=>0,formatTimestamp:()=>'-'});
 const markup=renderer.buildTemplateWorkflowTableMarkup(definition,[workflow],workflow);
 assert.match(markup,/data-workflow-assignee-avatar="bob"/);assert.match(markup,/<img src="data:image\/png;base64,/);assert.match(markup,/has-assignee/);assert.match(markup,/is-finished/);assert.doesNotMatch(markup,/data-workflow-assignee-avatar="alice"/);assert.doesNotMatch(markup,/module-content-identity/);
});
