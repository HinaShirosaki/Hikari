import { sharedTemplate, templateEntries } from '../../server-terminal/workflow-templates.mjs';
import { mergeSharedProject, same } from '../../server-terminal/template-merge.mjs';
import { getServerProjectContext } from '../lib/server-project-context.js';
import { getSharedWorkflowLibrary, setSharedWorkflowLibrary } from '../lib/shared-workflow-library.js';

// Only template definitions cross this API. Runs, results, project access and
// Notebook records retain their existing workspace boundaries.
export function createSharedWorkflowTemplateHandler({state,isReady,isEditing,persist,render}) {
  let needsSave=false;
  function capture(serverKey) {
    const readOnly = getServerProjectContext(state)?.readOnly === true;
    return (state.workflowTemplates||[]).filter(template=>
      (!readOnly || template.sharedServerKey===serverKey) && (!template.sharedServerKey || template.sharedServerKey===serverKey))
      .map(template=>sharedTemplate(template,state.protocols));
  }
  return async request => {
    const storagePath=state.settings?.storagePath;
    if(!isReady() || !storagePath || getServerProjectContext(state)?.applying || isEditing())return {ready:false,applied:false,reason:'Finish editing to sync shared workflow templates.'};
    if(request.stage==='templateCapture')return {ready:true,storagePath,readOnly:getServerProjectContext(state)?.readOnly===true,templates:capture(request.serverKey)};
    if(request.stage!=='templateApply'||request.storagePath!==storagePath)throw new Error('Workflow workspace changed during sync.');
    const base=new Map(templateEntries(request.baseRecords.map(value=>({id:value.id,value}))).map(entry=>[entry.id,entry.value]));
    const here=new Map(capture(request.serverKey).map(value=>[value.id,value]));
    const there=new Map(templateEntries(request.entries).map(entry=>[entry.id,entry.value]));
    const deferredBases=[],records=[];
    for(const id of new Set([...base.keys(),...here.keys(),...there.keys()])) {
      const before=base.get(id)||null,current=here.get(id)||null,remote=there.get(id)||null;
      const merged=mergeSharedProject(before,current,remote,'local');
      if(merged.conflicts.length)deferredBases.push({id,value:before});
      const value=merged.value;
      if(value)records.push({...sharedTemplate(value),sharedServerKey:request.serverKey,projectId:''});
    }
    const scoped=new Set([...base.keys(),...here.keys(),...there.keys()]);
    const retained=(state.workflowTemplates||[]).filter(template=>(template.sharedServerKey&&template.sharedServerKey!==request.serverKey) || (getServerProjectContext(state)?.readOnly&&!scoped.has(template.id)&&!template.sharedServerKey));
    const next=[...retained,...records],changed=!same(state.workflowTemplates,next);
    state.workflowTemplates=next;
    const peopleChanged=!same(getSharedWorkflowLibrary(state)?.participants||[],request.participants);
    setSharedWorkflowLibrary(state,{serverKey:request.serverKey,clientId:request.clientId,participants:request.participants,
      entries:[...scoped].map(id=>({id,value:records.find(record=>record.id===id)||null}))});
    if(changed)needsSave=true;
    if(needsSave && !getServerProjectContext(state)?.readOnly) {
      const saved=await persist({owner:'',external:true});if(saved?.ok===false)throw new Error(saved.error||'Could not save shared workflow templates.');needsSave=false;
    }
    if(state.settings.storagePath!==storagePath)throw new Error('Workflow workspace changed while saving.');
    if(changed||peopleChanged)render();
    return {applied:true,deferredBases};
  };
}
