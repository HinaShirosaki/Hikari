# MCP Tooling Walkthrough

Hikari exposes app tools exclusively through `src/main/agent/mcp-contract/`.
The former `src/main/agent/tools/` directory, its two JSON catalogs, catalog
loader, generic executor, registration layer, and unused batch orchestration
have been deleted. MCP definitions are the sole source of tool descriptions
and input schemas.

## Definitions and validation

`mcp-contract/direct-tools/index.js` loads each public definition and handler
independently, applies tool-access settings and workflow policy, and isolates
module failures. A definition can live in its tool's JavaScript module or in
`direct-tools/schemas/<name>.json`. Each JSON file contains that tool's complete
public definition; there is no parallel internal schema catalog.

`mcp-contract/validation.js` validates arguments against a tool's own definition.
`generic-app-tool.js` adapts an explicit MCP definition to an app backend.
It does not select tools, generate arguments, or read another catalog. Codex
owns tool choice, ordinary shell/Python work, web search, and generic helpers.

## App backends

`mcp-contract/app-services/index.js` composes fixed feature backends. Its
`execute(serviceId, args, context)` method preserves the result envelope used
by the app callback host and app-owned staging. It has no tool registration
API, prompt builder, batch state, or schema catalog.

The 14 backend IDs support existing MCP adapters: inventory and notebook
lookup/list, protocol lookup/generation, notebook drafts, assay tables, Plotly
graphs, scratch containers, memory, literature search, paper download/analysis,
and purchase recommendations. The unused `notebook-generation` and
`paper-search` dispatcher entries are gone. Notebook generation and local
paper retrieval remain ordinary implementation functions in their features.

| Capability | Implementation owner |
| --- | --- |
| Inventory lookup (sample_lookup, chemical_lookup) | `mcp-contract/services/inventory/` |
| Notebook lookup, drafts and generation | `mcp-contract/services/notebook/` |
| Protocol matching, generation and saving | `mcp-contract/services/protocol/` |
| Plotly graph state and figures | `mcp-contract/services/plotly/` |
| Product sourcing | `mcp-contract/services/procurement/` |
| Temporary exact values | `mcp-contract/services/container.js` |
| Assay scratch tables and transforms | `src/main/assay/` |
| Shared record lookup/storage | `src/main/storage/lookup-support.js` |
| Paper discovery, acquisition and analysis | `src/main/papers/` |
| Literature web retrieval | `src/main/papers/search/web-search.js` |
| Papers research helper lifecycle | `src/main/papers/workflow/research-agent.js` and `research-agent/` |

The Python implementation under `src/main/assay/python/` runs complete table
transforms and supports the existing application Python IPC. It is not a
standalone agent tool. The old general Python tool, managed repair agent, and
standalone shell runtime are deleted.

## Skills

Skill commands pass their arguments and active instructions to Codex.
`command-dispatch: tool` and `command-tool` are accepted as legacy metadata,
but no longer invoke internal services directly or bypass MCP access settings.

## Adding a direct MCP tool

Agent-facing tools live in the provider-neutral contract at
`src/main/agent/mcp-contract/`. To register a direct tool:

1. **Create** `direct-tools/<my-tool>.js`, modeled on
   [`ask-user.js`](../../../src/main/agent/mcp-contract/direct-tools/ask-user.js):

   ```js
   const MY_TOOL_MCP_TOOL = Object.freeze({
     name: 'my_tool',                       // snake_case, stable
     description: 'One sentence on when the agent should call this.',
     annotations: buildReadOnlyToolAnnotations('My tool'), // or buildWriteToolAnnotations
     inputSchema: { type: 'object', additionalProperties: false /* … */ }
   });

   async function callMyTool(args, context, deps) {
     // validate args, do the work, return a structured result
   }
   ```

2. **Register** in
   [`direct-tools/index.js`](../../../src/main/agent/mcp-contract/direct-tools/index.js):
   add a `['./my-tool.js', 'MY_TOOL_MCP_TOOL', 'callMyTool']` row to the load
   table. `loadDirectMcpTools()` requires each module on its own, so a tool
   that fails to load is reported and skipped instead of taking the server
   down. The stdio MCP server, tool router, and definition listing all read the
   resulting `DIRECT_MCP_TOOLS`.
3. **Expose to Codex** in
   [`instructions.js`](../../../src/main/agent/mcp-contract/instructions.js): add
   `'my_tool'` to `HIKARI_MCP_TOOL_NAMES` (this becomes `enabled_tools` in the
   Codex `config.toml` written by `codex-agent/runtime-files.js`), add its
   route to `HIKARI_MCP_TOOL_ROUTES` in `tool-routing.js`, and put its usage
   rules in the tool's own `description`. Codex reads the description when it
   looks the tool up; the MCP server `instructions` are not read as rules.
4. **Keep [mcp-contract.md](../mcp-contract/mcp-contract.md) and
   `mcp-contract.json` in sync.** Tests compare several snapshot entries with
   the live definitions.

New tools appear in **Settings > Tool access** automatically (the list is
`HIKARI_MCP_TOOL_NAMES`), and a switched-off tool is left out of
`enabled_tools`.

Existing app services can be bridged with an explicit public definition via
[`generic-app-tool.js`](../../../src/main/agent/mcp-contract/direct-tools/generic-app-tool.js)
instead of duplicating adapter plumbing. A module can also own its tools
in its own tree and point the load table at them — the papers module does this
with the four files in `src/main/papers/store/intake/mcp/`, and the Sequence
Viewer exports a whole group (`SEQUENCE_MCP_TOOLS`) through
`direct-tools/sequence-tools.js`. Those are the patterns to copy.

## Skills

A skill is a `SKILL.md` (YAML frontmatter + markdown body) teaching the agent
when and how to use a capability.

**Official (module-owned) skills** ship with the app as folders under
[`src/main/agent/codex-agent/official-skills/`](../../../src/main/agent/codex-agent/official-skills/),
read at startup by
[`official-mcp-skills.js`](../../../src/main/agent/codex-agent/official-mcp-skills.js)
into `OFFICIAL_MCP_SKILLS`:

1. Add `official-skills/hikari-<name>/SKILL.md` with `name`/`description`
   frontmatter and a `<!-- HIKARI_OFFICIAL_MCP_SKILL:<name> -->` marker line.
   Put long material in files beside it (for example `references/*.md`) and
   link them from `SKILL.md`; they are released with it.
2. If the skill depends on MCP tools, list them under its id in
   `OFFICIAL_MCP_SKILL_TOOL_REQUIREMENTS`. When any of them is switched off in
   **Settings > Tool access**, the skill is withdrawn from the workspace.
3. That's it — before each agent request the app releases each enabled
   official skill into `<Codex runtime home>/skills/<directory>/SKILL.md`
   (`ensureCodexCliSkillFolder`). Codex reads that folder for every run, with
   or without a project; copies older builds left in a workspace's
   `.agents/skills` are removed so Codex does not list them twice. Release is
   idempotent: a file carrying the marker is Hikari's to update or withdraw, and
   a file *without* it (hand-edited by the user) is preserved, never
   overwritten.

`hikari-paper-retrieval` and `hikari-sequence-viewer` are reference examples —
their modules own both the MCP tools (above) and the skill instructing the
agent to use them.

**External skills** are user-provided: any `<folder>/SKILL.md` under
`~/.hikari/skills`, `~/.agents/skills`, `<workspace>/.agents/skills`, or
`<workspace>/skills`, discovered at runtime by
[`agent-skill-runtime.js`](../../../src/main/agent/skills/agent-skill-runtime.js)
and toggled in **Settings → External skills**. Frontmatter (all optional except
`name`/`description`):

| Field | Meaning |
| --- | --- |
| `name`, `description` | Identity and the trigger text shown to the agent. |
| `user-invocable` | Expose as a `/command` (default `true`). |
| `disable-model-invocation` | Command-only; hidden from agent prompts. |
| `command-dispatch: tool` + `command-tool` | Legacy metadata; commands now pass instructions to Codex. |
| `command-arg-mode` | Legacy metadata; arguments are passed as the skill request text. |
| `metadata: {"openclaw": {"requires": {…}, "os": [...], "always": true}}` | Eligibility gates: required binaries/env/config, OS filter, always-on. |

The official skills under `official-skills/` show the `name`/`description`
frontmatter and body layout; external skills use the same format.

Rule of thumb: if the skill documents a capability your module ships, put it in
`OFFICIAL_MCP_SKILLS` so it deploys and stays consistent with the code; use
external skill folders only for user- or site-specific additions.

## Smoke tests

`tests/support/agent-tool-smoke-test/` is a test-only runtime that creates many concrete tools directly and exercises them with lightweight fixtures or mocked structured responders.

It is useful for exercising tool runtimes in isolation with lightweight fixtures, independent of the live executor wired up for `agent:chat`.
