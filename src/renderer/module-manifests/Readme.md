# Module Manifests

This folder holds renderer module declarations for Hikari's manifest-driven module runtime.

A manifest owns one module's init function, registry key, options factory, optional view routes, and optional boot render order. `../core/module-runtime.js` consumes the full manifest list, supplies the shared runtime context, and builds registration plus render dispatch from these declarations.

`index.js` loads all feature manifests concurrently and logs any failed import. `rendererModuleManifests` keeps the successful imports in declaration order. The runtime uses that order to initialize controllers, so a module can rely on already registered dependencies.

When adding a module, create a focused `<module>.js` manifest and add a `['./<module>.js', '<name>Manifest']` row to `entries` in `index.js`. Use `viewKey`, `viewKeys`, `viewId`, or `viewIds` to declare routes, and `navigationAliases` when a secondary route should highlight another app entry.

A numeric `bootOrder` includes a module in full workspace refreshes. The runtime uses `renderAll` if present and otherwise calls `render`. At launch, navigation handles the selected `viewKey` and lists marked `deferInitialRender: true` wait for their view to open. Use that flag only for views whose rendering has no required startup effects. An explicit `renderAll` always runs during workspace initialization.

History ownership is bound before `createOptions` runs. Each module API receives `history`; its `persist` callback is permanently bound to that owner, including asynchronous completions. Declare `historyStateKeys` for related visible-state refreshes and optionally `renderHistory` for editor reconciliation. `historyOwner` joins implementations that share one user-facing module (Inventory). History restore does not use `bootOrder`; see [the module contract](../../../docs/module-development/03-module-contract.md).
