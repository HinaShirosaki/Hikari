# Agent Module Map

This map covers the live files under `src/main/agent`. Main composition is under `src/main/core/services/`; paper implementation is under `src/main/papers/`; IPC is under `src/main/ipc/register-agent-ipc/`.

## Codex path

| File | Role |
| --- | --- |
| `codex-agent/runtime.js` | production whole-turn runtime |
| `codex-agent/prompts.js` | prompt and bounded MCP context builders |
| `codex-agent/payloads.js` | final Codex payload normalization |
| `codex-agent/stream-events.js` | Codex stream progress plus tool-event projection |
| `codex-agent/artifacts.js` | Codex-specific notebook/protocol tool-event extraction |
| `codex-agent/runtime-files.js` | Codex runtime home, AGENTS, and MCP config files (the `HIKARI_MCP_CONFIG` block) |
| `codex-agent/agent-instructions.js` | Codex-specific rules; the tool contract itself comes from the MCP server's `instructions` |
| `codex-agent/session-recovery.js` | detects a Codex session that can no longer be resumed and starts a fresh one seeded with the recent conversation |
| `codex-agent/desktop-mcp-prompt.js` | the **Connect Codex Desktop** setup prompt |
| `codex-agent/official-mcp-skills.js` | released Hikari skill materialization into the Codex runtime home's `skills/`, and removal of older `.agents/skills/` copies |
| `codex-agent/official-skills/` | the bundled `SKILL.md` folders (assay/Plotly, container, HTML output, notebook draft, paper intake/retrieval, protocol generation, sequence viewer) |

## MCP contract

| Path | Role |
| --- | --- |
| `mcp-contract/stdio-server.js` | Hikari's MCP tool server: stdio entrypoint for Codex Desktop (Node), and built per request by `host.js` `/agent` for in-app Codex |
| `mcp-contract/electron-stdio-entry.js` | the same server started by `main.js --hikari-mcp-stdio` inside a packaged app |
| `mcp-contract/host.js`, `mcp-contract/host-client.js` | in-process loopback MCP host (`/agent` tool server for in-app Codex, `/mcp` relay) and the stdio server's client for the relay |
| `mcp-contract/gateway.js` | normalized tool routing |
| `mcp-contract/instructions.js` | source of Hikari MCP instructions and the canonical tool-name list |
| `mcp-contract/tool-availability.js` | applies **Settings > Tool access** (`disabledMcpToolNames`) |
| `mcp-contract/notebook-suggestion-policy.js` | the reduced tool set for background suggestion runs |
| `mcp-contract/result-shaping/` | bounds oversized tool results before the model reads them |
| `mcp-contract/direct-tools/index.js` | direct-tool allow-list and router |
| `mcp-contract/direct-tools/*.js` | individual schemas, annotations, and handlers |

## Runtime and shared support

| File | Role |
| --- | --- |
| `runtime/agent-chat-request.js` | the `agent:chat` request pipeline: lifecycle, session logging, progress, controller call, response projection |
| `runtime/agent-runtime-support.js` | snapshot and prompt-context normalization |
| `runtime/agent-sub-app-api.js` | narrow Agent-facing adapters for app domains |
| `runtime/tool-artifacts/protocol-generation.js` | provider-neutral protocol artifact normalization and aggregation |
| `runtime/tool-artifacts/plotly-graph.js` | provider-neutral Plotly artifact normalization and extraction |
| `runtime/artifact-recovery/protocol-generation.js` | prose-to-protocol recovery and direct-tool retry orchestration |
| `shared/agent-controller-utils.js` | provider/model settings and trace helpers |
| `shared/agent-observability.js` | lifecycle recording, failure classification, log rotation |
| `shared/agent-runtime-registry.js` | small runtime-factory registry |
| `shared/agent-llm-provider-bridge.js`, `shared/llm-providers/` | Codex CLI requests used by deterministic sub-tools |
| `shared/controller-utils/` | provider settings, result summaries, and tracing helpers behind `agent-controller-utils.js` |
| `shared/agent-inventory-search-terms.js` | the one inventory search-term builder |
| `html-output/preview-service.js` | the sandboxed `hikari-html://` protocol and `agent:html-preview` handler |

## Context and skills

| File | Role |
| --- | --- |
| `context/agent-chat-log.js` + `context/chat-log/` | renderer chat sessions and internal rows (session index, persisted display rows, assistant messages, agent questions, Codex session ids) |
| `context/agent-memory.js` | sparse long-term Agent memory tool |
| `skills/agent-skill-runtime.js` | installed and official skill discovery |

## Tools

| Path | Role |
| --- | --- |
| `mcp-contract/direct-tools/` | public MCP definitions and handlers |
| `mcp-contract/direct-tools/schemas/` | tool-owned public JSON definitions |
| `mcp-contract/validation.js`, `schema-validation.js` | public argument validation |
| `mcp-contract/app-services/` | fixed feature backends used by MCP adapters |
| `mcp-contract/services/inventory/` | inventory lookup |
| `mcp-contract/services/notebook/` | notebook lookup, drafts and generation |
| `mcp-contract/services/protocol/` | protocol matching, generation and saving |
| `mcp-contract/services/plotly/` | scratch Plotly graph state and figures |
| `mcp-contract/services/procurement/` | product sourcing |
| `src/main/assay/` | scratch tables and internal Python transforms |
| `src/main/papers/search/web-search.js` | literature web retrieval |
| `src/main/papers/workflow/research-agent.js` | internal research helper lifecycle |
| `src/main/storage/lookup-support.js` | shared record lookup and storage |


Paper search/download/analysis tools call implementations under `src/main/papers`; they should not be moved back into this package.

## Start here

1. `src/main/ipc/register-agent-ipc/agent-chat-handler.js` and `src/main/agent/runtime/agent-chat-request.js`
2. `src/main/ipc/register-agent-ipc/agent-controller-core.js`
3. `src/main/core/services/create-agent-services.js`
4. `src/main/agent/codex-agent/runtime.js`
5. `src/main/agent/mcp-contract/direct-tools/index.js`
