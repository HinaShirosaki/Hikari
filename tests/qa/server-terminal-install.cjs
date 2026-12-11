'use strict';

// Explicit QA: --native-service briefly registers a real per-user service and
// removes it in finally. The default exercises only the installed foreground CLI.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { once } = require('node:events');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { servicePlan } = require('../../src/server-terminal/service-install');
const run = promisify(execFile);

async function main() {
  const installer = path.resolve(process.argv[2]);
  const native = process.argv.includes('--native-service');
  const folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-installed-qa-')));
  const prefix = path.join(folder, "service app's & data");
  const root = path.join(prefix, 'data');
  const plan = native ? servicePlan({ root }) : null;
  let child, exited;
  try {
    const probe = net.createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
    const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
    const args = [installer, '--prefix', prefix, '--service', native ? 'auto' : 'none', '--port', String(port)];
    const installed = await run('sh', args, { timeout: 30000 });
    const credential = JSON.parse(installed.stdout.match(/\{\n[\s\S]*?\n\}/)[0]);
    assert.equal(credential.id, 'admin'); assert.equal(credential.created, true);
    const marker = JSON.parse(await fs.readFile(path.join(prefix, 'installation.json')));
    assert.equal(marker.root, root);
    const wrapper = path.join(prefix, 'bin/hikari-server');
    assert.equal(JSON.parse((await run(wrapper, ['client', 'list'])).stdout)[0].id, 'admin');
    if (!native) {
      child = spawn(wrapper, ['serve'], { stdio: ['ignore', 'pipe', 'pipe'] });
      exited = once(child, 'exit');
      let output = '';
      child.stdout.on('data', bytes => { output += bytes; });
      for (let i = 0; i < 100 && !output.includes('Hikari sync listening'); i++) await new Promise(resolve => setTimeout(resolve, 30));
      assert.ok(output.includes('Hikari sync listening'));
    } else assert.ok(installed.stdout.includes('Service started:'));
    const status = () => fetch(`${credential.url}/v1/status`, { headers: { Authorization: `Bearer ${credential.token}` }, signal: AbortSignal.timeout(3000) });
    assert.equal((await status()).status, 200);
    const before = await fs.readFile(path.join(root, 'clients.json'), 'utf8');
    if (child) { child.kill('SIGTERM'); await exited; child = null; }
    const repeated = await run('sh', [installer, '--prefix', prefix, '--service', native ? 'auto' : 'none'], { timeout: 30000 });
    assert.equal(JSON.parse(repeated.stdout.match(/\{\n[\s\S]*?\n\}/)[0]).token, undefined);
    assert.equal(await fs.readFile(path.join(root, 'clients.json'), 'utf8'), before);
    if (native) assert.equal((await status()).status, 200);
    // The existing package QA exercises the installed code's full API without
    // importing server modules from this checkout.
    await run(process.execPath, [path.join(__dirname, 'server-terminal-package.cjs'), marker.release], { timeout: 30000 });
    console.log(`server-terminal-install: standalone artifact, installed CLI/API, rerun and token preservation passed (${native ? process.platform + ' native service' : 'foreground'})`);
  } finally {
    if (child?.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await exited; }
    if (plan) {
      if (plan.platform === 'darwin') await run('launchctl', ['bootout', `${plan.domain}/${plan.name}`]).catch(() => {});
      else await run('systemctl', ['--user', 'disable', '--now', plan.name]).catch(() => {});
      await fs.rm(plan.file, { force: true });
      if (plan.platform === 'linux') await run('systemctl', ['--user', 'daemon-reload']);
    }
    await fs.rm(folder, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
