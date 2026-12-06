'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const {
  CODEX_DESKTOP_MCP_FILE,
  buildHikariCodexDesktopMcpConfigBlock,
  ensureHikariCodexAgentsFile,
  ensureHikariCodexMcpConfig
} = require('../../agent/codex-agent/runtime-files.js');
const {
  CODEX_CONFIG_FILE,
  CODEX_SIGNED_OUT_FILE,
  CODEX_RUNTIME_HOME_DIRS,
  CODEX_RUNTIME_HOME_FILES
} = require('./constants');
const {
  copyPathIfMissing,
  getPathStats,
  isDirectoryLike,
  pathExists
} = require('./fs-utils');
const {
  getNativeCodexCliHomeDirectory,
  resolveCodexCliRuntimeHomeDirectory,
  resolveWorkingDirectory
} = require('./paths');

async function syncCodexCliRuntimePluginCacheEntry(sourcePath = '', targetPath = '', depth = 0) {
  const sourceStats = await getPathStats(sourcePath, { followSymlink: true });
  if (!sourceStats) {
    return false;
  }
  const targetStats = await getPathStats(targetPath);
  if (!targetStats) {
    return copyPathIfMissing(sourcePath, targetPath);
  }
  if (!sourceStats.isDirectory() || !(await isDirectoryLike(targetPath)) || depth >= 2) {
    return false;
  }
  let entries = [];
  try {
    entries = await fs.readdir(sourcePath, { withFileTypes: true });
  } catch {
    return false;
  }
  const results = await Promise.all(entries
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => syncCodexCliRuntimePluginCacheEntry(
      path.join(sourcePath, entry.name),
      path.join(targetPath, entry.name),
      depth + 1
    )));
  return results.some(Boolean);
}

async function syncCodexCliRuntimePluginCache(sourceHome = '', runtimeHome = '') {
  const sourceCacheRoot = path.join(sourceHome, 'plugins', 'cache');
  const targetCacheRoot = path.join(runtimeHome, 'plugins', 'cache');
  if (path.resolve(sourceCacheRoot) === path.resolve(targetCacheRoot)) {
    return false;
  }
  if (!(await isDirectoryLike(sourceCacheRoot))) {
    return false;
  }
  await fs.mkdir(targetCacheRoot, { recursive: true });
  let marketplaces = [];
  try {
    marketplaces = await fs.readdir(sourceCacheRoot, { withFileTypes: true });
  } catch {
    return false;
  }
  const results = await Promise.all(marketplaces
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => syncCodexCliRuntimePluginCacheEntry(
      path.join(sourceCacheRoot, entry.name),
      path.join(targetCacheRoot, entry.name)
    )));
  return results.some(Boolean);
}

async function writeRuntimeGuidance(runtimeHome = '', cwd = '', options = {}) {
  const mcpOptions = {
    workspace: resolveWorkingDirectory(cwd),
    envOverrides: { ...options.env, ...options.envOverrides, HIKARI_CODEX_HOME: runtimeHome },
    dataFilePath: options.dataFilePath,
    storagePath: options.storagePath,
    mcpHostUrl: options.mcpHostUrl,
    mcpToken: options.mcpToken
  };
  await ensureHikariCodexMcpConfig(path.join(runtimeHome, CODEX_CONFIG_FILE), mcpOptions);
  await ensureHikariCodexMcpConfig(path.join(runtimeHome, CODEX_DESKTOP_MCP_FILE), mcpOptions,
    buildHikariCodexDesktopMcpConfigBlock);
  await ensureHikariCodexAgentsFile(runtimeHome).catch(() => '');
}

async function seedRuntimeFile(source, target) {
  const existing = await getPathStats(target);
  if (existing?.isSymbolicLink()) {
    // Detach links left by older runtime preparation before editing/refreshed login.
    const temporary = `${target}.${randomUUID()}`;
    try {
      await fs.writeFile(temporary, await fs.readFile(target), { mode: 0o600, flag: 'wx' });
      await fs.rename(temporary, target);
    } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
    return;
  }
  if (existing) return;
  try { await fs.copyFile(source, target, constants.COPYFILE_EXCL); }
  catch (error) { if (!['ENOENT', 'EEXIST'].includes(error.code)) throw error; }
}

async function ensureCodexCliRuntimeHome(cwd = '', options = {}) {
  const runtimeHome = resolveCodexCliRuntimeHomeDirectory(cwd, options.env);
  if (!runtimeHome) {
    return '';
  }
  await fs.mkdir(runtimeHome, { recursive: true });
  await Promise.all(CODEX_RUNTIME_HOME_DIRS.map((dirName) => (
    fs.mkdir(path.join(runtimeHome, dirName), { recursive: true }).catch(() => {})
  )));

  const sourceHome = getNativeCodexCliHomeDirectory(options.env);
  if (!sourceHome) {
    await writeRuntimeGuidance(runtimeHome, cwd, options);
    return runtimeHome;
  }
  const resolvedSource = path.resolve(sourceHome);
  const resolvedTarget = path.resolve(runtimeHome);
  if (resolvedSource === resolvedTarget || !(await pathExists(resolvedSource))) {
    await writeRuntimeGuidance(runtimeHome, cwd, options);
    return runtimeHome;
  }

  const signedOut = await pathExists(path.join(runtimeHome, CODEX_SIGNED_OUT_FILE));
  await Promise.all(CODEX_RUNTIME_HOME_FILES.filter(fileName => fileName !== 'auth.json' || !signedOut)
    .map((fileName) => (
    seedRuntimeFile(
      path.join(resolvedSource, fileName),
      path.join(resolvedTarget, fileName)
    )
  )));
  // The selected CLI owns its model cache/version and refreshed OAuth tokens.
  // Seed login/config once; never import another client's model capabilities.
  await syncCodexCliRuntimePluginCache(resolvedSource, resolvedTarget);
  await writeRuntimeGuidance(runtimeHome, cwd, options);
  return runtimeHome;
}

async function buildCodexCommandEnv(cwd = '', options = {}) {
  const env = {
    ...(options.env || process.env)
  };
  const runtimeHome = await ensureCodexCliRuntimeHome(cwd, {
    envOverrides: options.envOverrides,
    env
  });
  if (runtimeHome) {
    env.CODEX_HOME = runtimeHome;
    env.HIKARI_CODEX_HOME = runtimeHome;
  }
  return env;
}

module.exports = {
  buildCodexCommandEnv,
  ensureCodexCliRuntimeHome,
  syncCodexCliRuntimePluginCache,
  syncCodexCliRuntimePluginCacheEntry
};
