# Boot And Shell

This walkthrough follows the browser-side boot path from `src/renderer/renderer.js` into the renderer core.

## Entry

`src/renderer/renderer.js` starts the workspace read and imports the core while the browser loads the deferred vendor scripts. It waits for both the core and `DOMContentLoaded` before creating controllers that need those libraries. The entry point also installs four shared helpers.

- `installRendererErrorReporting()` (`app/error-reporting.js`) — forwards uncaught errors and rejections to main's `Logs/errors.log`
- `installIconButtonCaptions()` (`app/icon-button-captions.js`) — hover captions for icon-only buttons, taken from their `aria-label`/`title` or `data-icon-caption`
- `installSearchFieldLens()` (`lib/search-field-lens.js`) — wraps every `<input type="search">` in the shared rounded field with a magnifier button
- `installDialogLayout()` (`app/dialog-layout.js`) — keeps dialogs clear of the topbar (`--app-dialog-safe-top`)

Before any of that, the generated `index.html` loads `bootstrap/appearance-before-paint.js` to restore the saved theme. `bootstrap/index-shell.js` manages the opening cover and reports boot failures.

## Why The Core Matters

Most feature code lives under `src/renderer/modules/`, while `src/renderer/core/start-hikari-core.js` is the file that turns those isolated controllers into one application. It owns:

- initial state load
- plugin installation and the plugin bridge
- appearance setup
- module/service registry creation
- feature-module initialization (through `core/module-runtime.js` and `core/manifest-runtime.js`)
- storage hydration and the first-launch workspace page
- wiring the navigation shell and topbar search (implemented under `app/`)
- startup-view selection
- the final `hikari:app-ready` event

## Boot sequence

Workspace I/O can finish before or after controller initialization. Only `initApp()` applies the launch snapshot to live state.

1. `loadState()` reads the local cache. `core/workspace-startup.js` subscribes to protocol and paper saves before requesting the workspace through `app/storage-read.js`. If the cache has no folder, the main process checks its saved pointer. The feature manifests load concurrently. Once their code and the vendor libraries are ready, `startHikariCore()` applies the saved [locale](i18n.md).
2. The plugin bridge (`app/plugin-bridge.js`) and the plugin service registry (`app/plugin-services.js`) are created, and `installPlugins(...)` (`app/plugin-loader.js`) adds each enabled plugin's view and registry entry. This happens first because the navigation shell and search maps snapshot `APP_REGISTRY` and the `.view` sections.
3. `APP_REGISTRY` and `APP_DOCK_ORDER` from `modules/app-registry.generated.js` are turned into global view aliases and search-scope maps.
4. `applyAppearanceSnapshot(...)` applies the saved font size and day/night mode, and the shared left-rail resizers are installed.
5. The undo service is created, then `createModuleRegistry(...)` is seeded with generic UI bridge functions (`showView`, `setSearchInputValue`, `VIEWS`) and `createRendererServices(...)` builds the thin cross-feature service layer.
6. `createRendererModuleRuntime(...)` initializes the loaded features in the order declared in `module-manifests/index.js` and registers each public API in the module registry.
7. The unsaved-changes service, the navigation shell (`app/navigation-shell.js`), the topbar open-item handlers, and the topbar search controller are created and bound.
8. The core binds the folder picker and storage setup page. Autosaves and external record updates wait for a successful workspace import.
9. `initApp()` checks the Electron preload bridge and passes the pending read to `hydrateStateFromStorageRoot()`. On success it applies queued protocol updates and marks Papers for a rescan if a PDF arrived. It resets undo history and initializes navigation.
10. A missing or failed import opens **Choose Folder**. Otherwise `resolveStartupViewId()` picks the startup view. `renderAll({ startupViewId })` prepares shared UI and state migrations. `showView()` draws the selected view once. Notebook, Samples and Papers build their lists on first visit.
11. `hikari:app-ready` is dispatched on `window` (with `detail.error` if boot failed). The icon finishes lighting as the cover starts to fade. The shell dispatches `hikari:loading-cover-removed` after removing the cover.
12. On a successful reopen, `core/workspace-autosave.js` waits for the workspace to paint and schedules one storage sync at idle. It includes changes made during initial rendering. First-time folder setup still waits for a successful write before opening the workspace.

Run `npm run build:ui` followed by `node node_modules/electron/cli.js tests/qa/startup-timing-electron.cjs` to measure the renderer. It uses a temporary workspace, the real preload and importer, and a stubbed background save. The report separates initial pointer recovery from five cached reopens and measures from navigation until app readiness and cover removal. It also checks first navigation and a remembered Notebook launch.

## Reopening from the macOS Dock

Closing the window leaves the renderer and its drafts in memory. Dock activation shows that window immediately, then sends `STORAGE.WORKSPACE_REOPENED`. A protocol-only read adds previously unseen records to the live list and cache. It leaves existing edits and pending local deletions alone.

The Markdown save queue tracks protocol IDs from the last import and successful saves for each workspace. Renderer autosaves send explicit deletions to main. A file added outside Hikari stays on disk even if the user quits while hidden or before the refresh finishes.

Settings keeps the active shared-project context until a different folder opens successfully. A failed read retains the previous folder and its access rules. Read-only projects skip the quit and reload write.

## App registry and dock behavior

`modules/app-registry.generated.js` gives the renderer a config-driven shell:

- labels and icons
- canonical `viewId`
- dock-vs-overflow placement
- aliases for topbar search and command routing
- optional search input ids for scoped searches
- whether the view gets the agent chat rail (`agentChatRail`)

`app/navigation-shell/app-dock.js` then computes:

- the visible dock apps and the **More** overflow menu (plugin workspaces come after the built-in apps, so they overflow first)
- responsive dock capacity based on viewport width
- which app to highlight for aliases like `assay`, `papers`, or `dna`

One subtle detail is that the dock tries to keep the active app visible even when the viewport is too narrow to show the full preferred dock order.

## View activation model

`showView(viewId)` in `app/navigation-shell.js` is the runtime switchboard for the shell.

It does more than toggle classes:

- normalizes aliased views
- remembers the last active view when startup settings allow it
- updates body classes for agent/sequence-viewer scrolling behavior
- keeps the dock, the overflow menu, and the agent chat rail (`navigation-shell/agent-rail.js`) in sync
- updates the page title and subtitle
- triggers view-specific re-renders only for the newly active module

Examples:

- opening `sample-registry-view` (the **Samples** app) renders the Personal Inventory container workspace
- opening the special sequence-detail pseudo-view still highlights the **DNA** app in navigation
- opening `agent-view` rerenders only the agent UI instead of rerendering the whole app

After a workspace switch, `renderAll()` refreshes every manifest with a boot order, including hidden lists that could still show records from the previous folder.

## State replacement and persistence

The renderer core owns the shared `persist()` callback. Module constructors receive a version bound to their history owner. It goes through the undo service (which records field/record changes in that module's stack, coalescing edits to the same field) and then:

- normalizes storage paths
- writes `localStorage`
- when a storage root is set, queues a save through `window.hikariApi.autoSaveDataFile(...)` and displays a notice if the write fails

Edits made during a background save queue behind it. Closing or reloading starts any deferred save immediately and waits for storage to confirm the write. A failed background save leaves the workspace open.

That means feature modules usually mutate shared state directly and then call the shared `persist()` callback instead of owning their own storage layer.

## Main-process integration points

The renderer shell talks to the main process through `window.hikariApi`.

Key boot-time or shell-level calls include:

- `autoSaveDataFile(data, filePath)` — writes the compact snapshot and syncs the storage-root folders
- `importStorageRoot(storagePath)` — hydrates from a storage directory
- `ensureStorageDirectory(path)` / `pickStorageDirectory(currentPath)` — storage path setup
- `onProtocolRecordSaved(handler)` — protocols the agent saved (delegated to the protocol service)
- `onPaperFileSaved(handler)` — paper PDFs the agent downloaded (delegated to Papers)

Renderer state itself is loaded from `localStorage` (`loadState()` in `modules/app-state/index.js`), not from a bridge call. The full bridge surface is assembled in `src/main/preload/create-preload-api.js` from the per-domain `api/*.js` modules. For the main-process side of those calls, use [docs/main-platform/README.md](../../main-platform/README.md).
