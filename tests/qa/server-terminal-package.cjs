// Validate an independently installed archive; no source server/host imports.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { once } = require('node:events');
const { execFileSync, spawn } = require('node:child_process');
const { createHash } = require('node:crypto');

async function run() {
  const installed = path.resolve(process.argv[2] || '');
  assert.equal(JSON.parse(await fs.readFile(path.join(installed, 'package.json'))).name, '@hikari/server-terminal');
  const cli = path.join(installed, 'cli.js'), root = await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-server-package-'));
  let server;
  try {
    const command = (...args) => execFileSync(process.execPath, [cli, ...args, '--root', root], { encoding: 'utf8' });
    command('init');
    const owner = JSON.parse(command('client', 'add', 'owner')), editor = JSON.parse(command('client', 'add', 'editor'));
    const probe = net.createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
    const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
    server = spawn(process.execPath, [cli, 'serve', '--root', root, '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; server.stdout.on('data', bytes => { output += bytes; });
    for (let attempt = 0; !output.includes('Hikari sync listening') && attempt < 100; attempt++) {
      if (server.exitCode !== null) throw new Error('Installed server CLI exited before listening.');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(output.includes('Hikari sync listening'), 'Installed CLI starts its server');
    async function request(actor, route, payload, expected = 200) {
      const response = await fetch(`http://127.0.0.1:${port}/${route}`, { method: payload ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${actor.token}`, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
        ...(payload ? { body: JSON.stringify(payload) } : {}), signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, expected, `${route} status`); return response.json();
    }
    assert.equal((await request(owner, 'v1/status')).capabilities.workflowCollaboration, 1);
    assert.equal((await request(owner,'v1/status')).capabilities.sharedWorkflowTemplates,1);
    assert.equal((await request(owner,'v1/status')).capabilities.notebookStreaming,1);
    await request(owner,'v1/workflow-templates/sync',{protocol:1,changes:[{id:'common-template',base:null,baseHash:null,value:{id:'common-template',name:'Shared method',blocks:[{id:'s',type:'text',text:'Prepare sample'}],links:[]}}]});
    const templates=await request(editor,'v1/workflow-templates/sync',{protocol:1,changes:[]});
    assert.equal(templates.entries[0].value.id,'common-template');assert.equal(templates.entries[0].value.ownerId,undefined);
    const publication = { protocol: 1, workspaceId: createHash('sha256').update('standalone').digest('hex'), project: { id: 'project', name: 'Standalone project' },
      collections: { workflows: [{ id: 'flow', projectId: 'project', name: 'Standalone workflow',
        blocks: [{ id: 'step', type: 'text', text: 'Prepare sample' }], links: [], entries: [] }], protocols: [], notebookEntries: [] }, files: [], unavailable: [] };
    const key = (await request(owner, 'v1/projects/publish', publication)).project.key;
    const sharing = await request(owner, `v1/projects/sharing?key=${key}`);
    await request(owner, 'v1/projects/sharing', { key, revision: sharing.revision, members: ['editor'] });
    const base = { projectKey: key, workflowId: 'flow' };
    let view = await request(editor, `v1/workflows/view?projectKey=${key}&workflowId=flow`);
    view = await request(owner, 'v1/workflows/change', { ...base, action: 'startRun', name: 'Archive run', structureRevision: view.structureRevision });
    const runId = view.changedRunId;
    view = await request(editor, 'v1/workflows/change', { ...base, action: 'claim', runId, blockId: 'step', revision: view.runs[0].steps[0].revision });
    const edit = { ...base, action: 'updateStep', runId, blockId: 'step', revision: view.runs[0].steps[0].revision, status: 'completed', result: 'Installed package result' };
    view = await request(editor, 'v1/workflows/change', edit);
    assert.equal(view.runs[0].steps[0].completedBy, 'editor');
    await request(owner, 'v1/workflows/change', edit, 409);
    const saved = await request(owner, `v1/projects/view?key=${key}`);
    assert.equal(saved.collections.notebookEntries[0].result, 'Installed package result');
    assert.equal(saved.collections.workflows[0].entries[0].stepStates.step.assigneeId, 'editor');
    const online = await request(editor, `v1/notebook?key=${key}&limit=1`);
    assert.equal(online.items.length, 1); assert.equal(online.items[0].result, undefined);
    const page = await request(editor, `v1/notebook/page?key=${key}&id=${encodeURIComponent(online.items[0].id)}&revision=${online.revision}`);
    assert.equal(page.entry.result, 'Installed package result');
    assert.equal((await request(editor, `v1/notebook/assets?key=${key}`)).items.length, 0);
    command('client', 'revoke', 'editor');
    await request(editor, `v1/workflows/view?projectKey=${key}&workflowId=flow`, null, 401);
    await request(editor, `v1/notebook?key=${key}`, null, 401);
    console.log('server-terminal-package: installed CLI, sharing, workflow execution, streamed Notebook reads, stale writes and revocation passed');
  } finally {
    if (server?.exitCode === null) { const exited = once(server, 'exit'); server.kill('SIGTERM'); await exited; }
    await fs.rm(root, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
