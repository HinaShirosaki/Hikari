# Hikari Server Terminal

A standalone Node.js service that stores each client's files in its own folder.
The matching **Server Sync** Hikari plugin synchronizes a chosen local folder in
both directions. The user chooses the interval in seconds, minutes, or hours.
**Chemicals are shared across all users connected to this server**, independently
of their private file folders. Version 0.2.0 adds shared inventory synchronization.
Version 0.3.0 adds authorized, read-only viewing of complete published projects
inside Hikari's existing Server Sync workspace.
Version 0.4.0 fixes project folder boundaries, checkpoint write amplification,
long filenames, abandoned administration locks, and macOS token protection.
Version 0.5.0 adds an authorized Members module supplied by the Server Sync plugin.
Version 0.6.0 adds multi-user project sharing and collaborative workspaces.
Version 0.7.0 adds shared workflow runs, step assignments and execution results.
Version 0.8.0 exposes public owner/participant profiles for native module viewing.
Version 0.9.0 shares ownerless workflow templates across enabled accounts.
Version 0.10.0 adds paginated Notebook reads for on-demand viewing in Hikari.
Version 0.11.0 adds one-command installation, saved listener settings and automatic
user services on Linux and macOS.

## Install on the server

On **Linux or macOS**, run this once from the Hikari checkout, as the account that
will run the server (without `sudo`):

```sh
sh src/server-terminal/install.sh
```

Or run the standalone installer copied to your server:

```sh
sh hikari-server-install-0.11.0.sh
```

The installer copies the standalone service into
`~/.local/share/hikari-server`, creates its `data` folder, saves the listener
configuration, creates the first administrator account, and starts a background
service. It prints the server URL, client id, one-time token, and exact commands
for status, logs and stopping the service. Enter those connection details in
Hikari's **Server Sync** plugin. The initial account can manage Members, including
adding accounts and granting project access.

Node.js 22+ is reused when available. Otherwise the installer downloads a private
Node.js 24 runtime for Linux/macOS x64 or arm64 and verifies its SHA-256 checksum.
That download requires internet access, `curl`, `tar`, and `sha256sum` or `shasum`.
No npm runtime dependencies, global npm installation or Electron are needed.

All settings can be supplied in the same command:

```sh
sh src/server-terminal/install.sh --prefix "$HOME/.local/share/hikari-server" \
  --root "$HOME/hikari-data" --client lab-admin --name "Lab administrator" --port 8787
```

`--root` selects persistent data storage and must be writable by the service
account. Rerunning the installer reuses its previous root and saved settings;
explicit flags replace listener settings. Existing accounts, names, permissions,
revocation state, tokens and files are retained. A nonempty legacy registry does
not gain an administrator automatically. Use `--client NEW_ID` to explicitly
create an additional administrator, or use `client grant` for an existing account.
Tokens are printed only when an account is created; rerunning never rotates them.
The server stores SHA-256 token hashes, not the tokens.

The installed command is `~/.local/share/hikari-server/bin/hikari-server`. It
already knows its data root. Add its `bin` directory to PATH if desired:

```sh
export PATH="$HOME/.local/share/hikari-server/bin:$PATH"
hikari-server client list
```

**Linux:** the installer enables and starts a systemd **user** service. A working
systemd user session is required. It starts at login; run `loginctl enable-linger`
as that account to also start at boot and keep running after logout. Your server's
policy may require an administrator to enable lingering.

**macOS:** the installer loads a LaunchAgent and starts it immediately. Run it
while logged in to the macOS desktop; it starts again at login and runs while
that user is logged in. It is not a system-wide daemon running before login.

For a container, headless Mac, or an existing supervisor, add `--service none`.
This installs and configures everything without registering or starting a service:

```sh
sh src/server-terminal/install.sh --service none
"$HOME/.local/share/hikari-server/bin/hikari-server" serve
```

If service activation fails, the command exits with an error and log instructions.
Configuration is retained, and any new token is printed before activation. Correct
the problem and rerun the same command. Do not run a second `serve` process while
the automatic service is running.

The npm archive remains available for administrators with an existing Node.js
installation. Its `setup` command combines initialization, configuration, account
creation and service startup:

```sh
npm install -g ./hikari-server-terminal-0.11.0.tgz && hikari-server setup --root "$HOME/hikari-data"
```

Manual `init`, `client add` and `serve` commands remain supported. Running `init`
against an existing registry fails without replacing it. Use a different client
id for each user or computer that needs separate files. For example, files for
`lab-computer` are stored under `<root>/clients/lab-computer/`.

The default listener is `http://127.0.0.1:8787`. For access through an SSH tunnel:

```sh
ssh -N -L 8787:127.0.0.1:8787 account@your-server
```

Keep the tunnel open and enter `http://127.0.0.1:8787` in the plugin. For a public
endpoint, proxy the loopback listener behind HTTPS or supply a trusted TLS
certificate directly:

```sh
sh src/server-terminal/install.sh --root "$HOME/hikari-data" --host 0.0.0.0 --port 8787 \
  --tls-cert /etc/hikari/fullchain.pem --tls-key /etc/hikari/privkey.pem
```

Direct remote listeners require TLS. The plugin verifies certificates and accepts
unencrypted HTTP only for localhost. Reverse proxies must forward Authorization,
If-Match, If-None-Match and response ETag headers unchanged, and allow uploads up
to 64 MiB. A proxy can mount the service at a path such as `/sync/`; enter the full
base URL in the plugin. Do not serve the storage directory as static web content.

## Install the plugin

1. Run a Hikari build containing the Server Sync host capability.
2. Open **Settings → Plugins → Add plugin folder** and select
   `plugins/server-sync`. Reload Hikari as requested by Settings.
3. Open **Server Sync**. Enter the server URL, client id and client token.
4. Choose a local folder with the native folder picker and set the interval.
5. Select **Connect & start sync**. The first sync starts immediately.

The token is encrypted in Hikari's application profile using the OS credential
store. It is never returned to the plugin after saving. Unlock the keychain if
Hikari reports that secure storage is unavailable. Linux's `basic_text` fallback
is refused. Leaving the token blank when saving the same server/client retains
the saved token.

**Upgrading from 0.3.0 or earlier:** update Hikari itself, the plugin and this
server package; restart the server using its existing root. Earlier macOS Hikari
builds enabled Chromium's insecure mock Keychain. The updated host clears the
old saved ciphertext and pauses sync. Rotate the token with
`hikari-server client token CLIENT_ID --root /srv/hikari`, enter the replacement
in the plugin and reconnect. The host refuses `--use-mock-keychain` and Linux's
`basic_text` fallback. An app-only update launched by an older macOS bootstrap
that still enables the mock switch will also refuse token use; install the
updated full Hikari build. Normal OS Keychain access may prompt for permission.

On every updated publishing computer, run **Sync now** to replace prior project
publications. Project folder `A` now excludes dotted siblings such as `A.v2`;
previous publications retain their old membership until the owner republishes.

Sync runs in Hikari's main process while Hikari is running, including while other
workspaces are open. Pause stops the timer and cancels an active transfer; completed
files remain saved. Sync now also works while paused. Resume starts immediately.
Disabling or removing the plugin pauses sync. Disconnect removes the saved
connection and checkpoint; it keeps files on both sides. Reconnecting merges the
folders again. No background sync runs after quitting Hikari.

## Administration commands

```sh
hikari-server client list --root /srv/hikari
hikari-server client files lab-computer --root /srv/hikari
hikari-server client revoke lab-computer --root /srv/hikari
hikari-server client token lab-computer --root /srv/hikari
hikari-server client grant lab-computer projects:read-all --root /srv/hikari
hikari-server client ungrant lab-computer projects:read-all --root /srv/hikari
hikari-server client grant lab-computer members:manage --root /srv/hikari
hikari-server client ungrant lab-computer members:manage --root /srv/hikari
hikari-server client grant lab-computer projects:share --root /srv/hikari
hikari-server client ungrant lab-computer projects:share --root /srv/hikari
hikari-server chemicals list --root /srv/hikari
hikari-server chemicals conflicts --root /srv/hikari
```

`list` shows ids, names and enabled state without hashes or tokens. `files` prints
relative file paths, SHA-256 hashes, sizes and skipped unsupported entries.
`revoke` takes effect on subsequent requests, including pending upload commits,
and retains the client's files. `token` rotates access and re-enables the client;
it prints a new token once. Previously issued tokens immediately stop working.
Stop a foreground server with Ctrl+C or SIGTERM; for the automatic service, use
the stop command printed by setup. `serve` reads `<root>/server.json`, so ports,
hosts and absolute TLS paths survive restarts. Command-line listener flags override
saved values for that run. Only one service process should own a storage root.

Administration locks record the owning host and process. A later command
automatically recovers a lock left by a terminated process on the same host.
Legacy empty locks, or a crash before the owner marker is written, recover
after 30 seconds. Live owners, foreign-host markers and unrecognized contents
are never removed automatically.

## Authorized Members management in Hikari

With updated Hikari, Server Sync 0.5.0 and Server Terminal 0.5.0 or newer,
**Members** appears as its own module in Hikari's main navigation for accounts
explicitly authorized by:

```sh
hikari-server client grant lab-computer members:manage --root /srv/hikari
```

An authorized manager can list server accounts, add accounts, edit names and
access, rotate tokens, revoke access, and issue new tokens to re-enable revoked
accounts. The available permissions are `projects:read-all`, `members:manage`
and (in 0.6.0) `projects:share`.
The latter is an administrative permission that also allows delegating member
management to other accounts. Project viewing permission alone does not grant
account management. Remove access with `client ungrant CLIENT members:manage`.
Each member is an existing server client identity with its own private file
namespace; this does not import or edit the local workspace's lab-member profiles.

The module is supplied by Server Sync and opens a separate workspace inside
Hikari's existing window. Its entry stays hidden for unauthorized users; no
Members frame loads until access is verified by the host. It checks authorization
when a connection opens and every 10 seconds, and unloads the module on permission
loss or disconnect, clearing member data and temporary credentials. If Members was
active, Hikari returns to Server Sync. Every server request checks the
current permission; changes recheck the actor inside the registry's administration
lock. Stale edits are rejected so a newer name, permission or token is not replaced.

New and rotated tokens are returned only to the authorized manager performing
that operation and shown in a temporary copy panel. Lists and later reads never
return tokens or token hashes, and the server retains only token hashes. Copy the
new token before dismissing the panel. Revocation retains files and immediately
invalidates access on subsequent requests. Rotation invalidates all previous
tokens for that account and enables it. Existing connections must enter the new
token in Server Sync. The plugin refuses to revoke or rotate the current manager's
own connection or remove its management permission; use the server CLI for those
operations. All controls run inside the current Hikari window.

Rerun the installer with the same prefix to upgrade and restart the automatic
service, or restart a manually managed server using its existing root. Do not run
`init` again. Existing clients require an explicit grant before Members becomes visible.

## Sharing and editing one project together

Use updated Hikari, Server Sync 0.12.0 and Server Terminal 0.10.0 or later. Open **Notebook**,
select a published project and use **Share** in its member header. Enter account
IDs separated by commas and choose **Save sharing**. Owners manage their own
projects; `projects:share` authorizes invitation management for any project.
Invited accounts can edit together without Members administration privileges.
`projects:read-all` by itself grants viewing, with no editing or sharing rights.

The native Notebook rail lists visible projects grouped by member name/avatar.
A project’s normal Notebook pages show the owner’s name and avatar alongside
Refresh, Edit, Export and Print. Refresh is an icon button in that row. Protocols,
Workflow, Papers and other saved records use their existing native modules in
joined editable workspaces. Authorized viewers stream Notebook pages, their
protocol instructions/results and project file previews in Notebook.
The Server Sync plugin supplies the native project list, member header, sharing
and conflict controls through Hikari’s native-module content API (`layout`
permission), alongside connection, sync timing/status and the authorized Members module. It does not have a separate project reader.

Invited editors automatically open a dedicated shared workspace under the chosen
sync folder’s `.hikari-sync/projects/<connection>/<project-key>/`. Save drafts
before switching projects. Each editor retains their own original workspace;
Selecting your private project in Notebook returns there. Editable bindings retain
that return path across restarts. Save records in the native modules; changes sync
at the chosen interval or with **Sync now**. Original private copies stop
publishing over an activated shared project.

Independent edits combine. Conflicting field or attachment edits retain both
proposals and show resolution controls in Notebook’s member header. Choose which
conflicting changes to keep; other changes still combine. Conflict records remain
in the host profile’s collaboration checkpoint directory; rejected assets remain
in the checkout’s `.hikari-sync/conflict-assets/`. Removing an invitation stops
future server reads/edits; already downloaded copies remain local. Editors cannot
attach another private project’s assets by guessing a content hash.

## Streaming Notebook viewing

Accounts with `projects:read-all` can view other members' published Notebooks
without a full project download. The local workspace stays active and continues
saving/syncing. Page summaries load first; selecting a page fetches only that
page, its protocol and linked result records. **Browse project files** lists file
metadata; opening a file fetches that attachment. PDFs, images and text preview
inside Notebook. HTML is shown as text. Native page Export/Print remains explicit.

`GET /v1/notebook?key=...` lists page summaries; `/v1/notebook/page?key=...&id=...`
returns one page, and `/v1/notebook/assets?key=...` lists files (or returns a file
descriptor with `path=...`). Lists accept `cursor`, `limit` (1–200, default 100)
and `query`. Pass `revision` from the first response to bind subsequent requests
to that publication; a changed revision returns 409. Every request checks current
project permissions. The server advertises `capabilities.notebookStreaming: 1`.

Hikari retains only explicitly opened attachments in a separate cache, capped at
256 MiB by default (16–2048 MiB configurable). Cache hits still require online
authorization. **Free up space** clears cached attachments without deleting
original files or cloud content. Notebook records and indexes remain session-only.
Existing mirrored folders and editable shared checkouts keep their existing sync
behavior. Offline pinning and streamed editing are outside this release.

## Running workflows with several users

Open a shared project from Notebook, then use Hikari’s native **Workflow** module.
Workflow definitions remain in the native editor. Runs have their own step
assignments using enabled server participants, progress, protocol values and
results. Use the run selector to review existing runs and **Start run** for a new
one. Assignment coordinates work: all project editors may help with steps.
Native step results link to Notebook pages and synchronize with the project.

The authenticated workflow API remains available for programmatic clients. Its
revision-checked step changes reject stale same-step saves, check upstream
completion and optional branches, and atomically update the linked Notebook page.
Full native project edits use the shared checkout’s three-way conflict handling.
Actor IDs/timestamps are coordination metadata, not an immutable audit record.

API limits: 1,000 workflow steps, 5,000 links, 1,000 runs, 10,000 total run steps,
an 8 MiB response/publication, up to 100,000 result characters and 200 string
field values of 10,000 characters each. Add attachments in native Hikari and view
them through their existing module’s attachment controls.

## Authorized project viewing in Hikari

Grant `projects:read-all` through the CLI or authorized Members module:

```sh
hikari-server client grant reviewer projects:read-all --root /srv/hikari
```

Open Notebook to select another member’s published project and its native pages.
The page header shows the member’s name and avatar; accounts without a picture
use initials. The catalog checks access every 10 seconds. Read-only publications
use an isolated cache per server/account/project/revision, preserve private data
and the saved startup workspace, and do not publish duplicates. Global Chemicals keeps its original workspace
identity and synchronizes independently of the viewed project. Selecting a private project returns
to the original workspace. Access loss returns to it automatically.

The native reader receives full saved project records and supported attachments,
including Notebook pages, protocols, workflow definitions/runs, Papers metadata,
assays, gels, samples, primers and project DNA metadata/GenBank/alignment assets.
The owner must run Hikari and sync to publish changes. All records remain on the
server; readers require current authorization for every catalog, project or file
request. Skipped/unavailable source files cannot be downloaded. Publishing
excludes application settings, credentials and unrelated files; project-folder
matching is exact, including names with dots. Records are bounded to 8 MiB,
20,000 files/project identities and 64 MiB per attachment.

## Shared Chemicals

Every enabled client on this server can read and update the same chemical
inventory. Sharing is scoped to this server, rather than the client's private
folder. Use the updated Hikari build and Server Sync/Server Terminal 0.2.0 or
newer on each computer. Upgrade the server package and restart it with its existing
`--root`; do not run `init` again. Existing client credentials and files are kept.

The first sync publishes the current Hikari workspace's saved chemical records
and receives the shared inventory. The same user-selected timer runs subsequent
chemical exchanges, including Sync now. Remote additions, edits and deletions
update the actual Chemicals view and its SQLite bundle automatically. An open
chemical editor defers application until the draft is saved or closed. Changing
workspaces during an exchange prevents applying the response to the new workspace.
The plugin reports the shared record count, published/received changes and conflicts.

Records are matched by their persistent ids. Multiple bottles or records with the
same CAS remain distinct. Location letters converge through one server-owned map.
Independent edits to different fields combine. If two users change the same field,
the existing server value stays, and the other proposal is saved in
`shared/chemical-conflicts/<hash>.json` with its author, base, proposed values and
conflicting fields. `chemicals conflicts` lists these files for administrator
review; `chemicals list` prints the live shared inventory. To apply an archived
proposal, review it and edit the chemical in Hikari, then sync again.

Chemical deletions use retained tombstones so offline or newly joining clients
cannot silently resurrect a deleted record. A concurrent delete/edit is archived
for review. This chemical behavior is separate from the file-copy rules below.
Samples, users, messages and other workspace records remain private; links from
local samples to a deleted chemical are removed locally. Chemical change logs
remain local. Only the chemical records and location map are shared.

The shared registry lives in `shared/chemicals.json` outside client folders, and
has a limit of 20,000 identities including deletion tombstones and an 8 MiB exchange.
Each record is limited to 64 KiB. Back up the complete server root, including the
registry, `shared/chemical-revisions.log` and conflict archive. SQLite files remain excluded from folder copies;
shared Chemicals uses a record-level API and the normal local SQLite writer.

After restoring an older backup (or replacing a lost root), the server no longer
knows the revision each client last saw. The first client to sync re-publishes
the chemical records it had confirmed, so later edits are not reverted; the plugin
reports how many were restored. An edit another user makes to the same record
between the restore and that sync is overwritten. Published projects keep only
their latest revision on the server.

## Sync behavior and limits

- New files are copied in either direction. A file changed only on one side
  replaces the unchanged counterpart. Hashes compare file content, not clocks.
- If both copies changed, the local content is preserved on both sides as
  `name.conflict-<local-hash>-<server-hash>.ext`. The server version occupies the
  original path. Differing files on first sync follow the same rule. Review and
  rename conflict copies as needed; the plugin reports their count.
- **File deletions do not propagate.** A file missing on one side is restored from the
  other. To remove a synced file permanently, pause sync and delete both copies.
  File renames therefore leave the old path behind until it is removed on both
  sides. Empty directories, permissions, timestamps and other metadata are not
  synchronized.
- Writes use temporary files and conditional content hashes. Concurrent changes
  stop the run and are reconciled on the next attempt. Every completed file is
  checkpointed so an interruption does not discard successful work. Runs never
  overlap; the interval starts after the preceding run finishes. Offline errors
  are shown in the plugin and retried at the selected interval.
  Checkpoints append small journal records for changed hashes and compact once
  when a changed run finishes. Unchanged runs do not rewrite the checkpoint.
  Temporary files use short sibling names, so a 255-byte filename can transfer;
  conflict names are shortened at UTF-8 character boundaries when necessary.
- The interval is 10 seconds through 7 days. A file is limited to 64 MiB and each
  folder to 20,000 files, 50 levels of nesting, and an 8 MiB manifest response.
  Files are hashed each run; choose a longer period for large trees.
- Symlinks and special files are skipped. `.git`, `node_modules`, `.hikari-sync`,
  `.DS_Store`, `.ssh`, `.aws`, `.codex`, `.env`/`.env.*`, and `.db`, `.sqlite`,
  `.sqlite3` files and their WAL/SHM sidecars are excluded. These databases cannot
  safely be copied while open. Chemicals uses the shared record API described above;
  use database exports for other databases that need synchronization.
  This exclusion list is fixed in this release. It is not a general secret scanner.
- Paths must be portable between desktop systems. Unsafe names, traversal and
  symlink destinations are refused. Case/Unicode collisions and file/folder path
  collisions stop sync before any transfer; rename the conflicting entries.
- Downloaded files change **on disk**. Hikari's already open editors and records
  are not automatically reloaded or merged; reopen/import them to see remote edits.
  Choose a dedicated documents folder when testing with live Hikari data.
- A credential identifies a single namespace; clients cannot list or download
  another client's files. The shared Chemicals API is available to every enabled
  client. There is no remote shell, file-delete API, account signup, or server-side
  synchronization timer. The desktop initiates
  synchronization at the user's chosen period.

## Development and verification

```sh
node --test tests/selfchecks/server-*.test.cjs
npm run build:ui
node node_modules/electron/cli.js tests/qa/server-sync-electron.cjs
node node_modules/electron/cli.js tests/qa/server-sync-keychain-electron.cjs
```

Run these from the repository root. The HTTP integration tests and Electron QA use
temporary client/server folders and localhost only. Electron QA uses a test
credential vault to avoid opening the user's keychain; production uses Electron's
`safeStorage`. The separate macOS native keychain probe deliberately uses mock
Keychain with synthetic credentials to verify that the host blocks it and clears
legacy tokens. They do not contact or modify a production server.

The wire protocol is version 1: authenticated `GET /v1/status`,
`GET /v1/manifest`, and `GET`/`PUT /v1/files?path=<relative-path>`. GET requires
If-Match; PUT requires If-Match for replacement or If-None-Match: * for creation.
There is no filesystem path or client-id selector in the file-transfer protocol.
Shared Chemicals uses authenticated `POST /v1/chemicals/sync` with versioned record
changes. `GET /v1/status` advertises `capabilities.sharedChemicals: 1`.

Project viewing uses `GET /v1/projects`, `GET /v1/projects/view?key=...`, and
`GET /v1/projects/file?key=...&path=...`. Authenticated owners publish through
`POST /v1/projects/publish` and `PUT /v1/projects/blob?hash=...`. View-all permission
is managed by the administrator CLI or authorized Members managers.

Project collaboration advertises `capabilities.projectCollaboration: 1`.
`GET /v1/projects/sharing?key=...` and `POST /v1/projects/sharing` manage invitations
for owners and `projects:share` managers. POST takes `{ key, revision, members }`
with client IDs. `POST /v1/projects/edit` takes a complete publication plus
`key`, `baseRevision` and optional `prepare`; only the owner or an invited editor
can use it. Shared assets upload through `/v1/projects/blob?key=...&hash=...`.
Once sharing is activated, legacy unconditional publication is refused even if
all invitations are later removed. Upgrade old owner clients before editing.

Workflow collaboration advertises `capabilities.workflowCollaboration: 1`.
`GET /v1/workflows?projectKey=...` lists project workflows;
`GET /v1/workflows/view?projectKey=...&workflowId=...` returns participants,
definition labels, runs, progress and per-step revisions. `POST /v1/workflows/change`
takes `{ projectKey, workflowId, action, ... }` (1 MiB request limit). Actions are
`startRun` (`name`, `structureRevision`, optional `notes`/`activeBranchRootIds`),
`assign`/`claim` (`runId`, `blockId`, step `revision`, `assigneeId` for assign),
`updateStep` (`runId`, `blockId`, step `revision`, `status`, optional `result`,
`values`, `assigneeId`), and `branches` (`runId`, run `revision`, `activeBranchRootIds`).
Project owners and invited editors can change shared runs. Other authorized
project viewers can only read. Invalid transitions/stale writes return 409;
invalid input returns 400, lack of access 403, and revoked tokens 401. Workflow
changes use the same queue/account lock and atomic project publication as shared
edits, so results and their linked Notebook pages commit together.

Members uses authenticated `GET /v1/members` and `POST /v1/members`; status
advertises `capabilities.memberManagement: 1`. POST takes `{ action, id, ... }`
with `add`, `update`, `rotate` or `revoke`. Add/update require `name` and a known
`permissions` array; update/rotate/revoke require the member's current opaque
`revision`. All requests require `members:manage`. Only add/rotate responses
include the newly issued `{ id, token }` credential.


## Shared workflow template library (0.9.0)

Workflow templates have no owner and are available to every enabled authenticated
account on the server. The `sharedWorkflowTemplates: 1` capability advertises this
library. The plugin synchronizes definitions at the user's chosen interval;
run results, Notebook pages and project records keep their existing access scope.

`POST /v1/workflow-templates/sync` takes `{ protocol: 1, changes: [...] }`.
Each change is `{ id, base, baseHash, value }`; `base` and `value` are a template
or null, and `baseHash` is SHA-256 of the canonical base (null for a new identity).
An empty batch reads the library. Every account may add, edit or delete definitions
without a project invitation or Members management grant. Requests are reauthenticated
under the administration lock before committing. Revoked accounts are denied.

The response is `{ protocol: 1, entries: [{id,value}], participants: [{id,name,avatar}],
uploaded, conflicts }`. Only enabled public profiles are returned. Tokens, hashes
and permissions are excluded. Templates contain an ID, name, description, blocks,
links, timestamps and `shared: true`; protocol blocks carry bounded instruction
snapshots. Owner IDs, project bindings, file paths, results and default assignees
are excluded. Limits are 2,000 identities, 1,000 steps per definition, 1 MiB per
definition and 8 MiB per exchange. Definitions persist in `shared/workflow-templates.json`.

Independent edits combine. Incompatible edits retain the accepted template and
publish a deterministic conflict copy of the proposal; rejected deletion attempts
are archived. Tombstones prevent stale replicas from restoring a deleted identity.
Changing assignments on a run never changes the shared template. In Hikari, each
assigned step shows that person's photo or initials instead of a status dot, while
its border and status badge preserve progress information.
