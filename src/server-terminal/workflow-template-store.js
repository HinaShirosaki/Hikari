'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { atomicJson, rootDirectory, hash } = require('./files');
function createWorkflowTemplateStore(root) {
  const directory = path.join(root, 'shared'), file = path.join(directory, 'workflow-templates.json');
  async function load() {
    await rootDirectory(root);
    try {
      await rootDirectory(directory); const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Invalid workflow template registry.');
      const saved = JSON.parse(await fs.readFile(file, 'utf8')), model = await import('./workflow-templates.mjs');
      if (saved.version !== 1) throw new Error('Invalid workflow template registry.');
      return model.templateEntries(saved.entries);
    } catch (error) { if (error.code !== 'ENOENT') throw error; return []; }
  }
  return { load, async exchange(actor, payload, members) {
    const model = await import('./workflow-templates.mjs'), merge = await import('./template-merge.mjs');
    if (payload?.protocol !== 1 || !Array.isArray(payload.changes) || payload.changes.length > model.MAX_TEMPLATES) throw new Error('Invalid workflow template changes.');
    const seen = new Set(), changes = payload.changes.map(change => {
      const value = model.templateEntries([{id:change?.id,value:change?.value}])[0].value;
      const base = model.templateEntries([{id:change.id,value:change.base}])[0].value;
      if (seen.has(change.id) || change.baseHash !== (base === null ? null : hash(merge.canonical(base)))) throw new Error('Invalid workflow template base.');
      seen.add(change.id); return {id:change.id,value,base};
    });
    const saved = await load(), entries = new Map(saved.map(entry => [entry.id,entry.value])), conflicts = [], archives = [];
    let uploaded = 0;
    for (const change of changes) {
      const current = entries.get(change.id) ?? null;
      const merged = entries.has(change.id) && current === null && change.base === null && change.value !== null
        ? {value:null,conflicts:['template']} : merge.mergeSharedProject(change.base,change.value,current);
      if (merged.conflicts.length) {
        const conflict={id:change.id,fields:merged.conflicts};
        if(change.value){const id=`conflict-${hash(merge.canonical({id:change.id,value:change.value}))}`;conflict.copyId=id;
          if(!entries.has(id)){entries.set(id,{...change.value,id,name:`${change.value.name.slice(0,300)} (conflict copy)`});uploaded++;}}
        conflicts.push(conflict);
        archives.push({id:change.id,clientId:actor.id,base:change.base,proposed:change.value,server:current,createdAt:new Date().toISOString()});
        continue;
      }
      if (!merge.same(current,merged.value) || !entries.has(change.id)) {entries.set(change.id,merged.value);uploaded++;}
    }
    if (entries.size > model.MAX_TEMPLATES) throw new Error('Shared workflow library exceeds 2,000 templates.');
    const participants = members.filter(member=>member.enabled).map(member=>({id:member.id,name:member.name,
      avatar: typeof member.avatar==='string' && member.avatar.length<22000 && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(member.avatar) ? member.avatar : ''}));
    const result = {protocol:1,entries:[...entries].map(([id,value])=>({id,value})),participants,uploaded,conflicts};
    if (Buffer.byteLength(JSON.stringify(result)) > model.MAX_TEMPLATE_BYTES) throw new Error('Shared workflow library exceeds 8 MiB.');
    if (uploaded || archives.length) {
      await fs.mkdir(directory,{recursive:true,mode:0o700});await rootDirectory(directory);
      if(archives.length){const folder=path.join(directory,'workflow-template-conflicts');await fs.mkdir(folder,{recursive:true,mode:0o700});await rootDirectory(folder);
        for(const archive of archives)await atomicJson(path.join(folder,`${hash(merge.canonical(archive))}.json`),archive);}
      if(uploaded)await atomicJson(file,{version:1,entries:result.entries});
    }
    return result;
  }};
}
module.exports={createWorkflowTemplateStore};
