module.exports = function registerAgentRetrievalAndToolCallSuiteToolCallDispatch(context = {}) {
  const { assert, test, path } = context.scope;
  const root = context.__dirname || process.cwd();
  const { validateMcpToolArguments } = require(path.join(root, 'src/main/agent/mcp-contract/validation.js'));
  const { createAppServiceRuntime } = require(path.join(root, 'src/main/agent/mcp-contract/app-services/index.js'));
  const { getDirectMcpToolDefinitions, createDirectMcpToolRouter } = require(path.join(root, 'src/main/agent/mcp-contract/direct-tools/index.js'));
  const definitions = Object.fromEntries(getDirectMcpToolDefinitions().map(tool => [tool.name, tool]));
  test('MCP schemas validate arguments without a separate tool catalog', () => {
    const valid = validateMcpToolArguments(definitions.assay_table, { action: 'read', table_id: '1', offset: 5 });
    assert.equal(valid.ok, true);
    assert.equal(valid.arguments.offset, 5);
    const invalid = validateMcpToolArguments(definitions.assay_table, { action: 'read', table_id: '1', offset: 'five' });
    assert.equal(invalid.ok, false);
    assert.match(invalid.error, /must be of type integer/);
    const wrapped = validateMcpToolArguments(definitions.assay_table, { input_json: JSON.stringify({ action: 'list' }) });
    assert.deepEqual(wrapped.arguments, { action: 'list' });
  });
  test('Codex-native capabilities cannot enter MCP or its app backends', async () => {
    const runtime = createAppServiceRuntime();
    const router = createDirectMcpToolRouter({ runTool() { throw new Error('Unexpected backend call'); } });
    for (const name of ['command-line', 'python-sandbox', 'web-search', 'sub-agent']) {
      assert.equal((await runtime.execute(name)).ok, false);
      assert.equal((await router.callTool(name.replaceAll('-', '_'))).status, 'unknown_tool');
    }
    assert.equal((await runtime.execute('notebook-generation')).ok, false);
    assert.equal((await runtime.execute('paper-search')).ok, false);
  });
  test('app backends preserve context, report failures, and propagate cancellation', async () => {
    let fail = false;
    let abort = false;
    const runtime = createAppServiceRuntime({ inventoryLookupRuntime: {
      async executeInventoryLookup(input) {
        assert.equal(input.snapshot.projects[0].name, 'Atlas');
        if (abort) throw Object.assign(new Error('Agent request stopped.'), { name: 'AbortError' });
        if (fail) throw new Error('lookup exploded');
        return { items: [{ id: 'stock-1', name: input.message }] };
      }
    } });
    const ctx = { snapshot: { projects: [{ name: 'Atlas' }] } };
    const result = await runtime.execute('inventory-lookup', { query: 'PEI' }, ctx);
    assert.equal(result.ok, true);
    assert.equal(result.items[0].name, 'PEI');
    fail = true;
    assert.equal((await runtime.execute('inventory-lookup', { query: 'PEI' }, ctx)).error, 'lookup exploded');
    abort = true;
    await assert.rejects(runtime.execute('inventory-lookup', { query: 'PEI' }, ctx), /Agent request stopped/);
  });
  test('notebook placeholder lookup calls a real app backend', async () => {
    const { createPlaceholderToolContext } = require(path.join(root, 'src/main/agent/mcp-contract/services/notebook/generation/tool-context.js'));
    const runtime = createAppServiceRuntime({ inventoryLookupRuntime: {
      async executeInventoryLookup(input) {
        assert.deepEqual(input.kinds, []);
        return { items: [{ kind: 'chemical', id: 'c1', name: input.message }] };
      }
    } });
    const { maybeLookupProtocolPlaceholderToolContext } = createPlaceholderToolContext({
      asArray: (v) => (Array.isArray(v) ? v : []),
      cleanText: (v) => String(v ?? '').trim(),
      uniqueStrings: (v) => [...new Set(v.filter(Boolean))],
      recordAgentLlmTrace: async () => {},
      recordLifecycleEvent: () => {},
      runTool: (name, args, snapshot) => runtime.execute(name, args, { snapshot })
    });
    const lookup = await maybeLookupProtocolPlaceholderToolContext({ snapshot: {}, parserPayload: {}, unresolvedPlaceholders: [], message: 'imidazole' });
    assert.deepEqual(lookup.items.map((item) => item.name), ['imidazole']);
  });
};
