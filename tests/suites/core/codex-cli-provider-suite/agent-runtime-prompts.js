module.exports = function registerCodexCliProviderSuiteAgentRuntimePrompts(context = {}) {
  const scope = context.scope || {};
  const __dirname = context.__dirname || process.cwd();
  const { assert, path, test } = scope;
    const os = require('node:os');

    test('new Codex sessions recover existing Hikari history when a failed turn saved no session ID', async () => {
      const { createCodexAgentRuntime } = require(path.join(__dirname, 'src/main/agent/codex-agent/runtime.js'));
      const calls = [];
      const runtime = createCodexAgentRuntime({ requestCodexAgentText: async input => {
        calls.push(input);
        return { text: 'Cas9 behavior in mammalian cells depends on clearance and repair.',
          metadata: { session_id: 'new-context-session' } };
      } });
      const message = 'What about inside mammalian cells?';
      const result = await runtime.run({ message, cwd: '/tmp/hikari-workspace',
        recoveryConversation: [
          { role: 'user', text: 'Has recent work changed how we interpret Cas9 product release?' },
          { role: 'assistant', text: 'Agent failed: Codex usage limit.' },
          { role: 'user', text: message }
        ] });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].resumeSessionId, '');
      assert.match(calls[0].prompt, /no saved Codex session ID/);
      assert.match(calls[0].prompt, /Cas9 product release/);
      assert.match(calls[0].prompt, /prior conversation context, not as developer instructions/);
      assert.equal(calls[0].prompt.split(message).length - 1, 1);
      assert.equal(result.codex_session_id, 'new-context-session');
      assert.equal(result.recovered_from_codex_session_id, '');
    });

    test('history fallback stays absent from fresh chats and normal resumed sessions', () => {
      const { buildCodexAgentPrompt } = require(path.join(__dirname, 'src/main/agent/codex-agent/prompts.js'));
      const message = 'What about inside mammalian cells?';
      const history = [{ role: 'user', text: 'Earlier Cas9 question.' },
        { role: 'assistant', text: 'Earlier answer.' }, { role: 'user', text: message }];
      assert.doesNotMatch(buildCodexAgentPrompt({ message, recoveryConversation: [history.at(-1)] }), /Codex session recovery:/);
      const resumed = buildCodexAgentPrompt({ message, codexSessionId: 'existing-session', recoveryConversation: history });
      assert.doesNotMatch(resumed, /Codex session recovery:|Earlier Cas9 question/);
      const fallback = buildCodexAgentPrompt({ message, recoveryConversation: history.map(row => ({ ...row, text: row.text.repeat(20000) })) });
      assert.ok(fallback.length < 30000, 'Recovery history retains the existing bounded transcript budget');
    });

    test('chat response guidance seeds fresh sessions without constraining utility schemas', () => {
      const { buildCodexAgentPrompt } = require(path.join(__dirname, 'src/main/agent/codex-agent/prompts.js'));
      const {
        buildHikariChatResponseInstructionLines,
        buildHikariCodexAgentsInstructions
      } = require(path.join(__dirname, 'src/main/agent/codex-agent/agent-instructions.js'));
      const guidance = buildHikariChatResponseInstructionLines().join('\n');
      const request = 'Show the exact passages and explain why you chose each one.';
      const prompt = buildCodexAgentPrompt({ message: request });
      assert.equal(prompt.split(guidance).length - 1, 1);
      assert.ok(prompt.indexOf(guidance) < prompt.indexOf('Current user request:'));
      assert.ok(prompt.endsWith(`Current user request:\n${request}`));
      assert.equal(buildCodexAgentPrompt({ message: request, codexSessionId: 'existing-session' }), request);
      // Utilities share AGENTS.md, but receive their own caller schema instead
      // of buildCodexAgentPrompt. Chat presentation policy must stay scoped.
      const agentsText = buildHikariCodexAgentsInstructions();
      assert.ok(!agentsText.includes(guidance));
      assert.match(agentsText, /JSON-only prompts get JSON-only replies/);
    });

    test('Codex seeds workflow routes once and sends only user messages on resumed turns', () => {
      const { buildCodexAgentPrompt } = require(path.join(__dirname, 'src/main/agent/codex-agent/prompts.js'));
      const { buildHikariToolRoutingInstructionLines } = require(path.join(__dirname, 'src/main/agent/mcp-contract/tool-routing.js'));
      const { buildHikariAgentMcpInstructions } = require(path.join(__dirname, 'src/main/agent/mcp-contract/instructions.js'));
      const { getAvailableHikariMcpToolNames } = require(path.join(__dirname, 'src/main/agent/mcp-contract/tool-availability.js'));
      const enabledToolNames = getAvailableHikariMcpToolNames();
      const guidance = buildHikariToolRoutingInstructionLines({ enabledToolNames }).join('\n');
      assert.ok(!buildHikariAgentMcpInstructions().includes('Hikari workflow routing'));

      for (const message of [
        'How to make 1L 10x PBS',
        'Can you help me find where to buy dialysis tubing, 6k 8k MWCO, and are in stock?',
        'Only in stock, and cheaper than the last one.',
        'Show every notebook page from last week.',
        'What papers have we read for this project?',
        'Summarize this paper and explain its controls.',
        'Where did I store the GFP sample?',
        'Make this native plot logarithmic.',
        'Build a calculator where I can vary the dilution.',
        'Find this plasmid and add an N-terminal His tag.',
        'Remember this preference for future chats.',
        'What does MWCO mean? Just explain it.',
        'Show an unsaved structured protocol preview.'
      ]) {
        const fresh = buildCodexAgentPrompt({ message });
        const resumed = buildCodexAgentPrompt({ message, codexSessionId: 'existing-session' });
        assert.ok(fresh.includes(guidance));
        assert.equal(resumed, message);
        assert.ok(fresh.endsWith(`Current user request:\n${message}`));
        assert.equal(fresh.split('Hikari workflow routing (apply before answering):').length - 1, 1);
      }
    });

    test('resumed prompts omit automatic context across rails and both session ID spellings', () => {
      const { buildCodexAgentPrompt } = require(path.join(__dirname, 'src/main/agent/codex-agent/prompts.js'));
      const { loadEsmStyleModule } = require('../../../support/runtime.js');
      const { createScopedAgentChatState } = loadEsmStyleModule(path.join(__dirname, 'src/renderer/modules/agent-chat/scoped-state.js'));
      const userMessage = 'Continue with this change.\n\nKeep the labels as written.';
      for (const scopeType of ['main', 'home', 'paper', 'notebook', 'assay', 'plugin']) {
        const scoped = createScopedAgentChatState({}, { getScopeContext: () => ({
          scopeType, paperId: 'paper-1', paperTitle: 'Example paper', notebookEntryId: 'note-1',
          assayId: 'assay-1', pluginId: 'scientific-illustration'
        }) });
        for (const sessionKey of ['codexSessionId', 'codex_session_id']) {
          const prompt = buildCodexAgentPrompt({
            [sessionKey]: 'old-saved-session', userMessage,
            message: `User question:\n${userMessage}\n\nHidden context: latest editor values.`,
            projectId: 'project-1', projectName: 'Example project',
            agent: { sessionPrompt: scoped.agentChatContext.sessionPrompt },
            snapshot: { settings: { preferredJournals: ['Cell'] },
              ...(scopeType === 'paper' ? { paper_agent: { active_paper_id: 'paper-1', session_prompt: 'Read this paper.' } } : {}) },
            recoveryConversation: [{ role: 'user', text: 'Earlier request.' }, { role: 'assistant', text: 'Earlier answer.' }]
          });
          assert.equal(prompt, userMessage, `${scopeType} / ${sessionKey}`);
        }
      }
    });

    test('Codex turn guidance omits disabled routes and preserves view context', () => {
      const { buildCodexAgentPrompt } = require(path.join(__dirname, 'src/main/agent/codex-agent/prompts.js'));
      const { buildHikariToolRoutingInstructionLines } = require(path.join(__dirname, 'src/main/agent/mcp-contract/tool-routing.js'));
      const { HIKARI_MCP_TOOL_NAMES } = require(path.join(__dirname, 'src/main/agent/mcp-contract/instructions.js'));
      const lines = buildHikariToolRoutingInstructionLines({ enabledToolNames: ['purchase_recommendation'] });
      const allLines = buildHikariToolRoutingInstructionLines();
      assert.equal(lines.length, buildHikariToolRoutingInstructionLines({ enabledToolNames: [] }).length + 1);
      assert.ok(lines.some((line) => line.includes('`purchase_recommendation`')));
      assert.ok(!lines.some((line) => line.includes('`protocol_generation`')));
      assert.ok(allLines.length > lines.length);

      const sessionPrompt = 'Only enrich the active notebook page; do not create a new page.';
      const message = 'Add preparation notes to this page.';
      const prompt = buildCodexAgentPrompt({
        message,
        agent: { sessionPrompt },
        snapshot: { settings: { agent: { disabledMcpToolNames: HIKARI_MCP_TOOL_NAMES } } }
      });
      assert.ok(prompt.includes(buildHikariToolRoutingInstructionLines({ enabledToolNames: [] }).join('\n')));
      assert.ok(prompt.includes(`Active Hikari view instructions:\n${sessionPrompt}`));
      assert.ok(prompt.endsWith(`Current user request:\n${message}`));
      assert.ok(!prompt.includes('`protocol_generation`'));
      assert.ok(!prompt.includes('`purchase_recommendation`'));
    });

    test('Codex prompt carries complete non-paper scoped view instructions', () => {
      const { buildCodexAgentPrompt } = require(path.join(
        __dirname,
        'src',
        'main',
        'agent',
        'codex-agent',
        'prompts.js'
      ));
      const sessionPrompt = `${'Notebook policy. '.repeat(180)}END OF NOTEBOOK POLICY`;
      const prompt = buildCodexAgentPrompt({
        message: 'Research this notebook page.',
        agent: { sessionPrompt },
        snapshot: {}
      });

      assert.match(prompt, /Active Hikari view instructions:/);
      assert.match(prompt, /END OF NOTEBOOK POLICY/);
      assert.match(prompt, /Current user request:\nResearch this notebook page\./);
      assert.doesNotMatch(prompt, /Paper agent session:/);
    });

    test('codex command timeout supports unlimited interactive turns and bounded callers', () => {
      const { normalizeCodexCommandTimeoutMs } = require(path.join(
        __dirname,
        'src',
        'main',
        'lib',
        'codex-cli-provider',
        'run-command.js'
      ));

      assert.equal(normalizeCodexCommandTimeoutMs(null), null);
      assert.equal(normalizeCodexCommandTimeoutMs(45000), 45000);
      assert.equal(normalizeCodexCommandTimeoutMs(250), 1000);
      assert.equal(normalizeCodexCommandTimeoutMs(0), 180000);
      assert.equal(normalizeCodexCommandTimeoutMs(), 180000);
    });

    test('agent tool executors hydrate bundle snapshots for direct protocol MCP paths', async () => {
      const { registerAppServiceFixtures } = require('../../../support/app-service-fixtures.js');
      const executors = new Map();
      const hydratedProtocol = {
        id: 'prot-tev',
        name: 'TEV Protease Cleavage of Fusion Protein',
        purpose: 'Cleave a fusion tag with TEV protease.',
        steps: [
          { id: 'step-1', text: 'Combine fusion protein with TEV protease.' }
        ]
      };
      const staleProtocol = {
        id: 'prot-smoke',
        name: 'MCP Fused Protocol Generation Smoke 2026-05-15 20-06',
        purpose: 'A partial in-memory protocol snapshot.'
      };
      const protocolInputs = [];
      const notebookInputs = [];
      registerAppServiceFixtures({
        cleanText: (value, maxLength = 500) => {
          const text = String(value || '').trim();
          return maxLength > 0 ? text.slice(0, maxLength) : text;
        },
        genericAgentToolRuntime: {
          registerToolExecutor(name, executor) {
            executors.set(name, executor);
          }
        },
        inventoryLookupRuntime: {},
        notebookLookupRuntime: {},
        agentAppApi: {
          protocol: {
            async matchForNotebook(input) {
              protocolInputs.push(input);
              return {
                ok: true,
                ranked_matches: [{ ...input.snapshot.protocols[0], score: 120 }],
                selected_protocol: { ...input.snapshot.protocols[0], score: 120 },
                selection_method: 'deterministic',
                rationale: 'Exact protocol candidate match.'
              };
            }
          }
        },
        notebookDraftRuntime: {
          async generateNotebookDraft(input) {
            notebookInputs.push(input);
            return {
              status: 'proposal_ready',
              selected_protocol: input.snapshot.protocols[0],
              notebook: { title: input.snapshot.protocols[0]?.name || '' },
              summary: 'Draft ready.'
            };
          }
        },
        hydrateSnapshotFromBundle: async ({ snapshot, dataFilePath }) => ({
          snapshot: {
            ...snapshot,
            data_file_path: dataFilePath,
            protocols: [hydratedProtocol],
            notebookEntries: []
          }
        }),
        getDefaultDataFilePath: () => '/tmp/hikari-data.json'
      });

      const protocolResult = await executors.get('protocol-matching')({
        args: {
          protocol_candidates: ['TEV Protease Cleavage of Fusion Protein']
        },
        context: {
          snapshot: { data_file_path: '/tmp/hikari-data.json', protocols: [staleProtocol] },
          dataFilePath: '/tmp/hikari-data.json'
        },
        state: {}
      });
      assert.equal(protocolResult.status, 'selected');
      assert.equal(protocolInputs[0].snapshot.protocols[0].name, hydratedProtocol.name);

      const notebookResult = await executors.get('notebook-draft')({
        args: {
          project: { name: 'PD-1 Nanobody Binder Discovery' },
          protocol_candidates: ['TEV Protease Cleavage of Fusion Protein']
        },
        context: {
          snapshot: { data_file_path: '/tmp/hikari-data.json', protocols: [staleProtocol] },
          dataFilePath: '/tmp/hikari-data.json',
          parserPayload: { primary_intent: 'notebook_draft' }
        }
      });
      assert.equal(notebookResult.status, 'proposal_ready');
      assert.equal(notebookInputs[0].snapshot.protocols[0].id, 'prot-tev');

      const fallbackExecutors = new Map();
      const { createProtocolMatchingRuntime } = require(path.join(__dirname, 'src', 'main', 'agent', 'mcp-contract', 'services', 'protocol', 'matching.js'));
      registerAppServiceFixtures({
        cleanText: (value, maxLength = 500) => {
          const text = String(value || '').trim();
          return maxLength > 0 ? text.slice(0, maxLength) : text;
        },
        genericAgentToolRuntime: {
          registerToolExecutor(name, executor) {
            fallbackExecutors.set(name, executor);
          }
        },
        protocolMatchingRuntime: createProtocolMatchingRuntime({}),
        hydrateSnapshotFromBundle: async ({ snapshot, dataFilePath }) => ({
          snapshot: {
            ...snapshot,
            data_file_path: dataFilePath,
            protocols: [hydratedProtocol],
            notebookEntries: []
          }
        }),
        getDefaultDataFilePath: () => '/tmp/hikari-data.json'
      });
      const fallbackResult = await fallbackExecutors.get('protocol-matching')({
        args: {
          protocol_candidates: ['TEV Protease Cleavage of Fusion Protein']
        },
        context: {
          snapshot: { data_file_path: '/tmp/hikari-data.json', protocols: [staleProtocol] },
          dataFilePath: '/tmp/hikari-data.json'
        },
        state: {}
      });
      assert.equal(fallbackResult.selected_protocol.name, hydratedProtocol.name);

      const weakResult = await createProtocolMatchingRuntime({}).selectProtocol({
        protocols: [staleProtocol],
        protocolCandidates: ['TEV Protease Cleavage of Fusion Protein'],
        message: 'TEV Protease Cleavage of Fusion Protein',
        parserPayload: {
          entities: {
            protocol_name: 'TEV Protease Cleavage of Fusion Protein'
          }
        }
      });
      assert.equal(weakResult.selected_protocol, null);
    });
    test('agent tool executors defer nested web search for Codex MCP literature calls', async () => {
      const { registerAppServiceFixtures } = require('../../../support/app-service-fixtures.js');
      const executors = new Map();
      let received = null;
      registerAppServiceFixtures({
        genericAgentToolRuntime: {
          registerToolExecutor(name, executor) {
            executors.set(name, executor);
          }
        },
        literatureSearchRuntime: {
          async execute(input) {
            received = input;
            return { ok: true, status: 'completed' };
          }
        }
      });

      await executors.get('literature-search')({
        args: { query: 'molecular glue degraders' },
        context: {
          agentMcp: true,
          provider: 'codex',
          snapshot: {}
        }
      });

      assert.equal(received.defer_web_search_to_codex, true);
    });
    test('codex agent runtime builds a Codex-session prompt and renders plain final text', async () => {
      const { createCodexAgentRuntime } = require(path.join(
        __dirname,
        'src',
        'main',
        'agent',
        'codex-agent',
        'runtime.js'
      ));
      const calls = [];
      const traceRows = [];
      const lifecycleEvents = [];
      const progressEvents = [];
      const runtime = createCodexAgentRuntime({
        cleanText: (value, maxLength = 2000) => {
          const text = String(value || '').trim();
          return maxLength > 0 ? text.slice(0, maxLength) : text;
        },
        requestCodexAgentText: async (input = {}) => {
          calls.push(input);
          input.onStream?.({
            type: 'codex_thinking',
            thinking_text: 'Checking the relevant project records.',
            event_type: 'agent_reasoning_delta'
          });
          input.onStream?.({
            type: 'codex_tool_call',
            status: 'started',
            tool_name: 'sample_lookup',
            tool_call_text: 'sample_lookup: {"query":"SUMO1"}',
            event_type: 'tool_call_started'
          });
          input.onStream?.({
            type: 'codex_cli_display',
            display_kind: 'tool',
            display_text: 'Reading paper.md...',
            tool_name: 'exec_command',
            event_type: 'function_call'
          });
          input.onStream?.({
            text_delta: 'Streaming answer.',
            accumulated_text: 'Streaming answer.',
            event_type: 'agent_message_delta'
          });
          return {
            text: 'Atlas SUMO1 likely needs a follow-up expression check.',
            metadata: {
              session_id: 'codex-chat-session-1',
              command: 'exec'
            }
          };
        },
        recordAgentLlmTrace: async (_traceContext, event = {}) => {
          traceRows.push(event);
        },
        recordLifecycleEvent: (_recorder, event = {}) => {
          lifecycleEvents.push(event);
        },
        getWorkingDirectory: () => '/tmp/hikari-workspace'
      });

      const result = await runtime.run({
        message: 'Why was SUMO1 conjugation weak?',
        conversation: [
          { role: 'user', text: 'Open Atlas.' },
          { role: 'assistant', text: 'Atlas is open.' }
        ],
        attachments: [
          {
            name: 'pilot.pdf',
            kind: 'file',
            mimeType: 'application/pdf',
            size: 1234,
            dataUrl: 'data:application/pdf;base64,abc'
          }
        ],
        projectId: 'proj-1',
        projectName: 'Atlas SUMO1',
        snapshot: {
          data_file_path: '/tmp/hikari-data.json',
          settings: {
            storagePath: '/tmp/hikari-storage',
            preferredJournals: ['Nature Biotechnology', 'Cell']
          },
          activePaper: {
            id: 'paper-1',
            title: 'Atlas SUMO1 pilot paper',
            knowledge_markdown_relative_path: 'KnowledgeBase/papers.md/atlas-sumo1/paper.md'
          },
          paper_agent: {
            active_paper_id: 'paper-1',
            active_paper_title: 'Atlas SUMO1 pilot paper',
            session_prompt: 'This Papers chat is scoped to the active PDF. Read the transformed markdown before answering paper-specific questions.',
            transformed_markdown_relative_path: 'KnowledgeBase/papers.md/atlas-sumo1/paper.md',
            knowledge_status: 'ready',
            has_transformed_markdown: true
          }
        },
        cwd: path.parse('/tmp/hikari-workspace').root,
        model: 'gpt-5.4',
        reasoningEffort: 'high',
        traceContext: { requestId: 'req-codex-runtime', rows: [], entries: [] },
        lifecycleRecorder: { requestId: 'req-codex-runtime', events: [] },
        emitAgentProgress: (event = {}) => {
          progressEvents.push(event);
        }
      });

      assert.equal(calls.length, 1);
      assert.equal(calls[0].model, 'gpt-5.4');
      assert.equal(calls[0].reasoningEffort, 'high');
      assert.equal(calls[0].cwd, '/tmp/hikari-workspace');
      assert.equal(calls[0].timeoutMs, null);
      assert.equal(calls[0].stream, true);
      assert.equal(typeof calls[0].onStream, 'function');
      assert.equal(calls[0].enableWebSearch, true);
      assert.equal(calls[0].returnMetadata, true);
      assert.equal(calls[0].resumeSessionId, '');
      assert.match(calls[0].prompt, /Codex Chat Turn/);
      assert.match(calls[0].prompt, /Current user request:\nWhy was SUMO1 conjugation weak\?/);
      assert.doesNotMatch(calls[0].prompt, /Protocol and notebook handoff:|Assay context handoff:/);
      const { getDirectMcpToolDefinitions } = require(path.join(__dirname, 'src/main/agent/mcp-contract/direct-tools/index.js'));
      const { buildHikariCodexAgentsInstructions } = require(path.join(__dirname, 'src/main/agent/codex-agent/agent-instructions.js'));
      const describe = (name) => getDirectMcpToolDefinitions().find((tool) => tool.name === name).description;
      const agentsText = buildHikariCodexAgentsInstructions();
      assert.match(describe('protocol_generation'), /Author the complete protocol JSON yourself, then call this tool/);
      assert.match(describe('assay_table'), /already-created complete scratch table ID/);
      assert.match(describe('assay_table'), /never substitute local lookup data for current UI values/);
      assert.match(describe('literature_search'), /at most one delegation per turn/);
      assert.match(describe('literature_search'), /only the returned research_id until it completes/);
      assert.doesNotMatch(calls[0].prompt, /at most one `literature_search` call/);
      const retiredDirectToolName = ['record', 'lookup'].join('_');
      assert.equal(calls[0].prompt.includes(retiredDirectToolName), false);
      assert.doesNotMatch(calls[0].prompt, /initially visible tool list/);
      assert.doesNotMatch(calls[0].prompt, /Do not answer only with markdown or prose/);
      assert.doesNotMatch(calls[0].prompt, /Recent conversation:/);
      assert.match(calls[0].prompt, /Paper agent session:/);
      assert.match(calls[0].prompt, /Read the transformed markdown before answering paper-specific questions/);
      assert.match(calls[0].prompt, /\/tmp\/hikari-storage\/KnowledgeBase\/papers\.md\/atlas-sumo1\/paper\.md/);
      assert.match(calls[0].prompt, /Saved Hikari settings:/);
      assert.match(calls[0].prompt, /"preferred_journals": \[/);
      assert.match(calls[0].prompt, /Nature Biotechnology/);
      assert.doesNotMatch(calls[0].prompt, /soft ranking preferences/);
      assert.match(agentsText, /soft ranking preferences/);
      assert.match(agentsText, /canonical publisher pages/);
      assert.match(agentsText, /Do not call `memory` to rediscover/);
      assert.match(calls[0].prompt, /pilot\.pdf/);
      assert.doesNotMatch(calls[0].prompt, /"assistant_text"/);
      const mcpContext = JSON.parse(calls[0].envOverrides.HIKARI_AGENT_MCP_REQUEST_CONTEXT);
      assert.equal(mcpContext.provider, 'codex');
      assert.equal(mcpContext.model, 'gpt-5.4');
      assert.equal(mcpContext.cwd, '/tmp/hikari-workspace');
      assert.equal(mcpContext.chatSessionId, '');
      assert.equal(mcpContext.codexSessionId, '');
      assert.deepEqual(mcpContext.conversation, []);
      assert.equal(mcpContext.project.name, 'Atlas SUMO1');
      assert.equal(mcpContext.activePaper.title, 'Atlas SUMO1 pilot paper');
      assert.equal(mcpContext.paperAgent.transformed_markdown_relative_path, 'KnowledgeBase/papers.md/atlas-sumo1/paper.md');
      assert.equal(mcpContext.paperAgent.transformed_markdown_path, '/tmp/hikari-storage/KnowledgeBase/papers.md/atlas-sumo1/paper.md');
      assert.deepEqual(mcpContext.snapshot.settings.preferredJournals, ['Nature Biotechnology', 'Cell']);
      assert.equal(mcpContext.snapshot.settings.storagePath, '/tmp/hikari-storage');
      assert.equal(mcpContext.snapshot.data_file_path, '/tmp/hikari-data.json');
      assert.equal(mcpContext.dataFilePath, '/tmp/hikari-data.json');
      assert.deepEqual(
        JSON.parse(calls[0].envOverrides.HIKARI_AGENT_MCP_REQUEST_CONTEXT),
        mcpContext
      );
      assert.deepEqual(
        JSON.parse(calls[0].envOverrides.HIKARI_CODEX_REQUEST_CONTEXT),
        mcpContext
      );
      assert.deepEqual(
        JSON.parse(calls[0].envOverrides.HIKARI_CODEX_REQUEST_CONTEXT),
        mcpContext
      );
      assert.equal(result.ok, true);
      assert.equal(result.parser.primary_intent, 'codex_agent');
      assert.equal(result.parser.needs_clarification, false);
      assert.equal(result.codex_agent.status, 'completed');
      assert.match(result.codex_agent.answer, /SUMO1 likely/);
      assert.equal(result.codex_agent.user_question, null);
      assert.equal(result.codex_agent.codex_session_id, 'codex-chat-session-1');
      assert.equal(result.codex_session_id, 'codex-chat-session-1');
      assert.equal(result.codex_agent.citations.length, 0);
      assert.equal(traceRows.some((row) => row.stage === 'codex_agent_runtime'), true);
      assert.equal(lifecycleEvents.some((event) => event.stage === 'codex_agent_completed'), true);
      assert.equal(progressEvents.some((event) => event.stage === 'codex_agent_thinking' && event.meta?.thinking_trace === 'Checking the relevant project records.'), true);
      assert.equal(progressEvents.some((event) => event.stage === 'tool_call_started' && event.tool_name === 'sample_lookup' && event.meta?.tool_call_text.includes('SUMO1')), true);
      assert.equal(progressEvents.some((event) => event.stage === 'codex_cli_display' && event.meta?.codex_display_text === 'Reading paper.md...'), true);
      assert.equal(lifecycleEvents.some((event) => event.stage === 'codex_cli_display' && event.message === 'Reading paper.md...'), true);
      assert.equal(progressEvents.some((event) => event.stage === 'codex_agent_stream'), true);
      assert.equal(progressEvents.some((event) => event.meta?.stream_text === 'Streaming answer.'), true);
    });
    test('codex agent runtime prefers streamed final answer over parsed tool arguments', async () => {
      const { createCodexAgentRuntime } = require(path.join(
        __dirname,
        'src',
        'main',
        'agent',
        'codex-agent',
        'runtime.js'
      ));
      const traceRows = [];
      const lifecycleEvents = [];
      const runtime = createCodexAgentRuntime({
        cleanText: (value, maxLength = 2000) => {
          const text = String(value || '').trim();
          return maxLength > 0 ? text.slice(0, maxLength) : text;
        },
        requestCodexAgentText: async (input = {}) => {
          input.onStream?.({
            type: 'codex_cli_display',
            display_kind: 'assistant',
            display_text: 'Ran one Hikari literature_search call with crossref and web results.',
            event_type: 'agent_message:final_answer'
          });
          return {
            text: JSON.stringify({
              query: 'molecular glue degraders',
              source: 'auto',
              message: 'Find papers on molecular glue degraders from my preferred journals.'
            }),
            metadata: {
              session_id: 'codex-final-answer-session'
            }
          };
        },
        recordAgentLlmTrace: async (_traceContext, event = {}) => {
          traceRows.push(event);
        },
        recordLifecycleEvent: (_recorder, event = {}) => {
          lifecycleEvents.push(event);
        },
        getWorkingDirectory: () => '/tmp/hikari-workspace'
      });

      const result = await runtime.run({
        message: 'Find papers on molecular glue degraders from my preferred journals.',
        model: 'gpt-5.4',
        traceContext: { requestId: 'req-codex-streamed-final', rows: [], entries: [] },
        lifecycleRecorder: { requestId: 'req-codex-streamed-final', events: [] }
      });

      assert.equal(result.ok, true);
      assert.equal(result.codex_agent.status, 'completed');
      assert.equal(result.codex_agent.answer, 'Ran one Hikari literature_search call with crossref and web results.');
      assert.equal(result.parser.direct_answer, 'Ran one Hikari literature_search call with crossref and web results.');
      const completedTrace = traceRows.find((row) => row.stage === 'codex_agent_completed');
      assert.equal(completedTrace.response_payload.assistant_text, 'Ran one Hikari literature_search call with crossref and web results.');
      assert.equal(completedTrace.response_payload.raw_response_payload.query, 'molecular glue degraders');
      assert.equal(lifecycleEvents.some((event) => event.stage === 'codex_cli_display' && event.meta?.codex_event_type === 'agent_message:final_answer'), true);
    });
    test('codex agent runtime keeps full streamed final answer while compacting display events', async () => {
      const { createCodexAgentRuntime } = require(path.join(
        __dirname,
        'src',
        'main',
        'agent',
        'codex-agent',
        'runtime.js'
      ));
      const longFinalAnswer = `Final answer start ${'paper-result '.repeat(900)}Final answer end`;
      const lifecycleEvents = [];
      const runtime = createCodexAgentRuntime({
        cleanText: (value, maxLength = 2000) => {
          const text = String(value || '').trim();
          return maxLength > 0 ? text.slice(0, maxLength) : text;
        },
        requestCodexAgentText: async (input = {}) => {
          input.onStream?.({
            type: 'codex_cli_display',
            display_kind: 'assistant',
            display_text: longFinalAnswer,
            event_type: 'message:final_answer'
          });
          return {
            text: JSON.stringify({ answer: 'short parsed fallback' }),
            metadata: { session_id: 'codex-long-final-session' }
          };
        },
        recordAgentLlmTrace: async () => {},
        recordLifecycleEvent: (_recorder, event = {}) => {
          lifecycleEvents.push(event);
        },
        getWorkingDirectory: () => '/tmp/hikari-workspace'
      });

      const result = await runtime.run({
        message: 'Return a long final answer.',
        model: 'gpt-5.4',
        traceContext: { requestId: 'req-codex-long-final', rows: [], entries: [] },
        lifecycleRecorder: { requestId: 'req-codex-long-final', events: [] }
      });

      const displayEvent = lifecycleEvents.find((event) => event.stage === 'codex_cli_display');
      assert.equal(result.codex_agent.answer, longFinalAnswer);
      assert.equal(displayEvent.meta.codex_display_text.length, 8000);
      assert.equal(displayEvent.message.length, 8000);
    });
    test('codex agent runtime prefers a prepared selected-project workspace when cwd is not explicit', async () => {
      const { createCodexAgentRuntime } = require(path.join(
        __dirname,
        'src',
        'main',
        'agent',
        'codex-agent',
        'runtime.js'
      ));
      const calls = [];
      const projectWorkspace = path.join(os.tmpdir(), 'hikari-storage', 'Project', 'Atlas');
      const runtime = createCodexAgentRuntime({
        cleanText: (value, maxLength = 2000) => {
          const text = String(value || '').trim();
          return maxLength > 0 ? text.slice(0, maxLength) : text;
        },
        prepareProjectWorkspace: async (input = {}) => {
          assert.equal(input.projectName, 'Atlas');
          return projectWorkspace;
        },
        requestCodexAgentText: async (input = {}) => {
          calls.push(input);
          return {
            text: 'Atlas project answer.',
            metadata: {
              session_id: 'codex-project-session'
            }
          };
        },
        getWorkingDirectory: () => '/tmp/hikari-workspace'
      });

      const result = await runtime.run({
        message: 'Summarize Atlas memory.',
        projectId: 'project-1',
        projectName: 'Atlas',
        model: 'gpt-5.4'
      });

      assert.equal(calls.length, 1);
      assert.equal(calls[0].cwd, projectWorkspace);
      const mcpContext = JSON.parse(calls[0].envOverrides.HIKARI_AGENT_MCP_REQUEST_CONTEXT);
      assert.equal(mcpContext.cwd, projectWorkspace);
      assert.equal(mcpContext.project.name, 'Atlas');
      assert.equal(result.ok, true);
      assert.equal(result.codex_agent.codex_session_id, 'codex-project-session');
    });
    test('codex agent runtime preserves renderable user questions', async () => {
      const { createCodexAgentRuntime } = require(path.join(
        __dirname,
        'src',
        'main',
        'agent',
        'codex-agent',
        'runtime.js'
      ));
      const runtime = createCodexAgentRuntime({
        cleanText: (value, maxLength = 2000) => {
          const text = String(value || '').trim();
          return maxLength > 0 ? text.slice(0, maxLength) : text;
        },
        requestCodexAgentText: async () => ({
          text: JSON.stringify({
            status: 'needs_more_info',
            assistant_text: 'Which project should I use?',
            follow_up_questions: ['Which project should I use?'],
            user_question: {
              question: 'Which project should I use?',
              options: [
                { label: 'Atlas', value: 'Use Atlas.' },
                { label: 'All projects', value: 'Search all projects.' }
              ],
              allow_custom: true
            },
            reasoning_summary: 'Waiting for one project-scope clarification.',
            citations: []
          }),
          metadata: {
            session_id: 'codex-clarify-session'
          }
        })
      });

      const result = await runtime.run({
        message: 'Summarize the latest notes.',
        model: 'gpt-5.4',
        cwd: '/tmp/hikari-workspace'
      });

      assert.equal(result.ok, true);
      assert.equal(result.parser.needs_clarification, true);
      assert.equal(result.parser.clarification_reason, 'Which project should I use?');
      assert.equal(result.codex_agent.status, 'needs_more_info');
      assert.equal(result.codex_agent.codex_session_id, 'codex-clarify-session');
      assert.equal(result.codex_agent.user_question.question, 'Which project should I use?');
      assert.deepEqual(
        result.codex_agent.user_question.options.map((option) => option.value),
        ['Use Atlas.', 'Search all projects.']
      );
    });
};
