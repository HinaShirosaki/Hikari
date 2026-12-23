import { createPresentation } from "../lib/i18n/presentation.js";
import "../lib/i18n/shell.js";
const i18nUi = createPresentation("shell");
import { VIEWS, TITLES } from '../modules/views.js';
import { createId, safeText, cssEscape } from '../lib/app-utils.js';
import {
  loadState,
  persistState,
  trackGrowthEvent
} from '../modules/app-state/index.js';
import { APP_DOCK_ORDER, APP_REGISTRY } from '../modules/app-registry.generated.js';
import { createRendererModuleRuntime } from './module-runtime.js';
import {
  createModuleRegistry,
  createRendererServices,
  createUndoService,
  createUnsavedChangesService
} from '../services/index.js';
import {
  initSharedLeftRailResizers,
  SHARED_LEFT_RAIL_CHANGED_EVENT
} from '../app/shared-left-rail.js';
import { normalizeStateStoragePaths } from '../modules/app-state/storage-path-normalizer.js';
import { beginWorkspaceStartup } from './workspace-startup.js';
import { createWorkspaceAutosave } from './workspace-autosave.js';
import {
  applyAppearanceSnapshot,
  createNavigationShell
} from '../app/navigation-shell.js';
import { createStorageImportController } from '../app/storage-import.js';
import { createStorageSetup } from '../app/storage-setup.js';
import { installPlugins, loadPluginIcons } from '../app/plugin-loader.js';
import { createPluginBridge } from '../app/plugin-bridge.js';
import { installPluginCreation } from '../app/plugin-creation.js';
import { installChemicalServerSync } from '../app/chemical-server-sync.js';
import { installProjectServerSync } from '../app/project-server-sync.js';
import { isServerProjectTemporary, maySaveServerProject, setServerProjectContext } from '../lib/server-project-context.js';
import { installServerProjectReadOnly } from '../app/server-project-readonly.js';
import { createPluginHistoryDelegate } from '../app/plugin-history.js';
import { createPluginPromptHandler, createPluginChatContextHandler } from '../app/plugin-agent.js';
import { createPluginServiceRegistry } from '../app/plugin-services.js';
import {
  buildSearchScopeMap,
  buildViewAliasMap,
  createTopbarSearchController
} from '../app/topbar-search.js';
import { createTopbarOpenItemHandlers } from '../app/topbar-open-handlers.js';
import { showTransientNotice } from '../lib/notify.js';
import { installPlotlyNotifications } from '../app/plotly-notifications.js';
import { createAppLocalization } from '../app/localization.js';

const APP_READY_EVENT = 'hikari:app-ready';

function createAppReadyEvent(windowObject, init) {
  const EventConstructor = windowObject.CustomEvent
    || (typeof CustomEvent === 'function' ? CustomEvent : null);
  return EventConstructor
    ? new EventConstructor(APP_READY_EVENT, init)
    : { type: APP_READY_EVENT, ...(init || {}) };
}

// Facade for view-routing surface exposed to modules, openItemHandlers, and the
// topbar search controller. Until `bind(navigationShell)` runs, the methods are
// safe no-ops; after binding they delegate. This replaces three `let` forward
// references and three `?.`-guarded inline closures.
function createViewController() {
  let target = null;
  return {
    bind(navigationShell) {
      target = navigationShell;
    },
    showView: (viewId) => {
      if (!target) {
        return;
      }
      target.showView(viewId);
    },
    setSearchInputValue: (inputId, value) => {
      if (!target) {
        return false;
      }
      return target.setSearchInputValue(inputId, value);
    },
    getActiveViewId: () => (target ? target.getActiveViewId() : null),
    getTopbarSearchInput: () => (target ? target.topbarSearchInput : null)
  };
}

// Facade for the search-routing callbacks consumed by the navigation shell's
// keyboard/suggestion handlers. The shell installs handlers at construction
// time; this facade lets us wire those handlers before the topbar search
// controller exists, then `bind(topbarSearchController)` once it does. Until
// then, calls return empty/false (no input can reach the shell synchronously
// during boot).
function createSearchController() {
  let target = null;
  return {
    bind(topbarSearchController) {
      target = topbarSearchController;
    },
    executeTopbarSearch: (query) => {
      if (!target) {
        return;
      }
      target.executeTopbarSearch(query);
    },
    getSearchSuggestions: (query, options) => (
      target ? (target.getSearchSuggestions(query, options) || []) : []
    ),
    applySuggestion: (suggestion) => (
      target ? (target.applySuggestion(suggestion) || false) : false
    )
  };
}

// Renderer entry point (called by renderer.js). Boot order matters:
// state -> plugins -> undo/services -> modules -> navigation -> search, then
// initApp() hydrates from the storage folder and opens the startup view.
// `hikari:app-ready` fires whether or not boot succeeded (detail.error on
// failure) so the loading cover always lifts.
export function startHikariCore({
  documentObject = document,
  windowObject = window,
  state = loadState(),
  startup = beginWorkspaceStartup(windowObject.hikariApi, state.settings.storagePath)
} = {}) {
  installPlotlyNotifications({ documentObject, windowObject });
  const localization = createAppLocalization({ state, documentObject, windowObject });
  // Plugin views and registry entries must exist before the navigation shell
  // and search maps below snapshot APP_REGISTRY and the `.view` sections.
  // The bridge is built here too so each frame can be registered as it mounts;
  // its dependencies are resolved lazily because rendererServices does not
  // exist yet and no plugin message can arrive before boot finishes.
  const setPluginChatContext = createPluginChatContextHandler({ documentObject,
    getModuleRuntime: () => moduleRuntime });
  const pluginBridge = createPluginBridge({
    state,
    persist: (options = {}) => persist({ ...options, owner: '', external: true }),
    onNotebookEntriesChanged: () => rendererServices?.notebook?.handleAgentNotebookEntriesChanged?.(),
    onFrameHistoryChanged: () => undoService?.syncButtons?.(),
    onPluginPrompt: createPluginPromptHandler({ state,
      getNavigation: () => navigationShell, getModuleRuntime: () => moduleRuntime, setChatContext: setPluginChatContext }),
    onPluginChatContext: setPluginChatContext,
    onPluginActivate: plugin => navigationShell?.showView(`plugin-${plugin.id}-view`),
    notify: showTransientNotice,
    windowObject,
    api: windowObject.hikariApi || null,
    getModules: () => moduleRuntime?.modules, showView: id => viewController.showView(id)
  });
  windowObject.hikariApi?.onPluginCanvasRequest?.(async (request) => {
    const result = await pluginBridge.requestCanvas(request);
    windowObject.hikariApi?.respondToPluginCanvasRequest?.({ id: request.id, result });
  });
  installPluginCreation({ api: windowObject.hikariApi, state,
    persist: () => persist({ owner: '', external: true }),
    onChanged: () => moduleRuntime?.modules?.settings?.renderForms?.() });
  // Service plugins register their converters here; the sequence viewer (and
  // any future consumer) reaches them through the module runtime below.
  const pluginServices = createPluginServiceRegistry({ windowObject });
  installPlugins({
    state,
    documentObject,
    appRegistry: APP_REGISTRY,
    bridge: pluginBridge,
    services: pluginServices,
    api: windowObject.hikariApi || null
  });
  if (!state.settings?.plugins?.some(plugin => plugin.id === 'server-sync' && plugin.enabled !== false
    && plugin.permissions?.includes('server:sync'))) {
    void windowObject.hikariApi?.serverSync?.({ pluginId: 'server-sync', action: 'suspend' })?.catch(() => {});
  }
  windowObject.addEventListener?.('hikari:appearance-changed', () => {
    pluginBridge.broadcastAppContext('appearance');
  });
  windowObject.addEventListener?.('hikari:storage-changed', () => {
    pluginBridge.broadcastAppContext('storage');
  });
  windowObject.addEventListener?.(SHARED_LEFT_RAIL_CHANGED_EVENT, () => {
    pluginBridge.broadcastAppContext('layout');
  });
  const globalViewAliases = buildViewAliasMap({ apps: APP_REGISTRY });
  const searchScopeTargets = buildSearchScopeMap({ apps: APP_REGISTRY });

  applyAppearanceSnapshot(state.settings?.appearance, documentObject);

  const sharedLeftRailRuntime = initSharedLeftRailResizers({
    document: documentObject,
    windowObject
  });

  // viewController and searchController are unbound facades at this point.
  // viewController is bound right after navigationShell is constructed.
  // searchController is bound right after topbarSearchController is constructed.
  // Until each is bound, its methods are safe no-ops — no user input can reach
  // their consumers synchronously during this constructor.
  const viewController = createViewController();
  const searchController = createSearchController();

  // moduleRuntime stays declared up-front because `renderAll` (defined here for
  // use in `onStoragePathSaved` below) and `moduleRuntime` mutually reference
  // each other; this is unrelated to the navigation/search wiring.
  let moduleRuntime = null;
  let undoService = null;
  let navigationShell = null;
  let workspaceReady = false;
  const autosave = createWorkspaceAutosave({
    state, windowObject, documentObject,
    isReady: () => workspaceReady,
    onSaved: () => undoService?.acceptExternalChanges()
  });

  function persistStateNow() {
    if (!maySaveServerProject(state)) return { ok: false, error: 'This server project is read only.' };
    normalizeStateStoragePaths(state);
    if (!isServerProjectTemporary(state)) persistState(state);
    if (workspaceReady && windowObject.hikariApi?.autoSaveDataFile && String(state.settings?.storagePath || '').trim()) {
      return autosave.save();
    }
  }

  // Shared controllers use the active module; module constructors receive their
  // own bound persist callback so async work keeps its originating owner.
  function persist(options = {}) {
    return undoService ? undoService.persist(options) : persistStateNow();
  }

  function renderAll(options) {
    localization.sync();
    moduleRuntime?.renderAll(options);
  }

  function renderRestoredState(change) {
    localization.sync();
    if (change.owner === 'settings') navigationShell?.applyAppearanceSnapshot(state.settings?.appearance);
    moduleRuntime?.restoreHistory(change);
  }

  undoService = createUndoService({
    state,
    persistState: persistStateNow,
    onRestore: renderRestoredState,
    beforeRestore: change => moduleRuntime?.beforeHistoryRestore(change) !== false,
    getActiveOwner: () => moduleRuntime?.getHistoryOwner() || '',
    documentObject,
    windowObject,
    delegate: createPluginHistoryDelegate({ documentObject, windowObject, bridge: pluginBridge,
      onChange: () => undoService?.syncButtons?.() })
  });

  const moduleRegistry = createModuleRegistry({
    pluginBridge,
    showView: viewController.showView,
    setSearchInputValue: viewController.setSearchInputValue,
    VIEWS
  });
  const rendererServices = createRendererServices(moduleRegistry, {
    protocol: {
      state,
      persist,
      createId
    },
    project: {
      state
    }
  });
  const storageImportController = createStorageImportController({
    state,
    persist,
    persistState: value => { if (!isServerProjectTemporary(state)) persistState(value); },
    normalizeStateStoragePaths,
    windowObject
  });

  const unsavedChangesService = createUnsavedChangesService({
    moduleRegistry,
    api: windowObject.hikariApi || null,
    flushPendingSaves: autosave.flush,
    hasPendingSaves: autosave.hasPendingSaves,
    externalSources: () => pluginBridge.getUnsavedSources(),
    documentObject,
    windowObject
  });

  moduleRuntime = createRendererModuleRuntime({
    state,
    persist,
    getModuleHistory: owner => undoService.forModule(owner),
    createId,
    safeText,
    cssEscape,
    rendererServices,
    moduleRegistry,
    trackGrowthEvent,
    pluginServices,
    showView: viewController.showView,
    views: VIEWS,
    apiBridge: windowObject.hikariApi || null,
    getApiBridge: () => windowObject.hikariApi || null,
    rootDocument: documentObject,
    windowObject,
    onReloadRequested: unsavedChangesService.requestReload,
    onStoragePathSaved: async (storagePath, options = {}) => {
      // Finish the previous root's pointer update before opening another.
      await autosave.finishStartupSave();
      const result = await storageImportController.runStorageRootImport(storagePath, {
        persistMergedState: true,
        resetWorkspace: options.resetWorkspace === true
      });
      // A refused switch leaves the same project and its access rules active.
      // A different root already stops matching the old context during merge.
      if (result.ok && result.refreshed) setServerProjectContext(state, null, windowObject);
      // A switch that broke off halfway left part of the new folder in state.
      if (result.refreshed) workspaceReady = result.ok;
      if (result.ok || result.refreshed) undoService.reset();
      renderAll();
      return result;
    }
  });

  navigationShell = createNavigationShell({
    VIEWS,
    TITLES,
    APP_DOCK_ORDER,
    APP_REGISTRY,
    navigationViewAliases: moduleRuntime.navigationViewAliases,
    moduleRuntime,
    sharedLeftRailRuntime,
    executeTopbarSearch: searchController.executeTopbarSearch,
    getSearchSuggestions: searchController.getSearchSuggestions,
    applySearchSuggestion: searchController.applySuggestion,
    documentObject,
    windowObject
  });
  viewController.bind(navigationShell);

  const openItemHandlers = createTopbarOpenItemHandlers({
    views: VIEWS,
    moduleRegistry,
    rendererServices,
    showView: viewController.showView,
    documentObject,
    windowObject,
    cssEscape
  });

  const topbarSearchController = createTopbarSearchController({
    state,
    VIEWS,
    TITLES,
    globalViewAliases,
    searchScopeTargets,
    showView: viewController.showView,
    getActiveViewId: viewController.getActiveViewId,
    setSearchInputValue: viewController.setSearchInputValue,
    topbarSearchInput: viewController.getTopbarSearchInput(),
    apps: APP_REGISTRY,
    openItemHandlers,
    windowObject
  });
  searchController.bind(topbarSearchController);

  installProjectServerSync({ state, api: windowObject.hikariApi, isReady: () => workspaceReady,
    flushPendingSaves: autosave.flush, persist, render: () => renderAll(),
    isEditing: () => unsavedChangesService.getUnsavedSources().length > 0, windowObject, documentObject,
    openWorkspace: async (root, initialize) => {
      if (initialize) { storageImportController.refreshWorkspaceForStorageRoot(root); await initialize(); }
      else {
        const result = await storageImportController.runStorageRootImport(root, { resetWorkspace: true, persistMergedState: true });
        if (!result.ok) throw new Error(result.error || 'Could not open the shared workspace.');
      }
      undoService?.reset();
    } });
  installServerProjectReadOnly({ state, documentObject, windowObject });
  windowObject.hikariApi?.onWorkspaceReopened?.(async () => {
    if (!workspaceReady || isServerProjectTemporary(state)) return;
    try {
      if (await storageImportController.refreshNewProtocols()) {
        undoService.acceptExternalChanges();
        const active = viewController.getActiveViewId();
        if (active === VIEWS.PROTOCOL_MANAGEMENT) moduleRuntime.modules.protocol?.renderList?.();
        if (active === VIEWS.BIOLOGY_NOTEBOOK) moduleRuntime.modules.biologyNotebook?.renderProtocolOptions?.();
      }
    } catch (error) {
      showTransientNotice(error.message, { type: 'error' });
    }
  });
  installChemicalServerSync({ state, api: windowObject.hikariApi, isReady: () => workspaceReady,
    isEditing: () => { const dialog = documentObject.getElementById('chemical-dialog-overlay'); return !!dialog && !dialog.hidden; },
    persist, render: () => moduleRuntime?.modules.labCommonInventory?.renderAll?.() });

  function openStartupView(viewId = navigationShell.resolveStartupViewId(state)) {
    navigationShell.enableLastViewPersistence();
    navigationShell.showView(viewId);
  }

  const storageSetup = createStorageSetup({
    documentObject,
    windowObject,
    state,
    openStorageRoot: async (storagePath) => {
      const result = await storageImportController.runStorageRootImport(storagePath, {
        resetWorkspace: storagePath !== state.settings?.storagePath,
        syncSidecars: true
      });
      if (!result.ok) return result;
      if (result.sidecarSync?.ok !== true) {
        return { ok: false, error: result.sidecarSync?.error || 'Could not save this workspace. Please try again.' };
      }
      workspaceReady = true;
      undoService.reset();
      renderAll();
      windowObject.dispatchEvent(new windowObject.CustomEvent('hikari:storage-changed'));
      return result;
    },
    onComplete: openStartupView
  });

  // A failed reopen can leave a cached path in Settings. Applying a broadcast
  // there would persist stale records or commit a failed folder selection.
  function applyExternalProtocol(payload) {
    if (!workspaceReady) return;
    if (payload?.storagePath && payload.storagePath !== state.settings.storagePath) return;
    rendererServices.protocol.handleExternalProtocolRecordSaved(payload);
  }

  async function initApp() {
    // Under Electron the preload bridge is mandatory. Without this check a build
    // that lost its preload (packaging omission, corrupt install) boots into a
    // shell that reports ready while every IPC call throws.
    if (!windowObject.hikariApi && /\bElectron\//.test(windowObject.navigator?.userAgent || '')) {
      throw new Error('hikariApi bridge is missing: the preload script did not load');
    }
    const hydration = await storageImportController.hydrateStateFromStorageRoot(startup?.read);
    workspaceReady = hydration?.ok === true;
    if (workspaceReady) autosave.deferStartupSave();
    const pendingProtocolRecordEvents = startup?.connect({
      protocol: applyExternalProtocol,
      paper: () => { if (workspaceReady) moduleRuntime.modules.papers?.handleStoredPaperSaved?.(); }
    });
    startup = null;
    for (const payload of pendingProtocolRecordEvents || []) {
      try {
        applyExternalProtocol(payload);
      } catch (error) {
        console.error('Failed to apply queued protocol record:', error);
        showTransientNotice(i18nUi.message("A protocol saved outside the app could not be applied."), { type: 'error' });
      }
    }
    undoService.reset();
    navigationShell.applyAppearanceSnapshot(state.settings?.appearance);
    await loadPluginIcons({ plugins: state.settings?.plugins, appRegistry: APP_REGISTRY,
      api: windowObject.hikariApi, documentObject });
    navigationShell.renderAppNavigation();
    navigationShell.initNavigation();
    // Keep workspace setup outside module navigation and last-view history.
    if (!String(state.settings?.storagePath || '').trim() || state.settings?.storageImport?.error) {
      storageSetup.show();
      return;
    }
    const startupViewId = navigationShell.resolveStartupViewId(state);
    renderAll({ startupViewId });
    openStartupView(startupViewId);
  }

  let resolveReady;
  const readyPromise = new Promise((resolve) => {
    resolveReady = resolve;
  });

  initApp()
    .then(() => {
      windowObject.dispatchEvent(createAppReadyEvent(windowObject));
      resolveReady({ ok: true });
    })
    .catch((error) => {
      console.error('Failed to initialize Hikari:', error);
      windowObject.dispatchEvent(createAppReadyEvent(windowObject, {
        detail: {
          error: true
        }
      }));
      resolveReady({ ok: false, error });
    });

  return {
    initApp,
    moduleRegistry,
    moduleRuntime,
    navigationShell,
    rendererServices,
    renderAll,
    state,
    storageImportController,
    topbarSearchController,
    whenReady: () => readyPromise
  };
}
