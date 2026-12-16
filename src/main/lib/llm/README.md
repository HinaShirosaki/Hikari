# Main LLM Foundation

This folder contains the primitives shared by the main-process Agent, Papers, Codex, and direct-LLM runtimes.

- `runtime-helpers.js`: common request facade, JSON parsing and text normalization over the Codex request functions (`agent/shared/codex-llm.js`).
- `request-context.js`: per-request AsyncLocalStorage context and cancellation helpers.
- `direct-llm.js`: the table of direct (non-agent) LLM tasks — paper summary and extraction, protocol polish, notebook naming and conclusions, selection insights, inventory header mapping — served over `llm:direct-generate`.
- `chat-log-transformer.js` and `chat-log-transform/`: the monitor that turns raw agent chat logs into per-session files.

The Codex transport is `src/main/lib/codex-cli-provider/`; Agent-specific orchestration remains under `src/main/agent/`. Code in `src/main/papers/` may depend on this neutral package but must not import Agent tools or controllers directly.
