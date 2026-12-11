#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createClientStore } = require('./clients');
const { createSyncServer } = require('./server');
const { manifest } = require('./files');
const { createChemicalStore } = require('./chemicals');
const { listenerConfig } = require('./config');
const { setup } = require('./setup');

const HELP = `Hikari Server Terminal

  hikari-server setup --root /srv/hikari [--client admin] [--name "Server administrator"]
                       [--host 127.0.0.1] [--port 8787] [--tls-cert cert.pem --tls-key key.pem]
                       [--service auto|none]
  hikari-server init --root /srv/hikari
  hikari-server client add CLIENT --root /srv/hikari [--name "Lab computer"]
  hikari-server client list --root /srv/hikari
  hikari-server client files CLIENT --root /srv/hikari
  hikari-server client revoke CLIENT --root /srv/hikari
  hikari-server client token CLIENT --root /srv/hikari
  hikari-server client grant CLIENT projects:read-all --root /srv/hikari
  hikari-server client ungrant CLIENT projects:read-all --root /srv/hikari
  hikari-server client grant CLIENT members:manage --root /srv/hikari
  hikari-server client grant CLIENT projects:share --root /srv/hikari
  hikari-server client ungrant CLIENT members:manage --root /srv/hikari
  hikari-server chemicals list --root /srv/hikari
  hikari-server chemicals conflicts --root /srv/hikari
  hikari-server serve --root /srv/hikari [--host 127.0.0.1] [--port 8787]
                       [--tls-cert cert.pem --tls-key key.pem]

Tokens are printed once by add/token. Each client owns a separate server folder.
Setup saves listener settings, provisions the first administrator, and installs
a user service on Linux/macOS. Repeating setup preserves existing client access.
Use --service none to configure without a background service.
Use HTTPS for remote connections, or forward the loopback port over SSH.
`;

function argumentsFor(argv) {
  const args = [], options = {};
  for (let index = 0; index < argv.length; index++) {
    const value = argv[index];
    if (!value.startsWith('--')) args.push(value);
    else {
      const key = value.slice(2);
      if (!['root', 'name', 'host', 'port', 'tls-cert', 'tls-key', 'client', 'service'].includes(key) || !argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error(`Invalid option ${value}.`);
      options[key] = argv[++index];
    }
  }
  return { args, options };
}

async function main(argv = process.argv.slice(2)) {
  if (!argv.length || argv.includes('--help')) { process.stdout.write(HELP); return; }
  const { args, options } = argumentsFor(argv);
  if (!options.root) throw new Error('--root is required.');
  const requestedRoot = path.resolve(options.root);
  if (args[0] === 'setup' && args.length === 1) return setup(requestedRoot, options);
  if (options.client || options.service) throw new Error('--client and --service are only valid with setup.');
  if (args[0] === 'init' && args.length === 1) await fs.mkdir(requestedRoot, { recursive: true, mode: 0o700 });
  // Resolve the administrator-selected root once (macOS /var and /tmp are
  // aliases). File operations beneath that physical root still reject links.
  const root = await fs.realpath(requestedRoot);
  const clients = createClientStore(root);
  if (args[0] === 'chemicals' && args.length === 2) {
    const chemicals = createChemicalStore(root);
    if (args[1] === 'list') console.log(JSON.stringify((await chemicals.load()).entries.filter(entry => entry.value).map(entry => entry.value), null, 2));
    else if (args[1] === 'conflicts') console.log(JSON.stringify(await chemicals.conflicts(), null, 2));
    else throw new Error('Unknown chemicals command.');
    return;
  }
  if (args[0] === 'init' && args.length === 1) {
    await clients.init(); console.log(`Initialized ${root}`); return;
  }
  if (args[0] === 'client') {
    const [, action, id] = args;
    if (['grant', 'ungrant'].includes(action) && args.length === 4) {
      console.log(JSON.stringify(await clients.permission(id, args[3], action === 'grant'), null, 2)); return;
    }
    if (action === 'list' && args.length === 2) {
      const value = await clients.load();
      console.log(JSON.stringify(value.clients.map(({ tokenHash: _token, ...client }) => client), null, 2)); return;
    }
    if (args.length !== 3) throw new Error('A client id is required.');
    if (action === 'add') console.log(JSON.stringify(await clients.add(id, options.name || id), null, 2));
    else if (action === 'token') console.log(JSON.stringify(await clients.rotate(id), null, 2));
    else if (action === 'revoke') { await clients.revoke(id); console.log(`Revoked ${id}; files retained.`); }
    else if (action === 'files') console.log(JSON.stringify(await manifest(await clients.folder(id)), null, 2));
    else throw new Error('Unknown client command.');
    return;
  }
  if (args[0] === 'serve' && args.length === 1) {
    await clients.load();
    const { config: { host, port }, tls } = await listenerConfig(root, options);
    const server = createSyncServer({ root, tls, log: event => console.log(JSON.stringify({ time: new Date().toISOString(), ...event })) });
    server.on('error', error => { console.error(error.message); process.exitCode = 1; });
    server.listen(port, host, () => console.log(`Hikari sync listening on ${tls ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${port}`));
    const stop = () => { server.close(); server.closeIdleConnections(); };
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    return server;
  }
  throw new Error('Unknown command. Use --help.');
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { main, argumentsFor };
