'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {atomicJson,hash}=require('../../server-terminal/files');
async function syncSharedWorkflowTemplates({remote,bridge,directory,serverUrl,clientId,signal}) {
  const serverKey=hash(`${serverUrl}\0${clientId}`),captured=await bridge.request('templateCapture',{serverKey},signal);
  if(!captured?.ready || !Array.isArray(captured.templates))return {state:'waiting',reason:captured?.reason||'Open Hikari to sync workflow templates.'};
  const model=await import('../../server-terminal/workflow-templates.mjs'),merge=await import('../../server-terminal/template-merge.mjs');
  const local=new Map(captured.templates.map(value=>{const template=model.sharedTemplate(value);return [template.id,template];}));
  const file=path.join(directory,`workflow-templates-${hash(`${serverKey}\0${captured.storagePath}`)}.json`);
  let base=new Map();
  try {const saved=JSON.parse(await fs.readFile(file,'utf8'));if(saved.version!==1)throw new Error('Invalid shared workflow checkpoint.');base=new Map(model.templateEntries(saved.entries).map(entry=>[entry.id,entry.value]));}
  catch(error){if(error.code!=='ENOENT')throw error;}
  if((await remote.status()).capabilities?.sharedWorkflowTemplates!==1)throw new Error('Upgrade Server Terminal to share workflow templates.');
  const changes=[];
  if(!captured.readOnly)for(const id of new Set([...local.keys(),...base.keys()])) {
    const value=local.get(id)||null,before=base.get(id)||null;
    if(!merge.same(value,before))changes.push({id,value,base:before,baseHash:before===null?null:hash(merge.canonical(before))});
  }
  let result=await remote.templateLibrary(changes);signal?.throwIfAborted();
  if(!captured.readOnly){const present=new Set(result.entries.map(entry=>entry.id));const missing=[...local].filter(([id])=>!present.has(id)).map(([id,value])=>({id,value,base:null,baseHash:null}));
    if(missing.length)result=await remote.templateLibrary(missing);}
  const applied=await bridge.request('templateApply',{serverKey,clientId,storagePath:captured.storagePath,baseRecords:[...local.values()],entries:result.entries,conflicts:result.conflicts,participants:result.participants},signal);
  if(!applied?.applied)throw new Error(applied?.reason||'Shared workflow updates could not be saved.');
  const checkpoint=new Map(result.entries.map(entry=>[entry.id,entry.value]));
  for(const entry of model.templateEntries(applied.deferredBases||[]))checkpoint.set(entry.id,entry.value);
  await atomicJson(file,{version:1,entries:[...checkpoint].map(([id,value])=>({id,value}))});
  return {state:'synced',records:result.entries.filter(entry=>entry.value).length,uploaded:result.uploaded,conflicts:result.conflicts.length,pendingConflicts:applied.deferredBases?.length||0};
}
module.exports={syncSharedWorkflowTemplates};
