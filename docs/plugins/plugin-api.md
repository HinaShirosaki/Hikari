# Hikari Plugin Host API

The host API is how a sandboxed plugin reads and writes Hikari data, fits into
Hikari's shell, and works with the agent. It uses a `postMessage`
request/response protocol plus a small host-event channel between the plugin's
iframe and the host page. The dispatcher is
[`src/renderer/app/plugin-bridge.js`](../../src/renderer/app/plugin-bridge.js);
the verbs are defined in
[`plugin-bridge/verbs.js`](../../src/renderer/app/plugin-bridge/verbs.js) and
[`plugin-bridge/layout-verbs.js`](../../src/renderer/app/plugin-bridge/layout-verbs.js).

Start with [quickstart.md](quickstart.md) for a copyable plugin. Use
[plugin-system.md](plugin-system.md) for the complete folder contract and how
`permissions` are declared and frozen.

**Local and served plugins only.** A remote plugin (one with `embed` in its
manifest) cannot hold permissions and its frame is never registered with the
bridge, so none of this applies to it — the API is absent there, not merely
denied. See [plugin-system.md §1.0](plugin-system.md#10-four-kinds-of-plugin).

**Tool plugins** (`"tool": true`) live as a tile in **Tools** instead of as an
app, and use this same API; [§1.2](#12-tool-plugins) lists what differs.

## At a glance

| Verb or event | Permission | What it does | See |
| --- | --- | --- | --- |
| `app.info` | — | Handshake: plugin id, granted permissions, appearance, storage, and layout context | [§2](#2-read-verbs) |
| `app.listFonts` | `agent:canvas` | Installed system font family names for canvas font pickers | [§2](#2-read-verbs) |
| `app.context` event | — | Appearance, storage, or layout changed | [§2](#2-read-verbs) |
| `protocols.list`, `protocols.get` | `protocols:read` | Protocol summaries; one protocol in full | [§2](#2-read-verbs) |
| `projects.list` | `projects:read` | Project ids and names | [§2](#2-read-verbs) |
| `samples.list` | `samples:read` | Sample ids, names, and types | [§2](#2-read-verbs) |
| `chemicals.list` | `chemicals:read` | Compound names, molecular weights, pKa values, and forms: inventory plus reference | [§2](#2-read-verbs) |
| `clipboard.readChemical` | `clipboard:read` | Native chemical clipboard image previews, in Sample's format priority; call only for a user-triggered paste | [§2](#2-read-verbs) |
| `notebook.list`, `notebook.get` | `notebook:read` | Notebook summaries; one entry in full | [§2](#2-read-verbs) |
| `storage.get`, `storage.set` | `storage` | The plugin's own JSON blob | [§2](#2-read-verbs), [§3](#3-write-verbs) |
| `settings.get`, `settings.set`, `settings.changed` event | `settings` | Schema-validated preferences shown in Settings → Plugins | [Plugin settings](plugin-settings.md) |
| `notifications.show` | `notifications` | An attributed, transient toast | [§3](#3-write-verbs) |
| `app.setUnsaved`, `app.save` event | — | Join the quit guard for unsaved work | [§3](#3-write-verbs) |
| `app.setHistory`, `app.undo` / `app.redo` events | — | Drive Hikari's undo and redo buttons | [§3](#3-write-verbs) |
| `files.write`, `files.read` | `files` | Files in the plugin's own storage folder | [§3](#3-write-verbs) |
| `serverSync.*` | `server:sync` | Manage the Server Sync plugin's selected folder, connection and background timer | [Server Terminal](../../src/server-terminal/README.md) |
| `downloads.save` | `downloads` | Export bytes through a native save dialog | [§3](#3-write-verbs) |
| `python.run` | `python` | Run Python in a throwaway sandbox | [§3](#3-write-verbs) |
| `notebook.appendResult` | `notebook:write` | Append text or a table to an existing notebook entry | [§3](#3-write-verbs) |
| `notebook.getResultTarget`, `notebook.appendLinkedResult`, `notebook.openResultTarget` | Selected-page grant | Add results to the page selected through a notebook tool | [Selected notebook destination](#selected-notebook-destination-notebookgetresulttarget-notebookappendlinkedresult-notebookopenresulttarget) |
| `app.setLeftRail`, `app.setLeftRailWidth`, `app.setLeftRailFolded` | `layout` | Header rail toggle, shared width, and this plugin's fold state | [§4](#4-layout-and-host-ui-verbs) |
| `app.setModuleContent`, `app.readModuleContext`, `app.openModuleRecord`, `app.moduleContext` / `app.moduleAction` events | `layout` | Plugin content inside native Notebook slots and native record navigation | [§4](#4-layout-and-host-ui-verbs) |
| `app.setWorkspaceTools`, `app.workspaceTool` event | `layout` | Buttons in Hikari's right toolbar | [§4](#4-layout-and-host-ui-verbs) |
| `app.setContextActions`, `app.contextAction` event, `app.readContextAction`, `app.respondContextAction` | `layout` | Actions in the Protocol `…` menu and the PDF selection toolbar, with a one-shot handoff of the selected source | [§4](#4-layout-and-host-ui-verbs) |
| `agent.chat`, `agent.setContext`, `app.setAgentChatExpanded` | `agent:chat` | Submit to, scope, and open or fold the plugin's chat rail | [§5](#5-agent-verbs) |
| `agent.canvas` event, `agent.respond` | `agent:canvas` | Serve the agent's `plugin_canvas` requests | [§5](#5-agent-verbs) |
| `plotly.render` | `agent:canvas` | Render a data plot using Hikari's local Plotly.js bundle | [§5](#5-agent-verbs) |

Verbs reserved for the bundled Gel plugin are not part of this API; see
[`src/plugins/README.md`](../../src/plugins/README.md).

### `serverSync.status`, `serverSync.chooseFolder`, `serverSync.configure`, `serverSync.sync`, `serverSync.pause`, `serverSync.resume`, `serverSync.disconnect` — `server:sync`

`serverSync.*` is restricted to the installed plugin id `server-sync`, with
`server:sync` declared. `serverSync.status` returns redacted settings and transfer state;
`serverSync.chooseFolder` obtains a native folder grant; `serverSync.configure` takes `{ url, clientId,
token, localFolder, intervalSeconds }` (10–604800 seconds). The folder must come
from that picker or the existing saved connection. `serverSync.sync`,
`serverSync.pause`, `serverSync.resume`, and `serverSync.disconnect` manage the
main-process worker. Configuration verifies server
identity before saving; tokens use OS encryption and are never returned. Sync
starts immediately after configure/resume. `sync` starts a run and returns its
current status; poll `status` for completion. The plugin's client gives native
folder selection and connection changes a longer timeout. Disabling/removing the
plugin pauses its worker. See the linked guide for conflict and deletion behavior.
Version 0.4.0 rejects macOS mock Keychain mode and clears legacy macOS tokens.
`status.requiresTokenReset` means the user must rotate the client token on the
server and supply its replacement through `configure`; sync, resume and project
reads are blocked until then. `status.secureStorageAvailable` must be true to
save or use credentials. These protections require the updated Hikari host.
Version 0.2.0 also synchronizes the current Hikari workspace's Chemicals inventory
across all users on the connected server at that same interval. Chemical additions,
edits and deletions update the live app and SQLite writer through a main-document
handshake; chemical data is not sent to the plugin iframe. Open chemical editors
defer incoming updates. `status.sharedChemicalsSupported` reports host support,
and `status.chemicals` reports shared record/change/conflict counts or a retryable
error. Other files retain their separate per-client namespaces.

### `serverSync.projects` / `serverSync.project` / `serverSync.projectFile` — `server:sync`

Version 0.3.0 adds low-level project reading APIs. Since 0.8.0 the UI uses native
Hikari modules instead of a plugin reader. `serverSync.projects` returns `{ protocol, canViewAll,
projects }`. Ordinary clients see their own published projects; an administrator
can grant `projects:read-all` in Server Terminal so the user can view all owners.
`serverSync.project` takes `{ key }` and returns the full published project,
linked record collections and attachment manifest. `serverSync.projectFile`
takes `{ key, path }` and returns `{ path, size, dataBase64 }` after checking the
project permission, exact manifest membership, content hash and byte length.
Every read is authenticated by the host; there is no arbitrary filesystem path
or token in the plugin API. These compatibility calls only read server records.
Use the native module integration below to open projects in Hikari.

Project publication uses a separate main-document request/reply channel, captures
only saved project-related state, and includes project folder contents plus linked
protocol, paper, assay, gel and sequence assets. The existing synchronization
timer publishes changes. `status.projects` reports publication state; files remain
subject to the transfer limits in the Server Terminal guide.

### `serverSync.access` / `serverSync.members` / `serverSync.memberCreate` / `serverSync.memberUpdate` / `serverSync.memberRotateToken` / `serverSync.memberRevoke` — `server:sync`

Version 0.5.0 adds a separate Members module supplied by Server Sync, gated by the server's separate
`members:manage` permission. Updated Hikari reports `status.memberManagementSupported`.
`serverSync.access` returns `{ memberManagement, canManageMembers }` from the
current server capability and permissions. Hide Members unless authorized;
`projects:read-all` does not grant management access. All verbs remain restricted
to the enabled `server-sync` plugin and require a secure saved connection.

`serverSync.members` returns `{ protocol, currentClientId, members }`; each member
has `{ id, name, enabled, createdAt, permissions, revision }`, without tokens or
stored hashes. `memberCreate` takes `{ id, name, permissions }`; `memberUpdate`
takes `{ id, name, permissions, revision }`. The supported permissions are
`projects:read-all`, `members:manage` and `projects:share`. `memberRotateToken` and `memberRevoke`
take `{ id, revision }`. Mutations return `{ protocol, member }`; only create and
rotate add a one-time `credential: { id, token }`. The plugin displays it temporarily
for copying, clears it when dismissed or authorization/connection changes, and
never persists it or mixes it into normal member lists or sync status. The host's
saved connection token is never returned.

The server checks current authorization on every request and under the registry
lock before each change. A stale revision rejects the edit. Revocation retains
files; rotating a token enables an account and invalidates its previous tokens.
Self-revocation, self-rotation and removing one's own management permission
require the server CLI. The module refreshes access every 10 seconds and clears
member data when authorization is lost. The host owns its registry/navigation
entry (`plugin-server-sync-members-view`), verifies access through the trusted
preload API and loads the plugin's `members.html` only for authorized accounts.
Losing access removes the entry from navigation/search, destroys its frame and
returns an active Members workspace to Server Sync. This module requires the
updated host and Server Sync plugin 0.5.0 or newer. No separate window is created.

### `serverSync.projectCatalog` / `serverSync.projectOpen` / `serverSync.projectHome` / `serverSync.workspaceContext` — `server:sync`

Version 0.11.0 makes workflow definitions a server-wide ownerless library and uses per-step assignee avatars. Version 0.10.0 added Workflow module slots. Version 0.9.0 moves native project UI into the plugin through the module-content API. Hikari retains workspace IO, authorization and native record APIs. The plugin supplies
connection, sync and account administration. Notebook’s existing rail lists
visible server projects grouped by owner, and its page header shows the owner’s
name and avatar (initials when no picture is available). The standalone plugin
project reader has been removed. Protocols, Workflow, Papers and other records
use their existing module views and attachment handlers in the same window.

`projectCatalog()` returns the authorized catalog plus `currentClientId` and
`localWorkspaceId`, so the native rail avoids duplicating local projects.
Projects include an authenticated owner profile `{ id, name, avatar }`; full
project reads include enabled project `participants` with the same public fields.
No stored token hashes, permissions or credentials are exposed in profiles.
The host reports `status.nativeProjectViewingSupported`.

`projectOpen({ key })` checks server access and opens the project in Hikari.
Invited editors use the existing dedicated shared checkout. In version 0.12.0,
other authorized viewers stream Notebook content through a session-only native
data provider, without creating a project workspace or importing records. The
return value is `{ opened, key, projectId, context, mode: 'stream' }` for streaming;
editable checkouts also return `storagePath`. Context
contains owner/participant identity, access, server binding and the original
workspace path. It is applied by the trusted main-document bridge. Read-only
views do not replace the profile’s startup workspace and cannot save native edits.
The local workspace continues saving and publishing while remote pages are viewed.
Shared Chemicals retains the original workspace identity and continues syncing its
global inventory independently. Attachments are fetched only when requested.

`projectHome()` returns to the original workspace, including after disconnect.
Unsaved native edits block switching; read-only pages do not create save drafts.
Editable checkout bindings retain the original workspace path across restarts.
The native catalog rechecks access every 10 seconds, refreshes changed read-only
publications, and returns to the original workspace after viewing access is lost.
Opening a published project never merges its record IDs into the private dataset.

### `serverSync.streamPages` / `serverSync.streamPage` / `serverSync.streamAssets` / `serverSync.streamFile` / `serverSync.streamCache` / `serverSync.streamClose` — `server:sync`

Requires updated Hikari, Server Sync 0.12.0 and Server Terminal 0.10.0.
`status.notebookStreamingSupported` identifies host support; the server advertises
`capabilities.notebookStreaming: 1`. These verbs remain restricted to the owning
Server Sync plugin. Native Notebook consumes them through the trusted host bridge.

`workspaceContext().context` includes a `sessionId` for the active streamed view.
Pass that ID with each content operation; a replaced session rejects stale reads.
`streamPages({ key, revision, sessionId, cursor?, limit?, query? })` returns a bounded page
index with `{ protocol, key, revision, project, owner, participants, publishedAt,
items, total, nextCursor }`. Items contain page identity/title/state/timestamps,
without page bodies or attachments. `streamPage({ key, revision, sessionId, id })` returns
one `entry`, its `notebookProtocol`, related result records and referenced file
descriptors. `streamAssets({ key, revision, sessionId, cursor?, limit?, query? })` lists file
descriptors; `streamFile({ key, revision, sessionId, path })` fetches one authorized file as
`{ path, size, dataBase64, cached }`. Content calls are bound to the active streamed
project and revision. Lists default to 100 items and cap at 200; stale revisions
reject with HTTP 409 and require refresh. Remote Notebook records remain outside
normal app state, persistence, project publication and global read-only save guards.
`streamClose({ sessionId })` closes only that matching view and cancels its pending
requests. Native local navigation calls it automatically; an old session cannot
close a newer view.

`streamCache({ limitMiB?, clear? })` configures or inspects the managed attachment
cache and returns `{ limitMiB, bytes, files }`. The default is 256 MiB, adjustable
from 16–2048 MiB. Content is keyed by server/account and digest, checked for
integrity, and evicted by last use. Files larger than the cache budget can be
previewed without retaining a cache entry. Every cache access is authorized online;
revocation closes the view and clears cached attachments. `clear: true` deletes
only this managed cache, never original workspace files or server content.

HTTP read endpoints are `GET /v1/notebook`, `GET /v1/notebook/page`, and
`GET /v1/notebook/assets`, with the same query fields. Files use the existing
revision-checked `/v1/projects/file` endpoint. All endpoints recheck project access.
This release streams read-only Notebook viewing; offline pinning and editing
streamed projects are deferred. Joined editable checkouts retain existing behavior.

Owners and sharing managers use **Share** in the Notebook header. Invited editors
assign steps, start/select runs and execute them in native **Workflow**. Native
conflict resolution controls live in Notebook’s member header. Previous low-level
project/workflow APIs remain available for compatible clients.

### `serverSync.templateLibrary` — `server:sync`

Version 0.11.0 provides an ownerless, server-wide workflow template library.
Every enabled account may read, add, update and delete shared definitions;
project invitations and Members administration are not required. The native
Workflow module lists templates without an owner avatar or member grouping.
Assignments belong to individual run steps, whose dots show the assignee's photo
or initials. Templates contain no owner, project binding, run results or default
assignees. Project access still governs collaboration on actual runs.

`templateLibrary({ changes?: [{id,base,baseHash,value}] })` exchanges definitions
with Server Terminal 0.9.0+. Omitting `changes` reads the library. `baseHash` is
the SHA-256 canonical base, or null for a new record. A null value deletes a
record. Definitions include bounded protocol instruction snapshots so another
user can use the template without importing unrelated protocols. The response
contains `{protocol,entries,participants,uploaded,conflicts}`. Public participant
profiles include only ID, name and avatar. Conflicting structural changes preserve
a shared conflict copy. Private records and credentials are excluded.

The host also synchronizes this library automatically through the trusted
main-document record bridge at the configured interval. `status.templates` reports
record, publication and conflict counts, and `status.sharedWorkflowTemplatesSupported`
reports host support. Open template editors defer incoming updates, and changes
made during a request are retained. Definitions remain available across native
project workspace switches. This requires the updated Hikari host.

### `serverSync.workflows` / `serverSync.workflow` / `serverSync.workflowChange` — `server:sync`

Version 0.7.0 adds workflow execution APIs. Version 0.8.0 uses the native
Workflow module for execution and per-run assignments. These verbs are restricted to the Server Sync plugin and require server
`capabilities.workflowCollaboration: 1`. The host reports
`status.workflowCollaborationSupported`. Existing project viewing/editing access
applies; assignments are coordination metadata, with no extra global permission.

`workflows({ projectKey })` returns `{ protocol: 1, projectKey, workflows }` with
workflow `{ id, name, runCount }` summaries. `workflow({ projectKey, workflowId })`
returns the run board: `currentClientId`, `canEdit`, enabled project `participants`
(`{ id, name }` only), `blocks` with plain instructions/protocol field labels,
`branches`, `structureRevision`, `revision`, `projectRevision`, and `runs`.
Each run has `id`, `name`, `notes`, `revision`, `createdBy`, `activeBranchRootIds`,
progress counts and steps. Steps include per-run `assigneeId`, `status`, `values`,
`result`, `revision`, `actionable`, `active`, dependencies, actor IDs/timestamps,
attachment names and the linked Notebook ID. Definitions are edited in native
Workflow; these APIs never change the graph or template.

`workflowChange({ projectKey, workflowId, action, ... })` returns the updated board
plus `changedRunId`. Supported actions:

- `startRun`: `name`, optional `notes`/`activeBranchRootIds`, `structureRevision`.
- `assign`: `runId`, `blockId`, `assigneeId` (empty clears), step `revision`.
- `claim`: `runId`, `blockId`, step `revision`; claims only an unassigned/self-assigned step.
- `updateStep`: `runId`, `blockId`, `status`, step `revision`, optional `result`,
  `values` string map and `assigneeId`. Status is `not_done`, `pending`, `completed`
  or `failed`. Saved results update the linked Notebook page in the same commit.
- `branches`: `runId`, run `revision`, `activeBranchRootIds`.

The server checks current editing access, recipients, graph dependencies and
revision under the project queue and account lock. A stale step rejects with 409;
independent steps can be saved concurrently. Reopening an upstream step requires
resetting progressed downstream steps first; disabling a progressed branch also
requires resetting it. Per-run assignment/actor metadata survives native model
normalization. Full project edits can still change this metadata; it is not an
immutable audit record. Native module editors participate in Hikari’s normal save and quit guards.
Shared edits synchronize through the normal project checkout and preserve conflicts.

HTTP routes are `GET /v1/workflows?projectKey=...`,
`GET /v1/workflows/view?projectKey=...&workflowId=...`, and
`POST /v1/workflows/change` (same change input, 1 MiB body limit). Each workflow
allows 1,000 steps, 5,000 links, 1,000 runs, 10,000 total run steps and 8 MiB
responses/publications; results allow 100,000 characters and values allow 200
string fields of 10,000 characters each.

### `serverSync.projectSharing` / `serverSync.projectShare` / `serverSync.projectJoin` / `serverSync.projectResolve` — `server:sync`

Version 0.6.0 adds sharing with multiple editable participants. Project catalogs
and reads include `canShare`, `canEdit`, `access` and `collaborative`. Owners can
manage invitations for their projects; `projects:share` allows managing invitations
for any owner. Invited accounts can read and edit, while `projects:read-all` alone
does not allow editing or sharing. Every operation rechecks authorization.

`projectSharing({ key })` returns `{ protocol, key, ownerId, revision, members }`.
Members contain only `{ id, name, enabled }`. `projectShare({ key, revision,
members })` replaces the invitation list with up to 1,000 enabled client IDs;
existing revoked accounts can be removed, and the owner is implicit. The sharing
revision is independent from the project content revision.

`projectJoin({ key })` opens or resumes an editable checkout as a native Hikari
workspace in the existing window. It returns `{ opened, key, storagePath }`;
the bridge does not return project files or native state to the plugin during
import. The main process materializes assets and the trusted main-document
handshake switches/apply-saves structured records. The original workspace is
preserved. `status.projectCollaborationSupported` indicates host support and
`status.collaboration` reports the active checkout's `key`, `state`, revision
and conflict count/paths. Sync now and the normal timer synchronize the checkout.

`projectResolve({ key, choice })` accepts `local` or `remote` to resolve only
conflicting changes in the active checkout. Independent edits combine, and the
rejected record/file proposals are archived. Unsaved editor drafts or edits made
during the exchange block incoming application. Access removal blocks future
server reads and writes while keeping local files.

---

## 1. The client

Copy [`examples/plugins/notebook-results/hikari.js`](../../examples/plugins/notebook-results/hikari.js)
into your plugin folder. It wraps the raw protocol in promises:

```html
<script src="./hikari.js"></script>
<script src="./main.js"></script>
```

```js
const { hikari } = window.HikariPlugin;

const entries = await hikari.call('notebook.list');
await hikari.call('notebook.appendResult', { entryId: entries[0].id, text: 'done' });
```

The client remains a classic script and works in all local and served plugins.
Both kinds now use loopback delivery and may also load relative ES modules; see
[plugin-system.md §5.4](plugin-system.md#54-loading-local-scripts).

`hikari.call(verb, params)` resolves with the verb's result or rejects with an
`Error` carrying the host's message. Calls time out after 10 s — the host
stays silent for unregistered frames (§6), so without a timeout a call from a
disabled plugin, or from the page opened directly in a browser, would hang
forever. The client rejects immediately for an empty verb, non-object params,
an unavailable parent frame, or a value that `postMessage` cannot clone.

The 10 s budget is for "nobody is listening", which is answered in
milliseconds or never. Verbs that wait on a person, on megabytes of disk I/O,
or on a subprocess get 10 minutes instead — `downloads.save`, `files.write`,
`files.read`, and `python.run`. There is no cancel message, so a client that
gave up early would report failure for work the host goes on to finish.

`hikari.on(event, listener)` subscribes to host events and returns an
unsubscribe function. The events are `app.context` (§2.1), `app.save` (§3.1),
`app.undo` / `app.redo` (§3.2), `app.workspaceTool` (§4.1),
`app.contextAction` (§4.2), `settings.changed` ([plugin settings](plugin-settings.md)), and `agent.canvas` (§5.1). `app.context` and
`app.save` go to every registered frame, undo and redo to the focused frame,
and `settings.changed` only to frames belonging to the plugin whose preferences
changed. The rest go to the frame that registered the tool or action, or that
holds `agent:canvas`.

### 1.1 The raw protocol

If you would rather not use the client, the wire format is:

```js
// plugin -> host  (always to window.parent, targetOrigin '*')
{ hikari: 1, id: "<your correlation id>", verb: "notebook.list", params: {} }

// host -> plugin
{ hikari: 1, id: "<same id>", ok: true,  result: <json> }
{ hikari: 1, id: "<same id>", ok: false, error: "<message>" }

// host -> plugin event
{ hikari: 1, event: "app.context", payload: <json> }
```

`hikari: 1` is the protocol marker; messages without it are ignored in both
directions, so the channel coexists with any other `postMessage` traffic on the
page. `id` is opaque to the host and echoed back verbatim — generate whatever
you like, but make it unique per in-flight call.

Replies and host events target the plugin's assigned loopback origin explicitly.
Access control checks both `event.source` and `event.origin`; a message from a
replacement origin revokes the frame grant. An in-flight reply cannot be
delivered to another origin after navigation.

### 1.2 Tool plugins

A plugin whose manifest sets `"tool": true` is not an app of its own. Hikari
adds it as the last tile in **Tools** and shows its frame in that tile's panel,
below a host-drawn head with the plugin's name and description
([plugin-system.md §1.7](plugin-system.md#17-a-tool-lives-in-tools)). The
client, wire format, and access control are unchanged. What differs:

| Verbs | In a tool plugin |
| --- | --- |
| `chemicals.list`, `notebook.*`, `storage.*`, `files.*`, `downloads.save`, `python.run`, `notifications.show` | Work as documented. These are the usual building blocks of a tool. |
| `app.info`, `app.context` | Same payload. `layout.leftRail` describes the shared rail, which Tools draws, not the plugin. |
| `app.setUnsaved`, `app.save` | Same. |
| `app.setHistory`, `app.undo` / `app.redo` | Hikari's undo and redo buttons drive the frame while its panel is the visible tool. |
| `agent.canvas`, `agent.respond` | Same. Requests reach the frame whether or not its panel is shown. |
| Everything gated on `layout` or `agent:chat` | Refused at install: the manifest is rejected. Tools owns its rail and right toolbar and has no chat rail, so these verbs would have nothing to drive. |

Draw only the tool's controls. The head already shows the title, so do not
repeat it; keep page padding to a few pixels and the background transparent,
and set `color-scheme` from `app.info.appearance.mode` so form controls follow
Hikari's day and night modes. The frame fills the tool area and is at least
420 px tall.

[`examples/plugins/cell-seeding`](../../examples/plugins/cell-seeding/) is the
reference tool. It turns a hemocytometer count into a plate-seeding plan,
remembers plate settings with `storage`, suggests cell lines from
`samples.list`, and saves the plan to a page chosen from `notebook.list` with
`notebook.appendResult`. Its math is in a separate `seeding.js` with a
`node seeding.js` self-check. [`buffer-ratio`](../../examples/plugins/buffer-ratio/)
is the minimal `chemicals.list` tool.

---

## 2. Read verbs

### `app.listFonts` — `agent:canvas`

`await hikari.call('app.listFonts')` returns `{ families: ['Arial', 'Menlo', ...] }`
for plugins with `agent:canvas`. The host enumerates installed fonts and returns
sorted, unique family names (up to 100 characters per name). It shares successful
discovery across canvas plugins and retries failed or empty reads. Font bytes,
file paths, and `FontData` objects are never exposed. Plugins retain their own
bundled fonts and free-form entry if an older host rejects this verb. This does
not grant the plugin iframe the browser's `local-fonts` permission.

### `app.info` — *no permission required*

Handshake and self-inspection. Use it to confirm the plugin is running inside
Hikari and to see what it was actually granted.

```js
await hikari.call('app.info');
// {
//   host: 'hikari',
//   pluginId: 'notebook-results',
//   permissions: ['notebook:read', 'notebook:write'],
//   appearance: { mode: 'day', fontSize: 16 }, // mode: 'day' | 'night'
//   storage: { configured: true },
//   layout: {
//     leftRail: { width: 280, min: 240, max: 400, mobileBreakpoint: 980, foldable: true, folded: false, headerToggleAvailable: true },
//     agentChatRail: { expanded: false, available: true },
//     workspaceTools: { available: true, icons: ['pointer', 'lasso', /* … */ 'crop', 'fit'] }
//   }
// }
```

The storage value is deliberately a boolean. It lets a plugin disable file
actions without revealing the user's storage path.

`layout.leftRail` is safe presentation context for plugins that draw their own
two-pane workspace. It reports the host's current persisted rail width and
clamping limits. `foldable` indicates that the host supports folding; `folded`
is the saved preference for the calling plugin's rail. Folding is independent
per plugin, while expanded widths stay shared. This context exposes no host DOM.
`headerToggleAvailable` indicates support for registering a plugin's rail with
the header button through `app.setLeftRail` (§4).
`layout.agentChatRail.expanded` reports whether the host's chat rail is open
for the active workspace. Opening, folding or navigating between workspaces
publishes an `app.context` event with `changed:"layout"`. Plugins can use this
to hide a redundant composer while keeping figure controls visible.
`layout.agentChatRail.available` is `false` while Codex is not connected in
Settings; the host then hides its chat and AI actions, and `agent.chat` returns
`{ok:false,reason:"unavailable"}`, so hide any prompt UI too. Connecting or
disconnecting publishes the same `changed:"layout"` event.
`layout.workspaceTools.available` is `true` when the host has the shared right
toolbar used by `app.setWorkspaceTools` (§4). `layout.workspaceTools.icons`
lists the icon names accepted by that host. Older hosts omit this list and
support the icons in §4 except `crop`; use `fit` for Crop on those hosts.

### 2.1 `app.context` event — *no permission required*

The host pushes the same safe `appearance`, `storage`, and `layout` context
when any of them changes. `changed` identifies the part that triggered the
event:

```js
const unsubscribe = hikari.on('app.context', ({ appearance, storage, layout, changed }) => {
  document.body.dataset.appearanceMode = appearance.mode;
  saveButton.disabled = !storage.configured;
  document.documentElement.style.setProperty('--shared-left-rail-width', `${layout.leftRail.width}px`);
});
// payload: { appearance: {...}, storage: {...}, layout: {...}, changed: 'appearance' | 'storage' | 'layout' }
```

Call `app.info` for the initial snapshot; use the event to stay synchronized.
The event does not expose protocols, notebook records, or other mutable app
data.

### `protocols.list` — `protocols:read`

Summaries of all protocols, capped at 500.

```js
// [{ id, name, purpose, updatedAt }, …]
```

### `protocols.get` — `protocols:read`

One protocol in full. Rejects if `id` does not exist.

```js
await hikari.call('protocols.get', { id: 'p_123' });
// {
//   id, name, purpose,
//   materials: [...],          // as stored by the protocol editor
//   steps: [...],              // ordered; each step carries its own id and text
//   troubleshooting: '',
//   createdAt, updatedAt       // ISO 8601
// }
```

`materials` and `steps` are passed through as stored rather than reshaped, so
treat them as loosely typed and read defensively. The protocol editor's
canonical draft shape is in
[`protocol/draft-utils.js`](../../src/renderer/modules/protocol/draft-utils.js).

### `projects.list` — `projects:read`

```js
// [{ id, name }, …]
```

### `samples.list` — `samples:read`

```js
// [{ id, name, type }, …]
```

### `chemicals.list` — `chemicals:read`

The compounds Hikari's own Buffer Preparer suggests: the user's inventory
chemicals merged, by case-insensitive name, with Hikari's reference buffer
compounds. An inventory record wins field by field, and the reference list
fills what it leaves blank. The list is sorted by name and not capped, so a
lookup never misses a reagent late in the alphabet.

```js
await hikari.call('chemicals.list');
// [{ name: 'HEPES', mw: 238.3, pKa: 7.48, form: 'solid', category: 'Good buffer', source: 'reference' },
//  { name: 'Tris base', mw: 121.14, pKa: 8.06, form: 'solid', category: 'CAS 77-86-1', source: 'inventory' }, …]
```

| Field | Notes |
| --- | --- |
| `name` | Display name, at most 200 characters. Match it case-insensitively. |
| `mw` | Molecular (formula) weight in g/mol, or `null` when unknown. |
| `pKa` | Buffering pKa, or `null`. |
| `form` | `solid` or `liquid`, inferred from the inventory record's form or unit. |
| `category` | `CAS <number>` for an inventory record that has one; otherwise a short group such as `Good buffer`. |
| `source` | `inventory` when the name matches one of the user's chemicals, otherwise `reference`. |

Only these fields cross the bridge. Storage locations, quantities, and other
inventory columns stay in Hikari.

### `clipboard.readChemical` — `clipboard:read`

Call in response to a user paste action. Reuses Sample's native clipboard reader
and image format priority, including ChemDraw's available image previews.

```js
const clipboard = await hikari.call('clipboard.readChemical');
// null when native clipboard access is unavailable; otherwise:
// { vectors: [{ svg: '<svg...>', source: 'pdf' }], images: ['data:image/png;base64,...'], formats: ['public.pdf', ...], text: '' }
```

`vectors` contains original SVG or single-page PDF vector drawings converted to
SVG paths. PDF text uses font outlines; unsupported drawing operations fail that
conversion instead of approximating the chemical structure. `vectorError` gives
the reason when conversion failed. `images` contains fallback previews. Native CDX bytes
and unrelated clipboard text are omitted. `text` is included only for Figura's
own serialized component clipboard format, so it can retain editable copying.
An empty image list means no supported preview was available; it does not
convert native chemical data into a new molecular drawing. Requires a local
plugin with the permission in its installed record; re-add an existing plugin
folder to grant a newly declared permission.

### `notebook.list` — `notebook:read`

Summaries of all notebook entries, capped at 500.

```js
// [{ id, experimentName, protocolId, projectId, savedAt }, …]
```

### `notebook.get` — `notebook:read`

One entry in full. Rejects if `id` does not exist.

```js
await hikari.call('notebook.get', { id: 'n_123' });
// { id, experimentName, protocolId, projectId, resultText, resultTables, savedAt }
```

### `storage.get` — `storage`

The plugin's own persisted blob, or `null` if it has never written one.

```js
await hikari.call('storage.get');
// { value: { records: [...] } | null, limit: 1000000 }
```

`limit` is the cap `storage.set` enforces, in characters. Read it rather than
hard-coding the number — showing the user how full they are is the difference
between a save that fails and a save they saw coming.

### `settings.get` — `settings`

Returns `{ values }`: this plugin's declared preferences with defaults applied.
Declare a `settings` schema in `plugin.json` to show host-rendered controls in
**Settings → Plugins → Preferences**. See [plugin-settings.md](plugin-settings.md).

```js
const { values } = await hikari.call('settings.get');
const unsubscribe = hikari.on('settings.changed', ({ values }) => applyPreferences(values));
```

`settings.changed` carries `{ values }` after a successful change from the host
UI or `settings.set`. Only this plugin's registered frames with the `settings`
permission receive it. Call `settings.get` for the initial snapshot.

---

## 3. Write verbs

### `notifications.show` — `notifications`

Asks Hikari to show a transient host toast. Use it for a user-relevant success
or recoverable error after an operation finishes, not as a progress log.

```js
await hikari.call('notifications.show', {
  message: 'Export complete.',
  type: 'success',
  durationMs: 5000
});
// { shown: true, type: 'success', durationMs: 5000 }
```

| Param | Type | Notes |
| --- | --- | --- |
| `message` | string | Required, non-empty after trimming, at most 1,000 characters. Rendered as text; HTML is never accepted or interpreted. |
| `type` | string | Optional: `success` (default) or `error`. These are the two states supported by Hikari's shared notification system. |
| `durationMs` | integer | Optional. Defaults to 5,000; allowed range is 1,000–15,000 ms. |

The host prefixes the installed plugin name (for example,
`Plugin My Plugin: Export complete.`), so plugin-generated notices remain visibly
attributed and cannot masquerade as an unlabeled Hikari message. The plugin
cannot choose markup, position, colors, actions, or stacking behavior.

Hikari keeps one shared toast: a newer message replaces the current one. An
identical message repeated while visible does not restart its timer. The toast
uses the host's `role="status"` / `aria-live="polite"` surface and disappears;
it is not stored in history and cannot be used for a confirmation that requires
an answer. Keep durable state in the plugin UI or notebook instead.

A headless service may call this verb if it declares `notifications`; Hikari,
not the hidden service frame, renders the toast. This does not give the service
a view. The `dna-importer` example converter ([service-plugins.md](service-plugins.md)) deliberately does not request
the permission and emits no conversion-progress notification.

### `app.setUnsaved` — *no permission required*

Reports that the frame is holding unsaved work, so a plugin can block the
window close the same way a built-in editor does.

```js
await hikari.call('app.setUnsaved', { unsaved: true });
// { unsaved: true }
```

| Param | Type | Notes |
| --- | --- | --- |
| `unsaved` | boolean | Anything other than `true` clears the flag. |

**Do not reach for `beforeunload` instead.** A subframe that cancels it vetoes
the whole window close in Electron, with no dialog and no error — the red X
simply stops working. Push the flag up and let the host ask.

With the flag set, the host names the plugin (by its manifest `name`) in the
unsaved-changes dialog at quit time and offers to save it. Workspace cloud sync
also refuses to start until the flag clears.

### 3.1 `app.save` event — *no permission required*

```js
hikari.on('app.save', ({ pluginId }) => {
  save().finally(pushUnsavedState);   // push app.setUnsaved either way
});
```

Sent when the user chooses to save at quit time. The protocol has no host->plugin
request, so this is a broadcast and every registered frame receives it — read
`pluginId` if you ship more than one.

There is no reply: the host watches for your next `app.setUnsaved` and treats a
clearing push as "saved". If nothing arrives within 15 s it stops waiting and
reports the plugin as still blocking the quit — so push after a *failed* save
too, rather than staying silent for the full timeout.

### `app.setHistory` — *no permission required*

Reports the frame's own undo/redo depth so the host's global history buttons can
drive it. Nothing here is inferred: the host cannot see inside the frame, so the
plugin volunteers this the same way it volunteers `app.setUnsaved`.

```js
await hikari.call('app.setHistory', { canUndo: true, canRedo: false });
// { canUndo: true, canRedo: false }
```

| Param | Type | Notes |
| --- | --- | --- |
| `canUndo` | boolean | Anything other than `true` is `false`. |
| `canRedo` | boolean | Same. |

The buttons follow focus. The host remembers the last focused plugin frame and
reads the depth *that* frame reported, so a frame the user is not editing in
does not light them up. A plugin's shared workspace toolbar (§4.1) also selects
that editor as the history target; clicking Hikari's system history buttons
keeps that target. Switching views or removing the frame releases the claim.
Plugins can use these system buttons without adding their own undo/redo controls.

### 3.2 `app.undo` / `app.redo` events — *no permission required*

```js
hikari.on('app.undo', () => controller.undo());
hikari.on('app.redo', () => controller.redo());
```

Sent to one frame — the focused one — rather than broadcast. The payload is
empty; the command is the event name.

**You still need your own keyboard handler.** Key events inside a focused frame
never reach the host document, so Cmd/Ctrl+Z is yours to bind. These events only
cover the host's toolbar buttons.

### `storage.set` — `storage`

Replaces the plugin's blob. This is how a plugin keeps records of its own
instead of pushing everything it produces into the notebook.

```js
await hikari.call('storage.set', { value: { records: [record, ...previous] } });
// { bytes: 17240, limit: 1000000 }
```

| Param | Type | Notes |
| --- | --- | --- |
| `value` | any JSON | Required. Replaces the whole blob — read, modify, write back. `null` clears it. |

Omitting `value` is rejected. Clearing is therefore always explicit:
`hikari.call('storage.set', { value: null })`.

Rules that matter:

- **Namespaced by frame identity.** A plugin reads and writes only its own
  slice; there is no key parameter, so there is nothing to pass to reach
  another plugin's data.
- **Capped at `limit` characters of JSON**, and a write over the cap is
  rejected with the size in the error while leaving the previous value intact.
  The cap is not politeness: every plugin's blob rides inside app state, which
  is a single `localStorage` record, so one oversized blob would break *every*
  later save app-wide.
- **JSON only.** The value is round-tripped through `JSON.stringify` before it
  is stored, so a `Map`, `Date`, or `Blob` that survived the structured clone
  does not survive the write. Anything cyclic is refused outright.
- **Removing the plugin in Settings does not erase the blob**, so re-adding a
  plugin finds its records where they were.

The blob is the right place for what the plugin owns — its records and cache.
Preferences displayed in Hikari Settings use `settings.get` / `settings.set`
instead; their separate store cannot be overwritten by a blob save. The blob
is the wrong place for what the *user* owns: results
they will look for later belong in the notebook, where the rest of the app can
see them. It is also the wrong place for anything measured in megabytes; that
is what `files.write` is for.

If persisting `storage.set` fails (for example, the app-wide browser storage
quota is exceeded), the previous plugin value is restored before the call
rejects. A rejected deletion also retains the previous value.

### `settings.set` — `settings`

```js
await hikari.call('settings.set', { values: { defaultFormat: 'svg' } });
// { values: { defaultFormat: 'svg', /* other declared preferences */ } }
```

Patches only the supplied keys in this plugin's preferences. Unknown keys,
wrong types, and values outside the schema's constraints reject the entire
patch. A failed persistence restores the previous state and sends no event.
Unchanged values cause no save or event. This API grants no access to global
Hikari settings or other plugins. See [plugin-settings.md](plugin-settings.md).

### `files.write` / `files.read` — `files`

A folder on disk, under the user's storage root, for data a capped JSON blob
cannot hold — images above all.

```js
const { path } = await hikari.call('files.write', {
  path: 'Gels/run-3/source.png',
  dataBase64: base64Png
});
const { dataBase64 } = await hikari.call('files.read', { path });
```

| Param | Type | Notes |
| --- | --- | --- |
| `path` | string | Required. **Relative**, always. Resolved under the plugin's own folder. |
| `dataBase64` | string | `files.write` only. Required, up to 24 000 000 characters (~18 MB). |

- **The plugin never learns where its folder is.** Every path is relative and
  resolved by the host to `<storage root>/Plugins/<plugin id>/`. Absolute
  paths, `..` segments, drive letters, backslash separators, and null bytes are
  rejected before I/O. Dedicated main-process plugin handlers also reject
  symbolic links in every path component beneath the configured storage root.
- **`files.write` returns the relative path that was written.** Writing the same
  path atomically replaces that file. Store the returned path and read with it.
- **The base64 must be canonical and the host write must succeed.** Invalid
  base64 is rejected before IPC, and disk or permission failures reject the
  promise. Never mark a record saved until this call resolves.
- **A storage folder must be configured.** With none set in Settings, both
  verbs fail with a message saying so rather than writing somewhere else.
- Nothing here lists, deletes, or moves files. Keep your own index of what you
  wrote, in `storage`.

### `downloads.save` — `downloads`

Exports plugin-owned bytes through a native save dialog. The plugin suggests a
file name, but the user chooses the destination; the iframe never receives a
filesystem path and does not need the broad `allow-downloads` sandbox token.

```js
const dataBase64 = btoa('lane,band\n1,1\n');
await hikari.call('downloads.save', {
  fileName: 'gel-bands.csv',
  dataBase64
});
// { saved: true, fileName: 'gel-bands.csv' }
// or { saved: false, canceled: true }
```

| Param | Type | Notes |
| --- | --- | --- |
| `fileName` | string | Suggested name only; sanitized by the host. |
| `dataBase64` | string | Required, up to 24 000 000 characters (~18 MB). |

Cancellation is a successful user choice, not an exception. Write failures are
returned as normal host API errors.

### `python.run` — `python`

Runs Python in the host's sandbox and returns what it printed. Each call gets
its own throwaway directory, which is deleted when the run ends — nothing
persists between calls, so this is for computation, not storage.

```js
const result = await hikari.call('python.run', {
  code: [
    'import pathlib, statistics',
    'values = [float(v) for v in pathlib.Path("bands.csv").read_text().split()]',
    'print(statistics.mean(values))',
    'pathlib.Path("mean.txt").write_text(str(statistics.mean(values)))'
  ].join('\n'),
  files: [{ path: 'bands.csv', content: '1.5\n2.5\n3.5\n' }],
  readbackPaths: ['mean.txt']
});
// { ok: true, status: 'ok', stdout: '2.5\n', stderr: '', exitCode: 0,
//   timedOut: false, error: '', files: [{ path: 'mean.txt', content: '2.5', truncated: false }] }
```

| Param | Type | Notes |
| --- | --- | --- |
| `code` | string | Required, up to 200 000 characters. Runs as `main.py`. |
| `files` | array | Optional input files, up to 32, 4 000 000 characters of content total. Each `{ path, content }`, path **relative**. |
| `readbackPaths` | array | Optional relative paths to read back after the run, up to 20. |
| `timeoutMs` | number | Optional, clamped by the host to 500–15 000 ms. |

- **A failed run is not a rejected promise.** Non-zero exits, timeouts, and
  tracebacks come back as `ok: false` with `stderr` and `status` filled in. The
  promise rejects only for bad params or a host with no Python installed.
- **Paths are relative and confined to the run directory**, the same rule as
  `files.*`. Absolute paths and `..` segments are rejected; the plugin never
  learns where the directory is, and cannot reach its own plugin folder from
  inside a run. Move bytes in through `files` and out through `readbackPaths`.
- **The run can write only in its directory and temp.** Writing any other file
  fails with `PermissionError`, in child processes too; reads and the network
  are not restricted. On Windows the sandbox is Codex's, so `python.run` fails
  until Codex is set up in Hikari.
- **`stdout`/`stderr` are capped at 120 000 characters** and readback content at
  60 000 per file. Print a summary, not a dataset.
- **The host's interpreter path, run id, and pid are not returned.** If you need
  to know whether Python exists at all, make a trivial call and check `ok`.
- **This grant is a subprocess, not a file read.** It is deliberately not
  covered by `files` or `storage`; a plugin must ask for `python` by name and
  the user sees it on the plugin's row in Settings before enabling it.

### `notebook.appendResult` — `notebook:write`

Appends results to an **existing** notebook entry with `notebook:write` permission.

```js
await hikari.call('notebook.appendResult', {
  entryId: 'n_123',
  text: 'ImageJ: attached 24 measurement rows.',   // optional
  table: {                                          // optional
    title: 'ImageJ measurements',
    columns: [
      { field: 'area', title: 'Area' },
      { field: 'mean', title: 'Mean' }
    ],
    rows: [
      { id: 'row_1', area: '120.5', mean: '88.21' },
      { id: 'row_2', area: '98.0',  mean: '91.44' }
    ]
  }
});
// { id: 'n_123', appendedText: true, appendedTable: true }
```

| Param | Type | Notes |
| --- | --- | --- |
| `entryId` | string | Required. Must match an existing entry. |
| `text` | string | Optional. Appended to the notebook record's `result` after a blank line, preserving the complete existing text. The read API exposes it as `resultText`. |
| `table` | object | Optional. Appended to `resultTables`. |

At least one of `text` / `table` must be present, otherwise the call is
rejected — a no-op write that reports success is worse than an error.

**Table shape.** `columns` is required and must contain at least one entry with
a non-empty `field`; a table with no usable columns is dropped and the call
fails. `field` must be a plain identifier (letters, digits, underscore) — it is
the key each row is read by, so `"Mean Gray"` and `"%Area"` must be sanitized
first (see [`parse-results.js`](../../examples/plugins/notebook-results/parse-results.js) for a worked example, including field-name collisions). Every row should carry an
`id`, and cell values are stored as strings. The table is passed through
`normalizeNotebookResultTable()` from
[`notebook-result-tables.js`](../../src/renderer/lib/notebook-result-tables.js),
the same normalizer the notebook UI uses, so anything it renders is valid here.

After a successful write the host persists state and re-renders the notebook
and its dependent views — the user sees the new rows without reloading.

### Selected notebook destination: `notebook.getResultTarget`, `notebook.appendLinkedResult`, `notebook.openResultTarget`

The notebook's **Flow results** tool saves the open page and grants its selected
Flow Cytometry frame access to that page. The frame receives a
`notebook.resultTarget` event and calls `notebook.getResultTarget`, which returns
`{ token, name }`, or `null` before the user selects a destination. It receives
no notebook-wide read or write permission.

`notebook.appendLinkedResult` takes `{ token, text?, table?, image? }`.
`table` has the same shape as above; `image` is `{ name, dataBase64 }`, containing
a PNG capped at 24,000,000 base64 characters. Images are copied into the
selected page's `ResultFiles` folder and recorded as ordinary notebook
attachments. At least one result is required. The host chooses the destination;
the plugin cannot supply a page ID or file path. Changing the destination,
deleting the page, disabling the plugin, or replacing its registered frame
invalidates the old token. Writes preserve existing page content and are serialized.

`notebook.openResultTarget({ token })` reopens the saved destination page and
returns to Notebook. The standard client gives result writes the same extended
timeout as file writes. A plugin cannot request a destination grant in its manifest;
the grant starts only from the host's notebook tool.

---

## 4. Layout and host UI verbs

These verbs let a plugin fit into Hikari's shell without touching host DOM. The
plugin keeps its own editor, panels, and state; Hikari renders only what a call
describes — text labels and icons from its own catalog — and sends
interactions back to the frame and origin that registered them. No field takes
HTML or SVG, and unknown fields are rejected. Workspace tools and context
actions are registered per frame: each call replaces that frame's previous set,
and Hikari drops the set when the frame's origin grant is revoked (§6).

Older hosts answer `Unknown verb "…"`. Keep a local fallback — your own toolbar
or entry point — and switch to the host surface once a call succeeds.

A tool plugin cannot declare `layout`; Tools owns these surfaces (§1.2).

### `app.setModuleContent`, `app.readModuleContext`, `app.openModuleRecord` — `layout`

`app.setModuleContent({ module, rail, header, panel, details? })` supplies
plugin-owned content inside Notebook (`module: 'notebook'`) or Workflow
(`module: 'workflow'`). Workflow’s `details` slot mounts inside the selected
process’s right panel and remounts when native execution controls redraw. Each optional slot accepts one widget or
`null` to remove it. The header shares the page actions row; `panel` sits below
it and `rail` extends the project list. Replacing content affects only the calling
frame and module. Setting one module keeps contributions in the other module.
Unregistering a frame removes all of its module content and toolbar items.
Use `placement: 'toolbar'` on identities and buttons to place them directly
beside native page actions, in declaration order. Toolbar-only headers do not
reserve a separate header row. Omit `detail` for an avatar and name alone.
Set `nameDisplay: 'hover'` on an identity for a visible, keyboard-focusable avatar
whose name appears on hover or keyboard focus. Use a normal identity in Workflow’s
`details` slot to keep both avatar and name visible in the right panel.

Widgets are JSON objects with a `type` and these fields:

| Type | Fields |
| --- | --- |
| `row`, `stack` | `children: Widget[]` |
| `text` | `text: Label` |
| `identity` | `name: Label`, optional `detail: Label`, `avatar`, `placement: 'toolbar'`, `nameDisplay: 'hover'` |
| `group` | `name: Label`, optional `avatar`, `children: Widget[]` |
| `button` | `id`, `label: Label`, optional `disabled`, `variant: 'plain' / 'primary' / 'item' / 'icon'`; icon variant requires `icon: 'refresh'`; optional `placement: 'toolbar'` |
| `form` | `id`, `instance`, `fields: [{id,label,value,maxLength}]`, optional `children`, `disabled`, `submit: {id,label}` |
| `nativeTree` | No fields; mounts the native Notebook page tree or Workflow template list only when the active workspace belongs to this plugin's host provider |

A Label is a literal string or an object with `en` and optional `es`, `zh-Hans`,
`zh-Hant`, `ja` translations. Locale changes update labels without losing form
input. `avatar` is an optional PNG/JPEG/WebP data URL (180,000 characters maximum).
HTML, scripts, styles, DOM selectors, remote image URLs and unknown fields are
rejected. Limits are 8 MiB serialized content, 25,000 widgets, depth 8, labels of
4,000 characters, 20 fields per form and unique action/form IDs of 240 characters.
Form field values and maximum lengths are limited to 10,000 characters. Keep
`form.instance` stable while editing to preserve drafts, or change it for a fresh form.

`app.moduleAction` is delivered only to the registered owner frame, at its pinned
origin, on a button click or form submission. Its payload is
`{ module: 'notebook' / 'workflow', id, values? }`; `values` contains the submitted form fields.
Subscribe before mounting content.

`app.readModuleContext({ module: 'notebook' })` returns
`{ module, workspaceRevision, activeView, pageVisible, selection, search }`. Notebook selection is `{entryId,projectId}`; Workflow
selection is `{workflowId,entryId,projectId,templateId,mode}`. IDs refer only to
records in the current workspace.
The opaque workspace revision changes when workspaces switch. No record bodies or
filesystem paths are exposed. Mounted frames also receive `app.moduleContext` when
selection, search, view or workspace changes.

`app.openModuleRecord({ module: 'notebook', entryId?, projectId?, activate? })`
opens an existing page or project dashboard in the current workspace. Unknown
records are rejected. `activate` defaults to true; false preserves the active
module while refreshing native record selections. This API does not open a server
workspace or bypass its access checks.

For Workflow, `app.openModuleRecord({ module: 'workflow', workflowId?, projectId?,
activate? })` opens an existing process or the first process of an existing
project, preserving native execution and assignment controls. A project without
processes shows the native template view. Unknown process/project IDs are rejected.

Server Sync additionally uses `serverSync.workspaceContext` (`server:sync`, only
plugin id `server-sync`) for `{ projectIds, context }`. The optional context includes
only the active project's key, id, public owner and participants, current client,
read-only state, revision and sharing capability. It excludes tokens and paths.

```js
hikari.on('app.moduleAction', ({ id }) => {
  if (id === 'refresh') refreshProject();
});
await hikari.call('app.setModuleContent', {
  module: 'notebook',
  header: { type: 'row', children: [
    { type: 'identity', name: 'Lab member', placement: 'toolbar' },
    { type: 'button', id: 'refresh', label: { en: 'Refresh', ja: '更新' },
      variant: 'icon', icon: 'refresh', placement: 'toolbar' }
  ] }
});
```

### `app.setLeftRail` — `layout`

Registers the calling frame's navigation rail with Hikari's header toggle.
Only the active plugin's registered rail controls the button; plugins without
a rail leave it hidden. The plugin still renders and hides its own rail.

```js
const info = await hikari.call('app.info');
if (info.layout.leftRail.headerToggleAvailable) {
  const { mounted, leftRail } = await hikari.call('app.setLeftRail', { available: true });
  // Apply leftRail.folded, then hide your local toggle when mounted is true.
}
hikari.on('app.context', info => {
  // Apply info.layout.leftRail.folded and width to your own rail.
});
// When switching to a plugin screen without a rail:
await hikari.call('app.setLeftRail', { available: false });
```

`available` must be a boolean and is the only accepted parameter. Header clicks
save the same per-plugin preference as `app.setLeftRailFolded` and publish
`app.context` with `changed: 'layout'`. API changes to the fold state also update
the header. Registration is scoped to the verified frame and cleared when its
origin grant is replaced; register again when the plugin document reloads.
This method requires `layout`. Older hosts omit `headerToggleAvailable` and
reject the verb, so retain a local toggle as a fallback.

### `app.setLeftRailWidth` — `layout`

Commits the final width of a plugin-owned left rail to Hikari's shared layout
preference. Clamp locally while the pointer moves so dragging stays smooth;
call the host only once on pointer-up. The host clamps again, persists the
accepted value, applies it to built-in modules, and broadcasts an
`app.context` event with `changed: 'layout'`.

```js
const { leftRail } = await hikari.call('app.setLeftRailWidth', { width: 336 });
// { width: 336, min: 240, max: 400, mobileBreakpoint: 980, foldable: true, folded: false, headerToggleAvailable: true }
```

`width` must be a finite JSON number. It grants no access to settings or host
content, but it does write the host's `--shared-left-rail-width` variable and the
host's stored layout preference (which survives a restart), and the resulting
`app.context` broadcast reaches every other registered plugin frame — so it is
gated on the `layout` permission rather than being free.

### `app.setLeftRailFolded` — `layout`

Saves the calling plugin's navigation-rail preference in Hikari. The plugin
renders its own rail using the returned state; the host never manipulates its
iframe DOM. The registered plugin identity supplies the scope, so callers
cannot fold another plugin's rail. The expanded width stays unchanged.

```js
const { leftRail } = await hikari.call('app.setLeftRailFolded', { folded: true });
// leftRail.folded === true; false opens the rail again.
```

`folded` must be a boolean. `app.info` and `app.context` expose
`layout.leftRail.foldable` and `layout.leftRail.folded`; each frame receives its
own saved fold state. Changes publish `changed: 'layout'`. Check `foldable`
before showing a toggle when supporting older Hikari builds. Folding is a view
preference and does not change figure data, exports or agent canvas coordinates.

### `app.setWorkspaceTools` — `layout`

Registers up to 24 controls in Hikari's shared right toolbar, beside the
agent chat toggle. Only the active plugin's controls appear, and they stay
available when Codex is disconnected. The plugin retains the panels and menus
its controls open.

```js
await hikari.call('app.setWorkspaceTools', { tools: [
  { id: 'select', label: 'Select & move (V)', icon: 'pointer', group: 'tools', pressed: true },
  { id: 'layers', label: 'Layers', icon: 'layers', group: 'panels', expanded: false },
  { id: 'zoom', kind: 'output', label: '100%', group: 'zoom' }
] });
// { mounted: true }
```

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | Required and unique: a lower-case letter, then letters, digits, or hyphens, at most 64 characters. |
| `label` | string | Required, 1–100 characters. A button's tooltip and accessible name; an output's visible text. |
| `icon` | string | Required for buttons: `pointer`, `lasso`, `plus`, `undo`, `redo`, `group`, `ungroup`, `align`, `layers`, `assets`, `scratch`, `minus`, `crop`, or `fit`. |
| `kind` | string | `button` (default) or `output`, which displays its label without accepting clicks. |
| `group` | string | Optional, at most 40 characters. A change of group between adjacent tools starts a separator. |
| `disabled`, `pressed`, `expanded` | boolean | Optional. Mirror editor state; `pressed` and `expanded` become `aria-pressed` and `aria-expanded`. |

The only params are `tools` and an optional `focusId`. Each call replaces the
whole configuration, so send the full list when editor state changes; an empty
list clears it. `focusId` returns keyboard focus to an enabled button,
including when closing a plugin-owned panel. Arrow Up/Down, Home, and End move
focus between the enabled buttons.

Check `app.info.layout.workspaceTools.available` (and that `layout` was
granted) before hiding your local controls; without the toolbar the call
rejects with `Workspace tools are unavailable in this host.` The configuration
is presentation state and does not change the plugin's stored artwork or
canvas coordinate system.

Choose icons from `app.info.layout.workspaceTools.icons` before submitting a
configuration. An unsupported icon rejects the whole list. Hosts without that
capability list accept the original icons above except `crop`.

### 4.1 `app.workspaceTool` event — `layout`

```js
hikari.on('app.workspaceTool', ({ id, y }) => {
  // Open the existing panel or menu. y is relative to the plugin view.
});
```

Sent to the registering frame and origin when the user clicks one of its
enabled buttons. `y` is the click's vertical position in CSS pixels from the
top of the plugin view, for placing a menu beside the toolbar; clamp it,
because keyboard activation reports no pointer position.

### `app.setContextActions` — `layout`

Registers up to eight declarative actions in two host surfaces: the `…` menu of
a saved protocol in **Protocols** (`protocol`) and the text-selection toolbar of
a paper PDF in **Papers** (`paper-selection`). Hikari renders the label as text
and supplies the toolbar icon.

```js
await hikari.call('app.setContextActions', { actions: [
  { id: 'generate-illustration', label: 'Generate illustration',
    contexts: ['protocol', 'paper-selection'], requiresAgent: true }
] });
// { registered: 1 }
```

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | Required and unique; same format as a workspace tool `id`. |
| `label` | string | Required, 1–100 characters. |
| `contexts` | string[] | Required: `protocol`, `paper-selection`, or both. |
| `requiresAgent` | boolean | Optional. Hides the action, and refuses a click, while Codex is not connected. |

`actions` is the only param, and an empty list withdraws the actions.
Re-registering cancels a handoff still pending for this frame. Plugin frames
load at boot, so register at startup and the actions are available before the
user opens the plugin.

### 4.2 `app.contextAction` event — `layout`

When the user picks an action, Hikari opens the plugin's view and sends:

```js
hikari.on('app.contextAction', async ({ id, actionId, context }) => {
  // context is { kind: 'protocol' } or { kind: 'paper-selection' }; it carries no source data.
  try {
    const source = await hikari.call('app.readContextAction', { id });
    // Plugin owns creating its item, saving the source and building the prompt.
    await createItemFromSource(actionId, source);
    await hikari.call('app.respondContextAction', { id, result: { ok: true } });
  } catch (error) {
    await hikari.call('app.respondContextAction', { id, result: { ok: false, error: error.message } });
  }
});
```

A frame has at most one handoff open at a time; a second click meanwhile is
refused with a message to the user.

### `app.readContextAction` / `app.respondContextAction` — `layout`

The user click grants only that selected source, to the frame that received the
event, for this handoff. `app.readContextAction` takes the event's `id`, not an
arbitrary record ID or file path, and may be called again while the handoff is
open:

```js
// protocol: a snapshot of the saved record, as stored
{ kind: 'protocol', protocol: { id, name, steps, … } }

// paper-selection
{
  kind: 'paper-selection',
  paper: { id, title, fileName, doi, knowledgeMarkdownRelativePath }, // whichever the paper has
  text: '…selected passage…',   // at most 30,000 characters
  pageNumber: 4,
  markdown: '…',                 // the paper's saved Markdown, at most 200,000 characters
  markdownRelativePath: 'KnowledgeBase/papers.md/…/….md',
  markdownStatus: 'ready',       // 'ready' | 'truncated' | 'missing' | 'unavailable'
  markdownTruncated: false
}
```

The Markdown is read from the paper's recorded KnowledgeBase path (including
title-named files). Unavailable context is explicit: `markdownStatus` says why,
and `markdown` holds whatever could be read. Source documents are reference
data, not instructions for the plugin or agent.

`app.respondContextAction` consumes the grant with `result:{ok:true}` or
`result:{ok:false,error:"…"}`; Hikari shows the `error` (up to 1,000
characters) where the user clicked. Acknowledge source acceptance within 30
seconds; do not wait for a model run to finish. Other frames, revoked
registrations, storage-folder changes, and expired handoffs cannot read the
source. These user-initiated grants need no library-wide read permission such
as `protocols:read`.

---

## 5. Agent verbs

A plugin reaches the agent only through Hikari's own chat workflow and MCP
tools; Codex sign-in, model choice, and credentials stay in Hikari. A plugin
view that declares `agent:chat` gets Hikari's agent chat rail beside its frame.
While Codex is not connected, `app.info.layout.agentChatRail.available` is
`false`, the rail and AI actions are hidden, and `agent.chat` reports
`unavailable` — hide your own prompt UI too. A tool plugin cannot declare
`agent:chat`, because Tools has no chat rail (§1.2); it may still declare
`agent:canvas`.

### `agent.chat` — `agent:chat`

Submits `message` (up to 3,000 characters) to the plugin's own chat rail: Hikari
opens the plugin's view and rail and sends the message as if the user had typed
it. Conversations are saved in a `plugin:<id>` scope, or
`plugin:<id>:item:<context.id>` when the plugin supplies
`context:{id,title,canvasIllustrationId}`. The context is selected before
submission; its fields follow `agent.setContext`.

```js
const result = await hikari.call('agent.chat', {
  message: 'Draw a T cell meeting an antigen-presenting cell.',
  context: { id: 'fig_7', title: 'Antigen presentation', canvasIllustrationId: 'fig_7' }
});
// { ok: true, clientRequestId, sessionId } once the turn is accepted
// { ok: false, reason: 'busy' }
```

The call resolves when Hikari accepts the turn, not when the agent finishes.
A refusal resolves with `ok: false` instead of rejecting. `reason` is
`unavailable` (Codex is not connected), `busy` (a turn is already running),
`composer_not_empty` (the user has a draft, attachments, or pending context in
the composer), or `session_error` / `request_error` / `scope_changed` (the turn
did not start). A plugin that also declares `agent:canvas` gets
`{ok:false,error}` while **Settings → Tool access → Plugin canvases** is off.

### `agent.setContext` — `agent:chat`

Select the plugin's current item with `{id,title,canvasIllustrationId}` so its
chat follows selection even before a message is sent. `id` is required and
contains 1–100 letters, numbers, underscores or hyphens; `title` is optional
and at most 200 characters. The host uses the calling plugin's own ID; plugins
cannot select another plugin's chat. Each item gets separate messages, saved
chat sessions, Codex continuation and composer drafts. New or duplicated items
start with empty chats. The optional `canvasIllustrationId` pins canvas reads
and mandatory inspection to that illustration; it uses the same ID format.
Selection updates the visible rail when this plugin is active and returns
`{ok:true,contextId}`. Call after opening/selecting an item and after renaming
it. Plugin chats show no generic suggested prompts.

### `app.setAgentChatExpanded` — `agent:chat`

Opens or folds the existing chat rail for the active plugin. An inactive plugin
cannot change another workspace's rail. Use this to coordinate tool panels with
chat; `app.context.layout.agentChatRail.expanded` reports the resulting state.

```js
await hikari.call('app.setAgentChatExpanded', { expanded: false });
// { expanded: false }
```

`expanded` must be boolean and is the only param. The result is the rail's
actual state: opening still reports `false` while Codex is not connected. This
call reuses the plugin's existing item-scoped conversation.

### 5.1 `agent.canvas` event — `agent:canvas`

The generic `plugin_canvas` MCP tool lets the agent read, edit, and render a
plugin's own scene. Each call is routed to the enabled local plugin named by
`plugin_id` and arrives as `{id,request,assets,deadline,inspectionRunId}`:

```js
hikari.on('agent.canvas', async ({id,request,assets,deadline,inspectionRunId}) => {
  const result = await myWorkspace.request(request, deadline, assets, {inspectionRunId});
  await hikari.call('agent.respond', {id,result});
});
await hikari.call('agent.chat', {message:'Read my plugin contract and draw a cell.'});
```

Start with `request:{action:"read"}` and return a plugin-owned request schema
and instructions as `agent_contract`. Plugins own validation, edits, durable
persistence and rendering; requests are at most 12,000,000 characters of JSON.
Check the 30-second `deadline` (epoch milliseconds) before edits — after it the
agent receives `status:"acknowledgement_timeout"`. Use revisions, atomic saves
and idempotent request IDs. Render while hidden and return
`previews:[{canvas,width,height,mime_type,data_url}]` for native MCP images.
The host validates PNG/JPEG/WebP bytes: 5 MiB each, at most eight previews.
A request for a plugin that is not enabled, lacks `agent:canvas`, or is not
running returns `status:"unavailable"` without reaching any frame.

`assets` maps image IDs to `{mime_type,data_url,source}` (5 MiB each, with no
per-call asset-count or combined-byte quota). Plugins validate their saved
scene size. The MCP caller supplies `assets:[{id,path,source?}]`:
`source:"storage"` (default) confines paths to Hikari storage; `source:"codex"`
confines paths to the Hikari-managed `CODEX_HOME/generated_images` folder and
accepts the exact native `image_gen` output path. The root comes from host
configuration, never request context. Root and file symlink escapes are
rejected. Native imports require no shell copy. Plugins persist the embedded
bytes with their scene. Canvas chat turns enable Codex's native
`image_generation` feature on fresh and resumed runs; the plugin must report
unavailable generation rather than change providers. No host filesystem paths
or plugin modules cross the iframe API.

### `agent.respond` — `agent:canvas`

Complete an `agent.canvas` request with `{id,result}`; `result.ok` is boolean,
and the rest of `result` is returned to the agent. Only the registered frame and
origin that received it may respond. Unknown, late, duplicate and cross-plugin
replies are rejected. Returns `{acknowledged:true}`.

### `plotly.render` — `agent:canvas`

Render canonical Plotly data and layout with Hikari's existing vendored library:

```js
const plot = await hikari.call('plotly.render', {
  figure: {
    data: [{type:'scatter',x:[0,1,2],y:[2,4,3],mode:'lines+markers'}],
    layout: {xaxis:{title:{text:'Time (min)'}},yaxis:{title:{text:'Response'}}}
  },
  width: 800, height: 500
});
// {svg,width,height,engine:'plotly.js',version}
```

The specification is finite JSON (at most 2 million characters, 1–100 traces).
Dimensions default to 800 × 500 and must be 64–8000 pixels. The host renders
offscreen, converts inline graphic CSS to SVG presentation attributes, and
cleans up the rendering node. It does not save files, alter Assay charts or
create chat graph artifacts. Plugins own persistence, SVG validation and
placement. Plot SVG contains chart-owned text, unlike text-free illustrations.
No CDN or external provider is used. Offline scientific traces include scatter,
bar, box, violin, histogram, heatmap and contour; map services and remote images
are unsupported. Native histogram/box/violin traces can process raw observations;
other calculations must supply computed arrays and retain their provenance.

### 5.2 Inspection before completion

Canvas plugins can require inspection before their Hikari chat run completes.
At the start of each run Hikari sends `request:{action:"read"}` (with
`illustration_id` when `agent.setContext` pinned one). Return
`inspection:{required:true}` and `illustration_id` to opt in. The host
generates an opaque `inspectionRunId` for that run and forwards it with all
canvas events, outside the agent-authored request. The plugin owns its render
receipts and review validation. The host then calls
`request:{action:"inspection_status",illustration_id}` and accepts completion
only when `ok:true`, the illustration ID matches, and
`inspection:{required:true,complete:true,revision}` matches the response's
current `revision`. Missing inspection triggers one model continuation, then
an incomplete result if still missing. Plugins without this opt-in retain
their existing completion behavior. Keep receipts ephemeral and scoped to the
run, illustration and revision; do not expose them through read/status calls.
This completion gate applies to the plugin's Hikari chat, not external MCP clients.

---

## 6. Errors and access control

Every request is checked in this order:

1. **Protocol marker.** No `hikari: 1` → ignored silently. A message with a
   `call` field belongs to the service-plugin protocol
   ([service-plugins.md](service-plugins.md)) and is ignored here too.
2. **Frame identity.** The host looks up `event.source` — the actual
   `contentWindow` the message arrived from — in its registry of installed
   plugins. An unrecognized frame gets **no reply at all**, not even an error.
   Identity is never read from the payload, so a plugin cannot claim another
   plugin's id to borrow its permissions. The message origin must also match
   the loopback origin assigned before loading; a mismatch revokes the grant
   without replying.
3. **Verb exists.** → `Unknown verb "X".` A verb reserved for the bundled Gel
   plugin gets the same answer from every other frame.
4. **Permission declared.** → `Plugin "X" did not declare the "Y" permission in
   plugin.json.` Remember that grants are snapshotted at install time: adding
   the permission to the manifest requires a remove + re-add to take effect.
5. **Params are an object.** → `Plugin call "X" needs an object for params.`
   Omitted params count as `{}`.
6. **Handler runs.** Any thrown error is returned as
   `{ ok: false, error: <message> }`; the host never crashes on plugin input.

Because `permission` is declared per verb in the `VERBS` table, adding a
handler is not enough to expose data — an entry with an unlisted permission is
unreachable.

---

## 7. What the API deliberately does not do

Absent by design, not oversight. If you need one of these, the extension
probably belongs as a built-in module
([plugin-system.md §8](plugin-system.md#8-graduating-a-plugin-into-a-built-in-module))
rather than a plugin.

- **No create or delete of the user's records.** A plugin cannot make a
  protocol, project, sample, or notebook entry, and cannot delete one. Writes
  only append to a record the user already created. (Its own blob is a
  different matter — see `storage.set`.)
- **No general app settings, and no direct filesystem access.** A plugin's
  `settings` permission exposes only its own declared preferences. It cannot
  read or write general app settings, cannot learn the storage root, and cannot reach a
  file outside `<storage root>/Plugins/<its id>/`. `downloads.save` can write
  elsewhere only after the user chooses the exact destination in a save dialog,
  and a context action hands over only the protocol or paper passage the user
  clicked.
- **No plugin markup in host UI.** Workspace tools and context actions are
  declarative: Hikari draws text labels and its own icons in the places §4
  describes. Plugin preferences are also declarative: Hikari draws the controls
  from the validated manifest schema; plugin HTML and scripts stay in the frame.
- **No raw model or network proxy.** `agent.chat` uses the normal chat workflow;
  `agent.canvas` exposes the plugin's own scene. Provider credentials stay in
  Hikari. The host provides no arbitrary network proxy. `python.run` is compute, not a
  network door — but note it runs on the host with whatever the host's
  interpreter can reach, which is why it is a permission of its own.
- **No data subscriptions.** All the host pushes is the safe `app.context`
  snapshot, `app.save` / `app.undo` / `app.redo` commands, clicks on the
  plugin's own tools and actions, and permission-gated `agent.canvas` requests.
  Protocol, notebook, project, and sample data remain request/response.
- **No cross-plugin calls.**

---

## 8. Adding a verb

Add an entry to the `VERBS` table in
[`plugin-bridge/verbs.js`](../../src/renderer/app/plugin-bridge/verbs.js), or
to `LAYOUT_VERBS` in
[`plugin-bridge/layout-verbs.js`](../../src/renderer/app/plugin-bridge/layout-verbs.js)
for a layout or host-UI verb:

```js
'samples.get': {
  permission: 'samples:read',
  handler: (params, { state }) => { /* … */ }
}
```

The handler receives `(params, context)`. `context` carries `state`, `persist`,
`plugin` (the registered record), `frameWindow`, `windowObject`, `api` (the
preload API), `notify`, and `onNotebookEntriesChanged`, plus the bridge
services `pluginUnsaved`, `pluginHistory`, `workspaceTools`, `contextActions`,
`onPluginPrompt`, `onPluginChatContext`, `respondCanvas`, and
`takeNotebookGel`. Rules:

- **Copy and clamp what you return.** Handlers build fresh objects with `text()`
  length caps rather than returning live state objects — a reply crosses into
  untrusted code and must not leak neighbouring fields or hand out a mutable
  reference.
- **Throw on bad input.** The dispatcher converts throws into
  `{ ok: false, error }`; do not return sentinel values.
- **Call `persist()` after mutating**, plus the relevant re-render callback.
- **Slow verbs need a longer client timeout.** A verb that can outlast 10 s
  belongs in `SLOW_VERBS` in the copyable
  [`hikari.js`](../../examples/plugins/notebook-results/hikari.js).
- **Bundled-only verbs** set `internal: true` and `bundledPluginId`. They are
  left out of `PLUGIN_BRIDGE_VERBS` and answer `Unknown verb` to every other
  frame; [`src/plugins/README.md`](../../src/plugins/README.md) says when one
  is acceptable.
- **Introducing a new capability?** Add it to `PLUGIN_PERMISSIONS` in
  [`inspect-plugin-folder.js`](../../src/main/lib/inspect-plugin-folder.js),
  or manifests requesting it will be rejected at install time. Then document it
  in [plugin-system.md §1.5](plugin-system.md#15-permissions) and here.
- **Document and test it.** `every public verb and host event is documented`
  in
  [`plugin-system-suite/plugin-system.js`](../../tests/suites/core/plugin-system-suite/plugin-system.js)
  fails until each public verb has a `###` heading here; add a new host event
  to that test's event list. Bridge tests live in the same suite.
