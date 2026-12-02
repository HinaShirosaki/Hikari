module.exports = function registerAgentContractsA(context = {}) {
  const { assert, fs, path, test } = context.scope;
  const root = context.__dirname || process.cwd();
  const { loadDirectMcpTools } = require(path.join(root, 'src/main/agent/mcp-contract/direct-tools/index.js'));
  const { validateMcpToolArguments } = require(path.join(root, 'src/main/agent/mcp-contract/validation.js'));
  test('MCP definitions are the sole tool catalog and the old tools folder is absent', () => {
    const tools = loadDirectMcpTools().map(tool => tool.definition);
    assert.equal(fs.existsSync(path.join(root, 'src/main/agent/tools')), false);
    assert.equal(new Set(tools.map(tool => tool.name)).size, tools.length);
    assert.ok(tools.every(tool => tool.description && tool.inputSchema.type === 'object'));
    assert.ok(tools.some(tool => tool.name === 'sample_lookup'));
    assert.ok(tools.some(tool => tool.name === 'notebook_draft'));
  });
  test('MCP argument validation uses each public definition directly', () => {
    const tool = loadDirectMcpTools().find(tool => tool.definition.name === 'container').definition;
    assert.equal(validateMcpToolArguments(tool, { action: 'create', value: 'exact sequence' }).ok, true);
    assert.equal(validateMcpToolArguments(tool, { action: 'create', value: ['unsupported'] }).ok, false);
  });
};
