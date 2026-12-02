'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { atomicJson, rootDirectory } = require('../../server-terminal/files');
const { clientId } = require('../../server-terminal/clients');
const { serverUrl, createRemote } = require('./remote');
const { syncFolder } = require('./engine');
const { syncSharedChemicals } = require('./chemical-sync');
const { syncSharedWorkflowTemplates } = require('./workflow-template-sync');
const { publishProjects } = require('./project-sync');
const { createCheckpointStore } = require('./checkpoint-store');
const { createCredentialStorage, hasMockKeychainArgument, requestOsKeychain, RESTART_MESSAGE } = require('./credential-storage');
const { createSharedProjectCheckout } = require('./shared-project-checkout');
const { createProjectViewer } = require('./project-viewer');

const MIN_INTERVAL_SECONDS = 10;
const MAX_INTERVAL_SECONDS = 604800;
const PLUGIN_ID = 'server-sync';

function createServerSyncService({ directory, pickFolder, safeStorage, fetchImpl, chemicalBridge, projectBridge, templateBridge,
  platform = process.platform, isMockKeychain, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const settingsFile = path.join(directory, 'settings.json');
  const stateFile = path.join(directory, 'checkpoint.json');
  const checkpoints = createCheckpointStore(stateFile);
  const credentials = createCredentialStorage({ safeStorage, platform, isMockKeychain });
  const collaboration = projectBridge ? createSharedProjectCheckout({ directory, bridge: projectBridge }) : null;
  const viewer = projectBridge ? createProjectViewer({ directory, bridge: projectBridge, collaboration }) : null;
  let settings = null, selectedFolder = '', baseline = Object.create(null), timer = null, running = null, controller = null, stopped = false;
  let status = { state: 'disconnected', lastSyncAt: null, nextSyncAt: null, error: '', result: null };
  let mutation = Promise.resolve(), projectTransfer = null;
  let osKeychainRequested = false;

  function canStoreToken() {
    return credentials.available();
  }
  function token() {
    return credentials.decrypt(settings);
  }
  function publicStatus() {
    return { ...status, running: !!running, configured: !!settings, secureStorageAvailable: canStoreToken(),
      sharedChemicalsSupported: !!chemicalBridge,
      sharedWorkflowTemplatesSupported: !!templateBridge,
      projectViewingSupported: !!projectBridge,
      memberManagementSupported: true,
      projectCollaborationSupported: !!collaboration,
      workflowCollaborationSupported: true,
      nativeProjectViewingSupported: !!viewer,
      notebookStreamingSupported: !!viewer,
      requiresTokenReset: settings?.requiresTokenReset === true,
      settings: settings ? { url: settings.url, clientId: settings.clientId, localFolder: settings.localFolder,
        intervalSeconds: settings.intervalSeconds, enabled: settings.enabled } : null };
  }
  function cancelTimer() {
    if (timer !== null) clearTimer(timer);
    timer = null; status.nextSyncAt = null;
  }
  function schedule() {
    cancelTimer();
    if (stopped || projectTransfer || !settings?.enabled || settings.requiresTokenReset || !canStoreToken()) return;
    status.nextSyncAt = new Date(Date.now() + settings.intervalSeconds * 1000).toISOString();
    timer = setTimer(() => { timer = null; void run().catch(() => {}); }, settings.intervalSeconds * 1000);
    timer?.unref?.();
  }
  async function run() {
    if (stopped) throw new Error('Sync service has stopped.');
    if (running) return running;
    if (!settings) throw new Error('Connect a server and choose a local folder first.');
    credentials.requireAvailable();
    if (settings.requiresTokenReset) throw new Error('Enter a replacement client token before starting sync.');
    cancelTimer();
    controller = new AbortController();
    status.state = 'syncing'; status.error = '';
    running = Promise.resolve().then(async () => {
      try {
        const remote = createRemote({ ...settings, token: token(), fetchImpl, signal: controller.signal });
        let chemicalError = null;
        if (chemicalBridge) {
          try {
            status.chemicals = await syncSharedChemicals({ remote, bridge: chemicalBridge,
              checkpointFile: path.join(directory, 'chemicals-checkpoint.json'), serverUrl: settings.url,
              clientId: settings.clientId, signal: controller.signal });
          } catch (error) { chemicalError = error; status.chemicals = { state: 'error', shared: true, error: error.message }; }
        }
        let templateError = null;
        if(templateBridge)try {status.templates=await syncSharedWorkflowTemplates({remote,bridge:templateBridge,directory,serverUrl:settings.url,clientId:settings.clientId,signal:controller.signal});}
        catch(error){templateError=error;status.templates={state:'error',error:error.message};}
        let projectError = null;
        if (projectBridge) {
          try {
            const captured = await projectBridge.request('capture', {}, controller.signal);
            status.collaboration = await collaboration.sync({ remote, settings, captured, signal: controller.signal });
            status.projects = status.collaboration ? { state: status.collaboration.state, count: 1, files: 0 }
              : await publishProjects({ remote, bridge: projectBridge, captured, signal: controller.signal });
          }
          catch (error) {
            projectError = error; status.projects = { state: 'error', error: error.message };
            if (status.collaboration) status.collaboration = { ...status.collaboration, state: 'error', error: error.message };
          }
        }
        baseline = await checkpoints.load(settings.generation);
        const result = await syncFolder({ root: settings.localFolder, remote, baseline, signal: controller.signal,
          checkpoint: async (value, change) => { await checkpoints.save(value, change); baseline = value; } });
        const { baseline: _baseline, ...summary } = result;
        status.result = summary;
        if (chemicalError) throw new Error(`Chemical sync failed: ${chemicalError.message}`);
        if (templateError) throw new Error(`Shared workflow sync failed: ${templateError.message}`);
        if (projectError) throw new Error(`Project publishing failed: ${projectError.message}`);
        status.lastSyncAt = new Date().toISOString();
        status.state = settings.enabled ? 'waiting' : 'paused';
      } catch (error) {
        status.error = controller.signal.aborted ? 'Sync paused. Completed transfers were kept.' : error.message;
        status.state = controller.signal.aborted ? 'paused' : 'error';
      } finally { running = null; controller = null; schedule(); }
      return publicStatus();
    });
    return running;
  }
  function exclusive(operation) {
    const pending = mutation.then(operation);
    mutation = pending.catch(() => {});
    return pending;
  }
  async function settle() {
    cancelTimer();
    if (running) { controller.abort(); await running; }
    cancelTimer();
  }
  async function initialize() {
    try {
      settings = JSON.parse(await fs.readFile(settingsFile, 'utf8'));
      if (![1, 2].includes(settings.version) || typeof settings.encryptedToken !== 'string' || typeof settings.generation !== 'string'
        || typeof settings.enabled !== 'boolean' || !Number.isInteger(settings.intervalSeconds)
        || settings.intervalSeconds < MIN_INTERVAL_SECONDS || settings.intervalSeconds > MAX_INTERVAL_SECONDS
        || (settings.version === 2 && settings.credentialProtection !== 'os')) throw new Error('Invalid saved server sync configuration.');
      serverUrl(settings.url); clientId(settings.clientId);
      const upgraded = credentials.upgrade(settings);
      if (upgraded !== settings) { await atomicJson(settingsFile, upgraded); settings = upgraded; }
      await rootDirectory(settings.localFolder);
      baseline = await checkpoints.load(settings.generation);
      status.state = settings.enabled ? 'waiting' : 'paused';
      if (settings.requiresTokenReset) status.error = 'The previous macOS build used an insecure mock Keychain. Rotate the client token in Server Terminal and enter the new token to reconnect.';
      else if (!canStoreToken()) { status.state = 'error'; try { credentials.requireAvailable(); } catch (error) { status.error = error.message; } }
      schedule();
    } catch (error) {
      settings = null;
      if (error.code !== 'ENOENT') { status.state = 'error'; status.error = error.message; }
    }
    return publicStatus();
  }
  const ready = initialize();

  return {
    ready,
    async call(owner, action, input = {}) {
      await ready;
      if (owner !== PLUGIN_ID) throw new Error('Folder sync is available only to the Server Sync plugin.');
      if (!osKeychainRequested && platform === 'darwin' && (isMockKeychain || hasMockKeychainArgument)()) {
        requestOsKeychain(directory);
        osKeychainRequested = true;
        if (!settings) status.error = RESTART_MESSAGE;
      }
      if (['pause', 'disconnect', 'suspend'].includes(action)) projectTransfer?.abort();
      if (action === 'status') return publicStatus();
      if (['streamPages', 'streamPage', 'streamAssets', 'streamFile', 'streamCache', 'streamClose'].includes(action)) {
        if (!settings || stopped || !viewer) throw new Error('Connect to the server to stream Notebook pages.');
        const before = settings, remote = createRemote({ ...settings, token: token(), fetchImpl, signal: action === 'streamCache' ? undefined : viewer.stream.signal });
        const result = await viewer.stream.read({ action, input, remote, settings });
        if (settings !== before || stopped) throw new Error('Server connection changed. Reopen the online Notebook.');
        return result;
      }
      if (action === 'projectCatalog') {
        if (!settings || stopped || !viewer) throw new Error('Connect to the server to view projects in Hikari.');
        const capturedSettings = settings, remote = createRemote({ ...settings, token: token(), fetchImpl });
        const result = await viewer.catalog(remote, settings);
        if (settings !== capturedSettings || stopped) throw new Error('Server connection changed. Refresh projects.');
        return result;
      }
      if (action === 'projectHome') return exclusive(async () => { await settle(); try { return await viewer?.restore(); } finally { schedule(); } });
      if (action === 'projectOpen') return exclusive(async () => {
        if (!settings || stopped || !viewer) throw new Error('Connect to the server to open projects in Hikari.');
        await settle();
        const transfer = new AbortController(); projectTransfer = transfer;
        try {
          const remote = createRemote({ ...settings, token: token(), fetchImpl, signal: transfer.signal });
          return await viewer.open({ remote, settings, key: input.key, signal: transfer.signal });
        } finally { if (projectTransfer === transfer) projectTransfer = null; schedule(); }
      });
      if(action==='templateLibrary'){
        if(!settings||stopped)throw new Error('Connect to the server to use shared workflow templates.');
        const before=settings,remote=createRemote({...settings,token:token(),fetchImpl});
        if((await remote.status()).capabilities?.sharedWorkflowTemplates!==1)throw new Error('Upgrade Server Terminal to share workflow templates.');
        const result=await remote.templateLibrary(input.changes||[]);
        if(settings!==before||stopped)throw new Error('Server connection changed. Refresh templates.');
        return result;
      }
      if (['workflows', 'workflow', 'workflowChange'].includes(action)) {
        if (!settings || stopped) throw new Error('Connect to the server before opening workflows.');
        const capturedSettings = settings, remote = createRemote({ ...settings, token: token(), fetchImpl });
        const server = await remote.status();
        if (server.capabilities?.workflowCollaboration !== 1) throw new Error('Upgrade Server Terminal to run shared workflows.');
        const result = action === 'workflows' ? await remote.workflows(input.projectKey)
          : action === 'workflow' ? await remote.workflow(input.projectKey, input.workflowId) : await remote.workflowChange(input);
        if (settings !== capturedSettings || stopped) throw new Error('Server connection changed. Reopen the workflow.');
        return result;
      }
      if (['projectSharing', 'projectShare', 'projectJoin', 'projectResolve'].includes(action)) return exclusive(async () => {
        if (!settings || stopped) throw new Error('Connect to the server first.');
        await settle();
        const transfer = new AbortController(); projectTransfer = transfer;
        try {
          const remote = createRemote({ ...settings, token: token(), fetchImpl, signal: transfer.signal });
          const server = await remote.status();
          if (server.capabilities?.projectCollaboration !== 1) throw new Error('Upgrade Server Terminal to enable project sharing.');
          if (action === 'projectSharing') return await remote.projectSharing(input.key);
          if (action === 'projectShare') {
            const project = await remote.project(input.key);
            if (!project.collaborative && project.ownerId === server.clientId && projectBridge) await publishProjects({ remote, bridge: projectBridge, signal: transfer.signal });
            return await remote.shareProject(input);
          }
          if (!collaboration) throw new Error('Update Hikari to open shared project workspaces.');
          if (action === 'projectJoin') {
            const opened = await collaboration.open({ remote, settings, key: input.key, signal: transfer.signal });
            status.collaboration = { state: 'waiting', key: opened.key, storagePath: opened.storagePath, conflicts: 0,
              reason: 'Shared workspace opened. Saved changes sync at your chosen interval.' };
            return opened;
          }
          if (!['local', 'remote'].includes(input.choice)) throw new Error('Choose which conflicting fields to keep.');
          const current = await collaboration.sync({ remote, settings, resolution: input.choice, projectKey: input.key, signal: transfer.signal });
          if (!current || current.key !== input.key) throw new Error('Open that shared workspace before resolving its conflict.');
          status.collaboration = current; return current;
        } catch (error) { if (transfer.signal.aborted) throw new Error('Shared project operation cancelled. Local files were kept.'); throw error; }
        finally { if (projectTransfer === transfer) projectTransfer = null; schedule(); }
      });
      if (['access', 'members', 'memberCreate', 'memberUpdate', 'memberRotateToken', 'memberRevoke'].includes(action)) {
        if (!settings || stopped) throw new Error('Connect to the server before managing members.');
        const capturedSettings = settings;
        const remote = createRemote({ ...settings, token: token(), fetchImpl });
        const server = await remote.status();
        const supported = server.capabilities?.memberManagement === 1;
        const allowed = supported && Array.isArray(server.permissions) && server.permissions.includes('members:manage');
        let result;
        if (action === 'access') result = { memberManagement: supported, canManageMembers: allowed };
        else {
          if (!allowed) throw new Error(supported ? 'This user is not authorized to manage members.' : 'Upgrade Server Terminal to manage members.');
          if (action === 'members') result = await remote.members();
          else {
            const actions = { memberCreate: 'add', memberUpdate: 'update', memberRotateToken: 'rotate', memberRevoke: 'revoke' };
            result = await remote.manageMember({ ...input, action: actions[action] });
          }
        }
        if (settings !== capturedSettings || stopped) throw new Error('Server connection changed. Reopen Members.');
        return result;
      }
      if (['projects', 'project', 'projectFile'].includes(action)) {
        if (!settings || stopped) throw new Error('Connect to the server before browsing projects.');
        const capturedSettings = settings;
        const remote = createRemote({ ...settings, token: token(), fetchImpl });
        const server = await remote.status();
        if (server.capabilities?.projectViewing !== 1) throw new Error('Upgrade Server Terminal to enable project viewing.');
        let result;
        if (action === 'projects') result = await remote.projects();
        else {
          const project = await remote.project(input.key);
          if (action === 'project') result = project;
          else {
            if (input.revision && input.revision !== project.revision) throw new Error('Project has changed. Select it again to load the latest version.');
            const file = project.files.find(file => file.path === input.path);
            if (!file) throw new Error('File is not part of the authorized project.');
            const bytes = await remote.projectFile(input.key, file, project.revision);
            result = { path: file.path, size: file.size, dataBase64: bytes.toString('base64') };
          }
        }
        if (settings !== capturedSettings || stopped) throw new Error('Server connection changed. Reopen the project.');
        return result;
      }
      return exclusive(async () => {
        if (stopped) throw new Error('Sync service has stopped.');
        if (action === 'sync') {
          if (!settings) throw new Error('Connect a server and choose a local folder first.');
          credentials.requireAvailable();
          if (settings.requiresTokenReset) throw new Error('Enter a replacement client token before starting sync.');
          void run().catch(() => {}); return publicStatus();
        }
        if (action === 'chooseFolder') {
          const folder = await pickFolder();
          if (!folder) return { canceled: true };
          selectedFolder = await fs.realpath(folder);
          await rootDirectory(selectedFolder);
          return { localFolder: selectedFolder };
        }
        if (action === 'configure') {
          const url = serverUrl(input.url);
          const id = clientId(input.clientId);
          const intervalSeconds = input.intervalSeconds;
          if (!Number.isInteger(intervalSeconds) || intervalSeconds < MIN_INTERVAL_SECONDS || intervalSeconds > MAX_INTERVAL_SECONDS) throw new Error('Sync interval must be 10–604800 seconds.');
          const folder = input.localFolder;
          if (!folder || (folder !== selectedFolder && folder !== settings?.localFolder)) throw new Error('Choose the local folder with the folder picker.');
          await rootDirectory(folder);
          credentials.requireAvailable();
          const suppliedToken = input.token;
          const sameServer = settings?.url === url && settings?.clientId === id;
          const credential = suppliedToken || (sameServer ? token() : '');
          if (typeof credential !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(credential)) throw new Error('Enter the client token issued by the server terminal.');
          await createRemote({ url, clientId: id, token: credential, fetchImpl }).status();
          await viewer?.stream.close();
          await settle();
          const sameFolder = sameServer && settings.localFolder === folder;
          const next = { version: 2, credentialProtection: 'os', generation: sameFolder ? settings.generation : randomUUID(), url, clientId: id, localFolder: folder,
            intervalSeconds, enabled: true, encryptedToken: credentials.encrypt(credential) };
          await atomicJson(settingsFile, next);
          if (!sameFolder) { baseline = Object.create(null); await checkpoints.reset(next.generation, baseline); }
          settings = next;
          status = { state: 'waiting', lastSyncAt: sameFolder ? status.lastSyncAt : null, nextSyncAt: null, result: sameFolder ? status.result : null, error: '', chemicals: null };
          // Start the first transfer immediately; later runs use the chosen period.
          void run().catch(() => {});
          return publicStatus();
        }
        if (action === 'suspend' && !settings) return publicStatus();
        if (action === 'pause' || action === 'resume' || action === 'suspend') {
          if (!settings) throw new Error('Configure a server first.');
          const enabled = action === 'resume';
          if (enabled) { credentials.requireAvailable(); if (settings.requiresTokenReset) throw new Error('Enter a replacement client token before resuming sync.'); }
          await atomicJson(settingsFile, { ...settings, enabled });
          settings.enabled = enabled;
          if (!enabled) await settle();
          status.state = enabled ? 'waiting' : 'paused'; status.error = '';
          if (enabled) void run().catch(() => {});
          return publicStatus();
        }
        if (action === 'disconnect') {
          await viewer?.stream.close();
          if (settings) settings.enabled = false;
          await settle();
          await fs.rm(settingsFile, { force: true });
          await checkpoints.remove();
          await fs.rm(path.join(directory, 'chemicals-checkpoint.json'), { force: true });
          settings = null; selectedFolder = ''; baseline = Object.create(null);
          status = { state: 'disconnected', lastSyncAt: null, nextSyncAt: null, result: null, error: '' };
          return publicStatus();
        }
        throw new Error('Unknown server sync action.');
      });
    },
    stop() { stopped = true; cancelTimer(); controller?.abort(); projectTransfer?.abort(); viewer?.stream.cancel(); }
  };
}

module.exports = { createServerSyncService, MIN_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS };
