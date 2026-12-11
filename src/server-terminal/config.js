'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createSecureContext } = require('node:tls');

async function readConfig(root) {
  try {
    const value = JSON.parse(await fs.readFile(path.join(root, 'server.json'), 'utf8'));
    if (value.version !== 1) throw new Error('Unsupported server configuration version.');
    return value;
  } catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

async function listenerConfig(root, options = {}) {
  const saved = await readConfig(root);
  const host = options.host ?? saved.host ?? '127.0.0.1';
  const port = Number(options.port ?? saved.port ?? 8787);
  if (typeof host !== 'string' || !host || /[\s/\x00-\x1f]/.test(host)) throw new Error('Invalid listener host.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be 1–65535.');
  const cert = options['tls-cert'] ?? saved.tlsCert;
  const key = options['tls-key'] ?? saved.tlsKey;
  let tls;
  if (cert || key) {
    if (!cert || !key) throw new Error('Both TLS certificate and key are required.');
    tls = { cert: await fs.readFile(cert), key: await fs.readFile(key) };
    createSecureContext(tls);
  }
  if (!tls && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw new Error('Remote listeners require TLS. Use --tls-cert and --tls-key, or a TLS proxy to the loopback listener.');
  }
  return { config: { version: 1, host, port, ...(tls ? { tlsCert: path.resolve(cert), tlsKey: path.resolve(key) } : {}) }, tls };
}

function listenerUrl(config) {
  const host = ['0.0.0.0', '::'].includes(config.host) ? '127.0.0.1' : config.host;
  return `${config.tlsCert ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${config.port}`;
}

module.exports = { listenerConfig, listenerUrl };
