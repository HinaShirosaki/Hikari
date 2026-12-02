// Members is supplied by Server Sync but navigates as a separate Hikari module.
// Availability comes from the trusted host API, never a plugin's assertion.
import { setNotebookAttribute } from '../modules/biology-notebook/localization.js';
export const MODULE_AVAILABILITY_EVENT = 'hikari:module-availability-changed';
export const MEMBERS_VIEW_ID = 'plugin-server-sync-members-view';
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3 21v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M21 21v-2a6 6 0 0 0-3-5.2"/></svg>';

export function installServerMembersModule({ state, plugin, documentObject, host, appRegistry, bridge, api, createFrame, startFrame }) {
  if (plugin.id !== 'server-sync' || plugin.embedUrl || !plugin.permissions?.includes('server:sync')
    || documentObject.getElementById(MEMBERS_VIEW_ID)) return;
  const windowObject = documentObject.defaultView || globalThis.window;
  if (!windowObject?.setInterval || !api?.serverSync) return;
  const section = documentObject.createElement('section');
  section.id = MEMBERS_VIEW_ID; section.className = 'view plugin-view';
  section.setAttribute('data-plugin-id', plugin.id); section.setAttribute('data-plugin-name', 'Members');
  setNotebookAttribute(section, 'aria-label', 'server.membersTitle'); section.hidden = true;
  const main = documentObject.createElement('div'); main.className = 'plugin-view__main'; section.append(main); host.append(section);
  const app = { id: 'plugin-server-sync-members', viewKey: '', label: 'Members', viewId: MEMBERS_VIEW_ID,
    subtitle: 'Manage server accounts and access.', iconMarkup: ICON, placement: 'more', aliases: [], searchInputId: '',
    hiddenFromNavigation: false, available: false, fallbackViewId: 'plugin-server-sync-view' };
  appRegistry.push(app);
  let frame = null, checking = false, generation = 0, supported = null, connection = '', checkAgain = false;
  function visibility(available) {
    if (available === app.available) return;
    app.available = available; section.hidden = !available;
    if (!available) {
      generation++;
      if (frame) { bridge?.unregister?.(frame.contentWindow); frame.remove(); frame = null; }
    }
    documentObject.dispatchEvent(new windowObject.CustomEvent(MODULE_AVAILABILITY_EVENT, { detail: { viewId: MEMBERS_VIEW_ID } }));
  }
  async function refresh() {
    if (checking) return;
    checking = true;
    try {
      const installed = state.settings?.plugins?.find(item => item.id === plugin.id);
      if (!installed || installed.enabled === false || !installed.permissions?.includes('server:sync')) { visibility(false); return; }
      if (supported === null) {
        const inspected = api.inspectPluginFolder ? await api.inspectPluginFolder(plugin.path) : plugin;
        const [major, minor] = String(inspected?.version || '').split('.').map(Number);
        supported = inspected?.id === plugin.id && (major > 0 || (major === 0 && minor >= 5));
      }
      if (!supported) return;
      const status = await api.serverSync({ pluginId: plugin.id, action: 'status' });
      if (!status?.ok || !status.result.configured || status.result.requiresTokenReset || !status.result.secureStorageAvailable) { visibility(false); return; }
      const next = `${status.result.settings?.url}|${status.result.settings?.clientId}`;
      if (next !== connection) { visibility(false); connection = next; }
      const access = await api.serverSync({ pluginId: plugin.id, action: 'access' });
      if (!access?.ok || access.result?.canManageMembers !== true) { visibility(false); return; }
      if (app.available) return;
      frame = createFrame(); main.append(frame); visibility(true);
      const current = ++generation, mounted = frame;
      const result = await startFrame(mounted, () => current === generation && frame === mounted && app.available);
      if (current === generation && !result.ok) visibility(false);
    } catch { visibility(false); }
    finally { checking = false; if (checkAgain) { checkAgain = false; void refresh(); } }
  }
  const timer = windowObject.setInterval(() => { void refresh(); }, 10000);
  const changed = event => {
    if (event.detail?.connectionKey !== connection) visibility(false);
    if (checking) checkAgain = true; else void refresh();
  };
  documentObject.addEventListener('hikari:server-sync-connection-changed', changed);
  windowObject.addEventListener('beforeunload', () => {
    windowObject.clearInterval(timer); documentObject.removeEventListener('hikari:server-sync-connection-changed', changed); visibility(false);
  }, { once: true });
  void refresh();
}
