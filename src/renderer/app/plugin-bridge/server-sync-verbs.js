import { getServerProjectContext } from '../../lib/server-project-context.js';
import { getNotebookSourceContext } from '../../lib/notebook-source.js';

// Workspace lifecycle remains a host API responsibility when its UI frame is gone.
export async function releaseServerWorkspace(state, api, pluginId) {
  if ((getNotebookSourceContext(state) || getServerProjectContext(state))?.providerId !== pluginId) return;
  const response = await api?.serverSync?.({ pluginId, action: 'projectHome' });
  if (response?.ok === false) throw new Error(response.error || 'Could not restore the original workspace.');
  return response;
}

const ACTIONS = ['status', 'chooseFolder', 'configure', 'sync', 'pause', 'resume', 'disconnect', 'projects', 'project', 'projectFile',
  'access', 'members', 'memberCreate', 'memberUpdate', 'memberRotateToken', 'memberRevoke',
  'templateLibrary', 'projectSharing', 'projectShare', 'projectJoin', 'projectResolve', 'workflows', 'workflow', 'workflowChange', 'projectCatalog', 'projectOpen', 'projectHome'];
ACTIONS.push('streamPages', 'streamPage', 'streamAssets', 'streamFile', 'streamCache', 'streamClose');

export const SERVER_SYNC_VERBS = Object.fromEntries(ACTIONS.map(action => [`serverSync.${action}`, {
  permission: 'server:sync',
  async handler(params, { plugin, api, windowObject }) {
    if (plugin.id !== 'server-sync' || plugin.enabled === false) throw new Error('Enable the Server Sync plugin to manage folder sync.');
    if (!api?.serverSync) throw new Error('Server Sync requires an updated Hikari desktop app.');
    const response = await api.serverSync({ pluginId: plugin.id, action, params });
    if (!response?.ok) throw new Error(response?.error || 'Server sync request failed.');
    if (['configure', 'disconnect'].includes(action) && windowObject?.document && windowObject.CustomEvent) {
      const settings = response.result?.settings;
      const connectionKey = settings ? `${settings.url}|${settings.clientId}` : '';
      windowObject.document.dispatchEvent(new windowObject.CustomEvent('hikari:server-sync-connection-changed', { detail: { connectionKey } }));
    }
    return response.result;
  }
}]));
SERVER_SYNC_VERBS['serverSync.workspaceContext'] = {
  permission: 'server:sync',
  handler(_params, { plugin, state }) {
    if (plugin.id !== 'server-sync' || plugin.enabled === false) throw new Error('Server workspace access requires the Server Sync plugin.');
    const context = getNotebookSourceContext(state) || getServerProjectContext(state);
    return { projectIds: (state.projects || []).map(project => project.id), context: context && !context.applying ? {
      key: context.key, projectId: context.projectId, owner: context.owner, participants: context.participants || [],
      clientId: context.clientId, readOnly: context.readOnly, revision: context.revision, canShare: context.canShare, mode: context.mode, ...(context.sessionId ? { sessionId: context.sessionId } : {})
    } : null };
  }
};
