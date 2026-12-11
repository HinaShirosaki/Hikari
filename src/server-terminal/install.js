#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { argumentsFor } = require('./cli');
const { setup } = require('./setup');
const { atomicJson } = require('./files');
const { shellQuote } = require('./service-install');

async function install(argv = process.argv.slice(2)) {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or newer is required. Run install.sh to install a private runtime.');
  let prefix = process.env.HIKARI_SERVER_PREFIX || path.join(os.homedir(), '.local/share/hikari-server');
  const rest = [];
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] !== '--prefix') rest.push(argv[index]);
    else {
      if (!argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error('--prefix requires an installation folder.');
      prefix = argv[++index];
    }
  }
  if (rest.includes('--help')) {
    console.log('Install and configure Hikari Server Terminal on Linux or macOS.\n\n  sh install.sh [--prefix FOLDER] [--root DATA_FOLDER] [--client admin]\n                [--name "Server administrator"] [--port 8787]\n                [--host HOST --tls-cert CERT --tls-key KEY] [--service auto|none]\n\nDefaults: ~/.local/share/hikari-server, data below that folder, loopback port 8787.\nAutomatic user service startup is enabled unless --service none is supplied.');
    return;
  }
  const { args, options } = argumentsFor(rest);
  if (args.length) throw new Error(`Unexpected installer argument: ${args[0]}`);
  if (!['linux', 'darwin'].includes(process.platform)) throw new Error('The installer supports Linux and macOS.');
  prefix = path.resolve(prefix);
  await fs.mkdir(prefix, { recursive: true, mode: 0o700 });
  prefix = await fs.realpath(prefix);
  const lock = path.join(prefix, '.install-lock');
  try { await fs.mkdir(lock, { mode: 0o700 }); }
  catch (error) { if (error.code === 'EEXIST') throw new Error(`Another installation is using ${prefix}. Retry after it finishes.`); throw error; }
  let stage;
  try {
    const marker = path.join(prefix, 'installation.json');
    let previous = {};
    try { previous = JSON.parse(await fs.readFile(marker, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const root = path.resolve(options.root || previous.root || path.join(prefix, 'data'));
    const releases = path.join(prefix, 'releases');
    await fs.mkdir(releases, { recursive: true, mode: 0o700 });
    stage = await fs.mkdtemp(path.join(releases, '.install-'));
    const names = (await fs.readdir(__dirname)).filter(name => /\.(?:js|mjs|sh)$/.test(name) || ['package.json', 'README.md', 'LICENSE'].includes(name)).sort();
    const digest = createHash('sha256');
    for (const name of names) {
      const bytes = await fs.readFile(path.join(__dirname, name));
      digest.update(name).update('\0').update(bytes).update('\0');
      await fs.writeFile(path.join(stage, name), bytes, { flag: 'wx', mode: /^(cli\.js|install\.sh)$/.test(name) ? 0o700 : 0o600 });
    }
    const version = JSON.parse(await fs.readFile(path.join(stage, 'package.json'))).version;
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid server package version.');
    const release = path.join(releases, `${version}-${digest.digest('hex').slice(0, 16)}`);
    try { await fs.rename(stage, release); stage = null; }
    catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      for (const name of names) {
        if (!(await fs.readFile(path.join(release, name))).equals(await fs.readFile(path.join(stage, name)))) {
          throw new Error(`Installed release was modified: ${release}`);
        }
      }
    }
    const cli = path.join(release, 'cli.js');
    const bin = path.join(prefix, 'bin');
    await fs.mkdir(bin, { recursive: true, mode: 0o700 });
    const wrapper = path.join(bin, 'hikari-server');
    const header = '#!/bin/sh\n# Hikari Server Terminal launcher\n';
    const oldWrapper = await fs.readFile(wrapper, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
    if (oldWrapper && !oldWrapper.startsWith(header)) throw new Error(`Refusing to replace an unrelated executable: ${wrapper}`);
    const temporary = `${wrapper}.${process.pid}.tmp`;
    try {
      await fs.writeFile(temporary, `${header}exec ${shellQuote(process.execPath)} ${shellQuote(cli)} --root ${shellQuote(root)} "$@"\n`, { mode: 0o700, flag: 'wx' });
      await fs.rename(temporary, wrapper);
    } finally { await fs.rm(temporary, { force: true }); }
    await atomicJson(marker, { version: 1, root, release, node: process.execPath });
    console.log(`Installed Hikari Server Terminal ${version}\nCommand: ${shellQuote(wrapper)}\n`);
    const result = await setup(root, options, { cli });
    const connection = result.credential.created ? 'enter the URL, client id and token above' : 'use the URL above with your existing client id and token';
    console.log(`\nOpen Hikari → Server Sync and ${connection}.\nAdmin commands: ${shellQuote(wrapper)} client list\nOptional PATH: export PATH=${shellQuote(bin)}:"$PATH"`);
    return { prefix, root, cli, wrapper };
  } finally {
    if (stage) await fs.rm(stage, { recursive: true, force: true });
    await fs.rmdir(lock);
  }
}

if (require.main === module) install().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { install };
