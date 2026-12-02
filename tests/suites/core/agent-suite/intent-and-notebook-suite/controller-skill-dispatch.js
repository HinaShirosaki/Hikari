module.exports = function registerAgentIntentAndNotebookSuiteControllerSkillDispatch(context = {}) {
  const scope = context.scope || {};
  const __dirname = context.__dirname || process.cwd();
  const { assert, path, test } = scope;
  test('skill commands reach Codex with their instructions instead of executing internal tools', async () => {
    const { createAgentControllerCore } = require(path.join(__dirname, 'src', 'main', 'ipc', 'register-agent-ipc', 'agent-controller-core.js'));
    let codexInput;
    const controller = createAgentControllerCore({
      deps: { LLM_PROVIDERS: { CODEX: 'codex' } },
      cleanText: (value) => String(value || '').trim(),
      controllerUtils: {
        resolveAgentLlmSource: () => ({ provider: 'codex' }),
        extractConversation: () => [],
        createAgentLlmTraceContext: () => ({})
      },
      observability: { recordLifecycleEvent() {} },
      agentToolRuntime: {
        normalizeAgentSnapshot: (snapshot) => snapshot,
        listSkills: () => [],
        parseSkillInvocation: () => ({
          type: 'skill_prompt',
          active_skill_names: ['command-line'],
          cleaned_message: 'pwd'
        }),
        buildSkillsPromptPayload(input) {
          assert.deepEqual(input.activeSkillNames, ['command-line']);
          return { active_skills_prompt: 'Inspect the current directory using Codex tools.' };
        },
        runAgentTool() { throw new Error('Skill commands must not bypass MCP.'); }
      },
      codexAgentRuntime: {
        async run(input) {
          codexInput = input;
          return { ok: true, codex_agent: { answer: 'Current directory inspected.' } };
        }
      },
      setCodexCliModel() {},
      setCodexCliReasoningEffort() {},
      lifecycleService: {
        normalizeJsonPayload: (payload) => payload,
        asArray: (value) => Array.isArray(value) ? value : []
      }
    });
    const result = await controller.runAgentControllerCore({
      message: '/skill command-line pwd',
      stateSnapshot: {},
      llm: { provider: 'codex' }
    });
    assert.equal(result.ok, true);
    assert.equal(codexInput.message, 'pwd');
    assert.match(codexInput.skillPromptPayload.active_skills_prompt, /using Codex tools/);
  });
};
