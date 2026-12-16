module.exports = function registerAgentContractsBAgentRuntimeContracts(context = {}) {
  const scope = context.scope || {};
  const __dirname = context.__dirname || process.cwd();

  const { assert, path, test } = scope;
    const agentDir = path.join(__dirname, 'src', 'main', 'agent');
    const agentPath = (...parts) => path.join(agentDir, ...parts);

    test('MCP definitions pin each action-based tool contract', () => {
      const tools = require(agentPath('mcp-contract', 'direct-tools', 'index.js')).getDirectMcpToolDefinitions();
      const toolCallCatalog = Object.fromEntries(tools.map(tool => [tool.name.replaceAll('_', '-'), { input_schema: tool.inputSchema }]));
      const actionEnum = (name) => toolCallCatalog[name]?.input_schema?.properties?.action?.enum;

      assert.deepEqual(actionEnum('memory'), ['recall', 'remember', 'forget', 'list']);
      assert.deepEqual(actionEnum('container'), ['create', 'read', 'list', 'update', 'replace_range', 'rename', 'delete', 'clear']);
      assert.deepEqual(actionEnum('assay-table'), ['create', 'read', 'list', 'derive', 'add_column', 'python', 'delete', 'clear']);
      assert.deepEqual(actionEnum('plotly-graph'), ['create', 'read', 'list', 'update', 'inspect', 'delete', 'clear']);

      assert.deepEqual(toolCallCatalog.container?.input_schema?.properties?.source, {
        type: 'string',
        maxLength: 1200
      });
      assert.deepEqual(toolCallCatalog.container?.input_schema?.properties?.limit, {
        type: 'integer',
        minimum: 1,
        maximum: 50
      });
      assert.deepEqual(toolCallCatalog['plotly-graph']?.input_schema?.properties?.config, {
        type: 'object',
        additionalProperties: true
      });
      assert.equal(toolCallCatalog['assay-table']?.input_schema?.properties?.source_table_id, undefined);
      assert.equal(toolCallCatalog['plotly-graph']?.input_schema?.properties?.traces, undefined);
      assert.equal(toolCallCatalog['plotly-graph']?.input_schema?.properties?.frames, undefined);
      assert.equal(toolCallCatalog['protocol-generation']?.input_schema?.properties?.save?.type, 'boolean');

    });

    test('official MCP skill metadata matches Codex frontmatter constraints', () => {
      const { OFFICIAL_MCP_SKILLS } = require(agentPath(
        'codex-agent',
        'official-mcp-skills.js'
      ));

      for (const skill of OFFICIAL_MCP_SKILLS) {
        const frontmatter = skill.content.match(
          /^---\nname: (.+)\ndescription: (.+)\n---/u
        );
        assert.ok(frontmatter, `${skill.id} has malformed frontmatter`);
        const name = JSON.parse(frontmatter[1]);
        const description = JSON.parse(frontmatter[2]);
        assert.match(name, /^[a-z0-9-]+$/u);
        assert.equal(name.length <= 64, true);
        assert.equal(description.length <= 1024, true);
        assert.doesNotMatch(description, /[<>]/u);
      }
    });
    test('official MCP skill direct-call JSON examples pass production validation', async () => {
      const { OFFICIAL_MCP_SKILLS } = require(agentPath(
        'codex-agent',
        'official-mcp-skills.js'
      ));
      const { createDirectMcpToolRouter } = require(agentPath(
        'mcp-contract',
        'direct-tools',
        'index.js'
      ));
      const executedCalls = [];
      const router = createDirectMcpToolRouter({
        runTool: async (toolId, args) => {
          executedCalls.push({ toolId, args });
          return {
            ok: true,
            status: 'completed'
          };
        }
      });
      const extractActionExamples = (markdown = '') => Array.from(
        String(markdown || '').matchAll(/`(\{[^\n`]*"action"[^\n`]*\})`/gu),
        (match) => JSON.parse(match[1])
      );
      const extractWrappedActionExamples = (skill = {}) => Array.from(
        [skill.content, ...Object.values(skill.files || {})].join('\n').matchAll(/```json\s*([\s\S]*?)```/gu),
        (match) => JSON.parse(match[1])
      ).filter((example) => example?.tool && example?.arguments?.action);
      const containerSkill = OFFICIAL_MCP_SKILLS.find((skill) => skill.id === 'container');
      const assayPlotlySkill = OFFICIAL_MCP_SKILLS.find((skill) => skill.id === 'assay-plotly');

      assert.ok(containerSkill);
      assert.ok(assayPlotlySkill);
      const assayPlotlyExamples = extractWrappedActionExamples(assayPlotlySkill);

      const groups = [
        {
          directTool: 'container',
          appTool: 'container',
          examples: extractActionExamples(containerSkill.content),
          expectedCount: 7
        },
        {
          directTool: 'assay_table',
          appTool: 'assay-table',
          examples: assayPlotlyExamples
            .filter((example) => example.tool === 'assay_table')
            .map((example) => example.arguments),
          expectedCount: 6
        },
        {
          directTool: 'plotly_graph',
          appTool: 'plotly-graph',
          examples: assayPlotlyExamples
            .filter((example) => example.tool === 'plotly_graph')
            .map((example) => example.arguments),
          expectedCount: 3
        }
      ];

      for (const group of groups) {
        assert.equal(group.examples.length, group.expectedCount);
        for (const args of group.examples) {
          const callCount = executedCalls.length;
          const result = await router.callTool(group.directTool, args, {});
          assert.notEqual(
            result.status,
            'invalid_arguments',
            `${group.directTool} rejected ${JSON.stringify(args)}: ${result.error || 'unknown validation error'}`
          );
          assert.equal(executedCalls.length, callCount + 1);
          assert.equal(executedCalls.at(-1).toolId, group.appTool);
        }
      }

      assert.equal(
        groups[1].examples.some((example) => Object.prototype.hasOwnProperty.call(example, 'source_table_id')),
        false
      );
      assert.equal(
        groups[2].examples.some((example) => Object.prototype.hasOwnProperty.call(example, 'traces')),
        false
      );

      const validCallCount = executedCalls.length;
      const deprecatedAssayAlias = await router.callTool('assay_table', {
        action: 'derive',
        source_table_id: '1',
        columns: []
      }, {});
      const deprecatedPlotlyAlias = await router.callTool('plotly_graph', {
        action: 'create',
        traces: [{ type: 'scatter', x: [1], y: [2] }]
      }, {});
      assert.equal(deprecatedAssayAlias.status, 'invalid_arguments');
      assert.equal(deprecatedPlotlyAlias.status, 'invalid_arguments');
      assert.equal(executedCalls.length, validCallCount);
    });
    test('direct LLM tasks reach the Codex request surface outside the agent chat runtime', async () => {
      const { createDirectLlmRequest } = require(path.join(__dirname, 'src', 'main', 'lib', 'llm', 'direct-llm.js'));
      const calls = [];
      const requestDirectLlm = createDirectLlmRequest({
        cleanText: (value) => String(value || '').trim(),
        requestFileInput: async (input = {}) => {
          calls.push({ kind: 'file', input });
          return { ok: true, text: 'Paper summary.' };
        },
        requestText: async (input = {}) => {
          calls.push({ kind: 'text', input });
          return { ok: true, payload: { mapped: true }, text: '{"mapped":true}' };
        }
      });

      const summary = await requestDirectLlm({
        moduleId: 'papers',
        task: 'paper-summary',
        prompt: 'Summarize this paper.',
        pdfDataUrl: 'data:application/pdf;base64,QUJD',
        fileName: 'paper.pdf',
        llm: { model: 'gpt-5.4' }
      });

      assert.equal(summary.ok, true);
      assert.equal(summary.text, 'Paper summary.');
      assert.equal(calls[0].kind, 'file');
      assert.equal(calls[0].input.stage, 'direct_llm_papers_paper_summary');
      assert.equal(calls[0].input.userPrompt, 'Summarize this paper.');
      assert.equal(calls[0].input.fileDataUrl, 'data:application/pdf;base64,QUJD');
      assert.equal(calls[0].input.expectJson, false);

      // The table carries the flags the caller never sends.
      const mapped = await requestDirectLlm({
        moduleId: 'inventory',
        task: 'chemical-header-mapping',
        prompt: 'Map these headers.',
        llm: { model: 'gpt-5.4-mini', reasoningEffort: 'high' }
      });

      assert.equal(mapped.ok, true);
      assert.deepEqual(mapped.payload, { mapped: true });
      assert.equal(calls[1].kind, 'text');
      assert.equal(calls[1].input.expectJson, true);
      assert.equal(calls[1].input.reasoningEffort, 'high');

      const naming = await requestDirectLlm({
        moduleId: 'notebook', task: 'page-name', prompt: 'Name it.', llm: {}
      });
      assert.equal(naming.ok, true);
      assert.equal(calls[2].input.expectJson, false);

      const purchase = await requestDirectLlm({
        moduleId: 'selection-insights', task: 'where-to-buy', prompt: 'Where?', llm: {}
      });
      assert.equal(purchase.ok, true);
      assert.equal(calls[3].input.enableWebSearch, true);
      assert.equal(calls[3].input.expectJson, true);

      const missing = await requestDirectLlm({
        moduleId: 'papers', task: 'not-a-real-task', prompt: 'Nope', llm: {}
      });
      assert.equal(missing.ok, false);
      assert.match(missing.error, /not registered/);
      assert.equal(calls.length, 4);
    });
    test('Codex structured requests forward their declared output schema', async () => {
      const { createCodexLlmRequests } = require(agentPath('shared', 'codex-llm.js'));
      const calls = [];
      const schema = {
        type: 'object',
        additionalProperties: false,
        required: ['conclusion', 'quotes'],
        properties: {
          conclusion: { type: 'string' },
          quotes: {
            type: 'array',
            items: { type: 'string' }
          }
        }
      };
      const codexLlm = createCodexLlmRequests({
        cleanText: (value) => String(value || '').trim(),
        requestCodexCliText: async (input = {}) => {
          calls.push(input);
          return '{"conclusion":"Recorded result.","quotes":["Recorded result."]}';
        },
        getWorkingDirectory: () => '/tmp/hikari'
      });

      const result = await codexLlm.requestText({
        userPrompt: 'Summarize the saved result.',
        expectJson: true,
        schema
      });

      assert.equal(result.ok, true);
      assert.deepEqual(calls[0].outputSchema, schema);
    });
    test('agent runtime registry registers and resolves named runtime factories', () => {
      const { createAgentRuntimeRegistry, resolveAgentRuntimeFactory } = require(agentPath('shared', 'agent-runtime-registry.js'));
      const registry = createAgentRuntimeRegistry();
      const sentinel = () => ({ ok: true });

      assert.equal(registry.registerRuntimeFactory('Notebook-Generation', sentinel), true);
      assert.equal(registry.hasRuntimeFactory('notebook-generation'), true);
      assert.equal(registry.getRuntimeFactory('notebook-generation'), sentinel);
      assert.equal(resolveAgentRuntimeFactory({ runtimeRegistry: registry }, 'NOTEBOOK-GENERATION'), sentinel);
      assert.equal(registry.unregisterRuntimeFactory('notebook-generation'), true);
      assert.equal(registry.hasRuntimeFactory('notebook-generation'), false);
    });
    test('notebook lookup runtime executes independently from inventory lookup', async () => {
      const { createAgentNotebookLookupRuntime } = require(agentPath('mcp-contract', 'services', 'notebook', 'lookup.js'));
      const notebookRuntime = createAgentNotebookLookupRuntime();
      const notebookSearch = await notebookRuntime.searchNotebookEntries({
        query: 'Protein Purification',
        snapshot: {
          notebookEntries: [
            {
              id: 'note-1',
              protocolName: 'Protein Purification',
              projectName: 'Atlas',
              result: 'Yield improved.'
            }
          ]
        }
      });

      assert.equal(notebookSearch.source, 'fallback_json');
      assert.equal(notebookSearch.items[0]?.record_type, 'notebook');
    });
};
