'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const { createClientStore } = require('./clients');
const { clientId, memberName } = require('./members');
const { atomicJson } = require('./files');
const { listenerConfig, listenerUrl } = require('./config');
const { servicePlan, checkService, installService, checkRunning, shellQuote } = require('./service-install');

async function waitForListener(config) {
  const host = config.host === '0.0.0.0' ? '127.0.0.1' : config.host === '::' ? '::1' : config.host;
  for (let attempt = 0; attempt < 40; attempt++) {
    const ready = await new Promise(resolve => {
      const socket = net.connect({ host, port: config.port });
      const finish = value => { socket.destroy(); resolve(value); };
      socket.setTimeout(250, () => finish(false));
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
    });
    if (ready) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('The service did not open its configured port. Check the service logs.');
}

async function setup(requestedRoot, options, { cli = path.join(__dirname, 'cli.js'), output = console.log } = {}) {
  if (options.client) clientId(options.client);
  if (options.name) memberName(options.name);
  // Validate settings and service availability before provisioning credentials.
  const { config } = await listenerConfig(requestedRoot, options);
  servicePlan({ root: requestedRoot, cli, service: options.service });
  await fs.mkdir(requestedRoot, { recursive: true, mode: 0o700 });
  const root = await fs.realpath(requestedRoot);
  const plan = servicePlan({ root, cli, service: options.service });
  await checkService(plan);
  // Refuse a corrupt registry before replacing a working listener configuration.
  const clients = createClientStore(root);
  await clients.load().catch(error => { if (error.code !== 'ENOENT') throw error; });
  await atomicJson(path.join(root, 'server.json'), config);
  const credential = await clients.setup({ id: options.client, name: options.name });
  // Print credentials before service activation, so an activation failure cannot
  // strand a newly created account with a token that was never shown.
  output(JSON.stringify({ root, url: listenerUrl(config), ...credential }, null, 2));
  if (credential.token) output('Save this client token now; it will not be shown again. This account can manage Members.');
  else output('Existing accounts, permissions and tokens were kept.');
  if (plan) {
    try {
      await installService(plan);
      await waitForListener(config);
      // A different process may already own the port. Allow startup errors to
      // reach the supervisor, then verify our own job is still running.
      await new Promise(resolve => setTimeout(resolve, 500));
      await checkRunning(plan);
    } catch (error) {
      throw new Error(`Configuration is saved, but service startup failed: ${error.stderr?.trim() || error.message}\nLogs: ${plan.commands.logs}\nFix the problem and rerun setup; existing tokens will be kept.`);
    }
    output(`Service started: ${plan.name}\n${plan.startup}\nStatus: ${plan.commands.status}\nStop: ${plan.commands.stop}\nLogs: ${plan.commands.logs}`);
  } else output(`Configured. Start with: ${shellQuote(process.execPath)} ${shellQuote(cli)} serve --root ${shellQuote(root)}`);
  if (['127.0.0.1', '::1', 'localhost'].includes(config.host)) {
    output(`For another computer, use an SSH tunnel: ssh -N -L ${config.port}:${config.host === '::1' ? '[::1]' : '127.0.0.1'}:${config.port} account@your-server`);
  } else output('In Hikari, use the HTTPS hostname covered by your certificate instead of the listener address.');
  return { root, config, credential, plan };
}

module.exports = { setup };
