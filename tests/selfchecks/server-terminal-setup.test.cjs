'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { once } = require('node:events');
const { createClientStore } = require('../../src/server-terminal/clients');
const { listenerConfig } = require('../../src/server-terminal/config');
const { servicePlan, checkService, installService, checkRunning, shellQuote } = require('../../src/server-terminal/service-install');
const { createHash } = require('node:crypto');

const run = promisify(execFile);
const source = path.resolve(__dirname, '../../src/server-terminal');
const cli = path.join(source, 'cli.js');
async function temporary(t) {
  const folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hikari-setup-')));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  return folder;
}
const call = (root, ...args) => run(process.execPath, [cli, ...args, '--root', root]);
const details = stdout => JSON.parse(stdout.match(/\{\n[\s\S]*?\n\}/)[0]);
async function freePort() {
  const probe = net.createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = probe.address().port; await new Promise(resolve => probe.close(resolve)); return port;
}
async function start(t, executable, args) {
  const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  let output = '';
  child.stdout.on('data', bytes => { output += bytes; });
  child.stderr.on('data', bytes => { output += bytes; });
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await exited; } });
  for (let i = 0; i < 100; i++) {
    if (output.includes('Hikari sync listening')) return child;
    if (child.exitCode !== null) throw new Error(output);
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw new Error(`Server startup timed out: ${output}`);
}

test('setup creates a protected configuration and one usable administrator, with a one-time token', async t => {
  const folder = await temporary(t), root = path.join(folder, "server data's"), port = await freePort();
  const first = details((await call(root, 'setup', '--service', 'none', '--port', String(port), '--client', 'lab-admin', '--name', 'Lab administrator')).stdout);
  assert.equal(first.id, 'lab-admin'); assert.equal(first.created, true); assert.ok(first.token.length >= 32);
  assert.equal(first.url, `http://127.0.0.1:${port}`);
  const config = JSON.parse(await fs.readFile(path.join(root, 'server.json')));
  assert.deepEqual(config, { version: 1, host: '127.0.0.1', port });
  const store = createClientStore(root), actor = await store.authenticate(first.token);
  assert.equal(actor.name, 'Lab administrator'); assert.deepEqual(actor.permissions, ['members:manage']);
  assert.ok(!(await fs.readFile(path.join(root, 'clients.json'), 'utf8')).includes(first.token));
  assert.equal((await fs.stat(path.join(root, 'server.json'))).mode & 0o777, 0o600);
  await start(t, process.execPath, [cli, 'serve', '--root', root]);
  const response = await fetch(`${first.url}/v1/members`, { headers: { Authorization: `Bearer ${first.token}` } });
  assert.equal(response.status, 200); assert.equal((await response.json()).currentClientId, 'lab-admin');
});

test('rerunning setup preserves revoked credentials, permissions, saved settings and private files', async t => {
  const root = await temporary(t);
  const first = details((await call(root, 'setup', '--service', 'none', '--port', '18878', '--client', 'owner')).stdout);
  const store = createClientStore(root);
  await store.permission('owner', 'members:manage', false); await store.revoke('owner');
  await fs.writeFile(path.join(root, 'clients/owner/keep.txt'), 'private');
  const before = await fs.readFile(path.join(root, 'clients.json'), 'utf8');
  const result = (await call(root, 'setup', '--service', 'none', '--client', 'owner', '--name', 'Do not rename')).stdout;
  assert.equal(details(result).created, false); assert.equal(details(result).token, undefined);
  assert.equal(await fs.readFile(path.join(root, 'clients.json'), 'utf8'), before);
  assert.equal(await fs.readFile(path.join(root, 'clients/owner/keep.txt'), 'utf8'), 'private');
  assert.equal((await listenerConfig(root)).config.port, 18878);
  assert.equal(await store.authenticate(first.token), null);
});

test('upgrading a legacy registry does not silently add an administrator', async t => {
  const root = await temporary(t), store = createClientStore(root);
  await store.init(); const first = await store.add('legacy');
  await call(root, 'setup', '--service', 'none');
  assert.deepEqual((await store.load()).clients.map(client => client.id), ['legacy']);
  assert.ok(await store.authenticate(first.token));
  await assert.rejects(call(root, 'init'), /EEXIST/);
});

test('invalid listener and account options fail before provisioning or replacing configuration', async t => {
  const folder = await temporary(t), root = path.join(folder, 'not-created');
  for (const options of [['--port', '0'], ['--port', '65536'], ['--host', '0.0.0.0'], ['--tls-cert', '/missing'], ['--client', '../escape'], ['--service', 'bad']]) {
    await assert.rejects(call(root, 'setup', '--service', 'none', ...options));
    await assert.rejects(fs.stat(root), { code: 'ENOENT' });
  }
  await call(root, 'setup', '--service', 'none');
  const config = await fs.readFile(path.join(root, 'server.json'), 'utf8');
  await assert.rejects(call(root, 'setup', '--service', 'none', '--port', 'oops'));
  assert.equal(await fs.readFile(path.join(root, 'server.json'), 'utf8'), config);
  await fs.writeFile(path.join(root, 'clients.json'), '{invalid');
  await assert.rejects(call(root, 'setup', '--service', 'none', '--port', '18789'));
  assert.equal(await fs.readFile(path.join(root, 'server.json'), 'utf8'), config);
});

test('TLS paths are saved absolutely and continue working from another directory', async t => {
  const folder = await temporary(t), root = path.join(folder, 'data');
  await run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key.pem', '-out', 'cert.pem', '-days', '1', '-subj', '/CN=localhost'], { cwd: folder });
  await run(process.execPath, [cli, 'setup', '--root', root, '--service', 'none', '--host', '0.0.0.0', '--tls-cert', 'cert.pem', '--tls-key', 'key.pem'], { cwd: folder });
  const { config, tls } = await listenerConfig(root);
  assert.equal(config.tlsCert, path.join(folder, 'cert.pem'));
  assert.equal(config.tlsKey, path.join(folder, 'key.pem')); assert.ok(tls.cert.length > 0);
});

test('one command installs a standalone copy and wrapper; reruns preserve custom data root and tokens', async t => {
  const folder = await temporary(t), prefix = path.join(folder, "installed app's $cash %data"), root = path.join(folder, 'separate data');
  const port = await freePort();
  const command = ['sh', [path.join(source, 'install.sh'), '--prefix', prefix, '--root', root, '--service', 'none', '--port', String(port)]];
  const first = details((await run(...command)).stdout);
  const marker = JSON.parse(await fs.readFile(path.join(prefix, 'installation.json')));
  assert.ok(marker.release.startsWith(path.join(prefix, 'releases')));
  assert.equal(await fs.readFile(path.join(marker.release, 'cli.js'), 'utf8'), await fs.readFile(cli, 'utf8'));
  const wrapper = path.join(prefix, 'bin/hikari-server');
  assert.equal(JSON.parse((await run(wrapper, ['client', 'list'], { cwd: folder })).stdout)[0].id, 'admin');
  const again = details((await run('sh', [path.join(source, 'install.sh'), '--prefix', prefix, '--service', 'none'])).stdout);
  assert.equal(again.root, root); assert.equal(again.token, undefined);
  assert.equal((await fs.readdir(path.join(prefix, 'releases'))).length, 1);
  assert.equal((await createClientStore(root).authenticate(first.token)).id, 'admin');
  await start(t, wrapper, ['serve']);
  assert.equal((await fetch(first.url + '/v1/status', { headers: { Authorization: `Bearer ${first.token}` } })).status, 200);
});

test('Linux service installation safely quotes paths, reloads, enables and starts a per-root unit', async t => {
  const folder = await temporary(t), calls = [];
  const plan = servicePlan({ root: path.join(folder, 'data $name %value "quoted"'), home: folder, platform: 'linux', uid: 123, cli: '/app path/cli.js', node: '/node path/node' });
  const runner = async (command, args) => { calls.push([command, args]); return { stdout: 'active\n' }; };
  await checkService(plan, runner); await installService(plan, runner);
  const content = await fs.readFile(plan.file, 'utf8');
  assert.match(content, /\$\$name %%value \\"quoted\\"/);
  assert.ok(content.includes('"/node path/node" "/app path/cli.js" "serve"'));
  assert.match(content, /Restart=on-failure/); assert.match(content, /UMask=0077/);
  assert.deepEqual(calls.map(([, args]) => args[1]), ['show-environment', 'daemon-reload', 'enable', 'restart', 'is-active']);
  assert.notEqual(plan.name, servicePlan({ root: folder, home: folder, platform: 'linux', uid: 123 }).name);
});

test('macOS service replacement unloads the previous job and writes valid escaped launchd XML', async t => {
  const folder = await temporary(t), calls = [];
  const plan = servicePlan({ root: path.join(folder, 'data & <test>'), home: folder, platform: 'darwin', uid: 123, node: '/node path/node', cli: '/app path/cli.js' });
  let stopped = false;
  const runner = async (command, args) => {
    calls.push([command, args]);
    if (args[0] === 'bootout') stopped = true;
    if (args[0] === 'bootstrap') stopped = false;
    if (stopped && args[0] === 'print') throw new Error('Service not found');
    return { stdout: 'state = running\n' };
  };
  await checkService(plan, runner); await installService(plan, runner);
  const content = await fs.readFile(plan.file, 'utf8');
  assert.ok(content.includes('data &amp; &lt;test&gt;'));
  assert.ok(content.includes('<string>/node path/node</string>'));
  assert.deepEqual(calls.map(([, args]) => args[0]), ['print', 'print', 'bootout', 'print', 'enable', 'bootstrap', 'kickstart', 'print']);
  if (process.platform === 'darwin') await run('plutil', ['-lint', plan.file]);
});

test('unavailable service managers fail with actionable configuration-only instructions', async t => {
  const folder = await temporary(t);
  const plan = servicePlan({ root: folder, home: folder, platform: 'linux', uid: 123 });
  await assert.rejects(checkService(plan, async () => { throw new Error('No bus'); }), /systemd user session.*--service none/);
  assert.equal(servicePlan({ root: folder, service: 'none' }), null);
  assert.throws(() => servicePlan({ root: folder, platform: 'linux', uid: 0 }), /without sudo/);
  assert.throws(() => servicePlan({ root: folder + '\ninvalid', uid: 123 }), /control characters/);
  await assert.rejects(checkRunning({ ...plan, platform: 'darwin' }, async () => ({ stdout: 'state = spawn scheduled\n' })), /not running/);
});

test('missing Node bootstraps a checksum-verified private runtime; tampered downloads are rejected', async t => {
  const folder = await temporary(t), bin = path.join(folder, 'tools');
  await fs.mkdir(bin);
  // Only shell utilities are on PATH: the installer cannot find the host Node.
  for (const tool of ['uname', 'dirname', 'mkdir', 'mktemp', 'rm', 'rmdir', 'awk', 'shasum', 'tar', 'mv', 'gzip']) {
    const located = (await run('/bin/sh', ['-c', `command -v ${tool}`])).stdout.trim();
    await fs.symlink(located, path.join(bin, tool));
  }
  const distribution = `node-v24.0.0-${process.platform}-${process.arch}`;
  const archive = `${distribution}.tar.gz`, runtime = path.join(folder, distribution, 'bin');
  await fs.mkdir(runtime, { recursive: true });
  await fs.writeFile(path.join(runtime, 'node'), `#!/bin/sh\nexec ${shellQuote(process.execPath)} "$@"\n`, { mode: 0o755 });
  await run('tar', ['-czf', path.join(folder, archive), '-C', folder, distribution]);
  const sum = createHash('sha256').update(await fs.readFile(path.join(folder, archive))).digest('hex');
  await fs.writeFile(path.join(folder, 'sums'), `${sum}  ${archive}\n`);
  // A local downloader fixture: no external downloads are made by this test.
  await fs.writeFile(path.join(bin, 'curl'), `#!${process.execPath}\nconst fs=require('node:fs'),path=require('node:path');const args=process.argv.slice(2);const url=args.find(value=>value.startsWith('https:'));const output=args[args.indexOf('-o')+1];fs.copyFileSync(path.join(${JSON.stringify(folder)},url.endsWith('SHASUMS256.txt')?'sums':${JSON.stringify(archive)}),output);\n`, { mode: 0o755 });
  const prefix = path.join(folder, 'private install');
  const options = { env: { ...process.env, PATH: bin } };
  const installed = await run('/bin/sh', [path.join(source, 'install.sh'), '--prefix', prefix, '--service', 'none'], options);
  assert.equal(details(installed.stdout).created, true);
  assert.ok((await fs.stat(path.join(prefix, 'runtime/bin/node'))).isFile());
  await fs.writeFile(path.join(folder, 'sums'), `${'0'.repeat(64)}  ${archive}\n`);
  const bad = path.join(folder, 'rejected install');
  await assert.rejects(run('/bin/sh', [path.join(source, 'install.sh'), '--prefix', bad, '--service', 'none'], options), /checksum.*NOT match|FAILED/i);
  assert.deepEqual(await fs.readdir(bad), []);
});
