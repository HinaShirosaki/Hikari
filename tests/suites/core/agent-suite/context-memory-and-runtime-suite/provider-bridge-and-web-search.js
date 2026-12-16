module.exports = function registerAgentContextMemoryAndRuntimeSuiteProviderBridgeAndWebSearch(context = {}) {
  const scope = context.scope || {};
  const __dirname = context.__dirname || process.cwd();
  const { assert, path, test } = scope;
    const codexLlmPath = () => path.join(__dirname, 'src', 'main', 'agent', 'shared', 'codex-llm.js');
    const runtimeHelpersPath = () => path.join(__dirname, 'src', 'main', 'lib', 'llm', 'runtime-helpers.js');

    test('codex file requests stage the document and ask for JSON only', async () => {
      const { createCodexLlmRequests } = require(codexLlmPath());
      const calls = [];
      const codexLlm = createCodexLlmRequests({
        requestCodexCliText: async (input = {}) => {
          calls.push(input);
          return '{"selected":true}';
        }
      });

      const result = await codexLlm.requestFileInput({
        model: 'gpt-5.4-mini',
        stage: 'paper_context_selection',
        systemPrompt: 'Return valid JSON only.',
        userPrompt: 'Pick the best excerpt.',
        pdfDataUrl: 'data:application/pdf;base64,QUJD',
        fileName: 'paper.pdf',
        expectJson: true
      });

      assert.equal(result.ok, true);
      assert.equal(result.payload.selected, true);
      assert.equal(calls.length, 1);
      assert.equal(Object.prototype.hasOwnProperty.call(calls[0], 'endpoint'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(calls[0], 'apiKey'), false);
      assert.equal(calls[0].fileName, 'paper.pdf');
      assert.equal(calls[0].pdfDataUrl, 'data:application/pdf;base64,QUJD');
      assert.match(calls[0].prompt, /Return valid JSON only\./);
      assert.match(calls[0].prompt, /Pick the best excerpt\./);
    });
    test('a codex request without its promised attachment is refused before the CLI runs', async () => {
      const { createCodexLlmRequests } = require(codexLlmPath());
      const calls = [];
      const codexLlm = createCodexLlmRequests({
        requestCodexCliText: async () => {
          calls.push('called');
          return '{}';
        }
      });

      const missingFile = await codexLlm.requestFileInput({ stage: 'paper_context_selection', userPrompt: 'Pick one.' });
      const missingImage = await codexLlm.requestImageInput({ stage: 'gel_read', userPrompt: 'Read the lanes.' });

      assert.equal(missingFile.ok, false);
      assert.match(missingFile.error, /file input is required/);
      assert.equal(missingImage.ok, false);
      assert.match(missingImage.error, /image input is required/);
      assert.equal(calls.length, 0);
    });
    test('codex web search turns on web access and normalizes the results', async () => {
      const { createCodexLlmRequests } = require(codexLlmPath());
      const calls = [];
      const codexLlm = createCodexLlmRequests({
        requestCodexCliText: async (input = {}) => {
          calls.push(input);
          return JSON.stringify({
            results: [
              {
                title: 'Vendor Product',
                url: 'https://vendor.test/products/item-1',
                summary: 'Direct product detail page.',
                source_domain: 'vendor.test'
              }
            ],
            reasoning: 'Internet search succeeded.'
          });
        }
      });

      const result = await codexLlm.requestWebSearch({
        model: 'gpt-5.4-mini',
        query: 'SS320 competent cells',
        maxResults: 2
      });

      assert.equal(result.ok, true);
      assert.equal(result.results.length, 1);
      assert.equal(Object.prototype.hasOwnProperty.call(calls[0], 'endpoint'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(calls[0], 'apiKey'), false);
      assert.equal(calls[0].enableWebSearch, true);
      assert.match(calls[0].prompt, /Search query:/);
    });
    test('runtime helpers send structured JSON requests to the Codex transport', async () => {
      const { createCodexLlmRequests } = require(codexLlmPath());
      const { createAgentLlmRuntimeHelpers } = require(runtimeHelpersPath());

      const calls = [];
      const helpers = createAgentLlmRuntimeHelpers(createCodexLlmRequests({
        requestCodexCliText: async (input = {}) => {
          calls.push(input);
          return '{"primary_intent":"general_science_question","needs_clarification":false,"clarifying_question":"","clarification_options":[],"entities":{"projects":[],"samples":[],"proteins":[],"genes":[],"reagents":[],"vendors":[],"inventory_queries":[],"record_queries":[],"assays":[],"gels":[],"papers":[],"protocols":[],"notebooks":[],"purchase_requirements":[]},"reasoning_summary":"Parsed intent.","confidence":"high","reasoning_effort":1}';
        }
      }));

      const result = await helpers.requestStructuredJsonPayload({
        model: 'gpt-5.4-mini',
        stage: 'structured_payload',
        systemPrompt: 'Return valid JSON only.',
        userPrompt: 'User asks a science question.',
        enableWebSearch: true,
        schema: {
          type: 'object',
          additionalProperties: true
        },
        defaultError: 'Structured payload provider is not configured.'
      });

      assert.equal(result.ok, true);
      assert.equal(calls.length, 1);
      assert.equal(Object.prototype.hasOwnProperty.call(calls[0], 'endpoint'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(calls[0], 'apiKey'), false);
      assert.equal(calls[0].model, 'gpt-5.4-mini');
      assert.equal(calls[0].enableWebSearch, true);
      assert.match(calls[0].prompt, /Return valid JSON only\./);
      assert.match(calls[0].prompt, /User asks a science question\./);
    });
    test('runtime helpers built without a transport answer with an error instead of throwing', async () => {
      const { createAgentLlmRuntimeHelpers } = require(runtimeHelpersPath());
      const helpers = createAgentLlmRuntimeHelpers({});

      const structured = await helpers.requestStructuredJsonPayload({
        stage: 'protocol_generation',
        userPrompt: 'Generate a protocol.',
        defaultError: 'Structured payload provider is not configured.'
      });
      const search = await helpers.requestWebSearch({ query: 'anything' });

      assert.equal(structured.ok, false);
      assert.equal(structured.error, 'Structured payload provider is not configured.');
      assert.equal(search.ok, false);
      assert.equal(search.error, 'Web search is not configured.');
    });
    test('web search runtime returns provider-backed results for literature search', async () => {
      const { createWebSearchRuntime } = require(path.join(__dirname, 'src', 'main', 'papers', 'search', 'web-search.js'));

      const calls = [];
      const runtime = createWebSearchRuntime({
        requestWebSearch: async (input = {}) => {
          calls.push(input);
          return {
            ok: true,
            results: [
              {
                title: 'Web result',
                url: 'https://example.org/web-result',
                summary: 'External source.',
                source_domain: 'example.org'
              }
            ],
            reasoning: 'Provider-backed search.'
          };
        }
      });

      const result = await runtime.searchWebResults({
        query: 'recent protein folding benchmark',
        limit: 4
      });

      assert.equal(result.results.length, 1);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].query, 'recent protein folding benchmark');
      assert.equal(calls[0].maxResults, 4);
    });

};
