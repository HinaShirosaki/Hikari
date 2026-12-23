module.exports = function registerStorageAndImportContractsStartupHydrationAndRefresh(context = {}) {
  const scope = context.scope || {};
  const __dirname = context.__dirname || process.cwd();

  const { assert, fs, path, loadEsmStyleModule, test, shared } = scope;
    test('storage root import shows its alerts as error notices', async () => {
      const reported = [];
      const windowStub = {
        hikariApi: { reportError: (event) => reported.push(event) },
        setTimeout: () => 0,
        clearTimeout: () => {}
      };
      const documentStub = {
        createElement: () => ({ setAttribute: () => {}, style: {}, hidden: true }),
        querySelector: () => null,
        body: { appendChild: () => {} }
      };
      const { createStorageImportController } = loadEsmStyleModule(
        path.join(__dirname, 'src', 'renderer', 'app', 'storage-import.js'),
        { window: windowStub, document: documentStub }
      );
      const alert = 'The chemical inventory file could not be read, so it was moved aside.';
      const second = 'Could not load Project/A/Notebook/B/page.md: bad YAML. The file was left unchanged.';
      const controller = createStorageImportController({
        state: structuredClone(shared.defaultState),
        persist: () => {},
        persistState: () => {},
        normalizeStateStoragePaths: () => {},
        windowObject: {
          hikariApi: {
            ensureStorageDirectory: async (storagePath) => ({ ok: true, path: storagePath }),
            importStorageRoot: async () => ({ ok: true, statePatch: {}, alerts: [alert, second] })
          }
        }
      });
      const result = await controller.runStorageRootImport('/root', {});
      assert.equal(result.ok, true);
      // One notice: a second notice would replace the first on screen.
      assert.deepEqual(JSON.parse(JSON.stringify(reported)), [{ source: 'renderer:notice', message: `${alert}\n\n${second}` }]);
    });
    test('changing the storage root clears cached module data only once the new root has been read', async () => {
      const { createStorageImportController } = loadEsmStyleModule(
        path.join(__dirname, 'src', 'renderer', 'app', 'storage-import.js'),
        { window: {} }
      );
      const state = structuredClone(shared.defaultState);
      state.projects = [{ id: 'old-project', name: 'Old Project' }];
      state.protocols = [{ id: 'old-protocol', name: 'Old Protocol' }];
      state.notebookEntries = [{ id: 'old-note', title: 'Old Note' }];
      state.papers = [{ id: 'old-paper', title: 'Old Paper' }];
      state.assays = [{ id: 'old-assay', name: 'Old Assay' }];
      state.gelAnalyses = [{ id: 'old-gel', name: 'Old Gel' }];
      state.samples = [{ id: 'old-sample', name: 'Old Sample' }];
      state.inventory = { Freezer: [{ id: 'old-box', name: 'Old Box' }] };
      state.agentChat = { currentSessionId: 'old-chat', sessions: [{ id: 'old-chat' }], messages: [{ id: 'old-message' }] };
      state.settings.storagePath = '/old/root';
      state.settings.llm.apiKey = 'keep-this-key';
      state.settings.dashboard.quickLogDraft = 'old quick log';
      state.settings.dashboard.quickLogEntries = [{
        id: 'old-quick-log',
        text: 'Old root observation',
        createdAt: '2026-04-01T10:00:00.000Z',
        updatedAt: '2026-04-01T10:00:00.000Z'
      }];

      let ensuredPath = '';
      let stateAtImport = null;
      let persistedSnapshot = null;
      const controller = createStorageImportController({
        state,
        persist: () => {
          persistedSnapshot = structuredClone(state);
        },
        persistState: () => {},
        normalizeStateStoragePaths: () => {},
        windowObject: {
          hikariApi: {
            ensureStorageDirectory: async (storagePath) => {
              ensuredPath = storagePath;
              return { ok: true, path: storagePath };
            },
            importStorageRoot: async () => {
              stateAtImport = structuredClone(state);
              return {
                ok: true,
                statePatch: {
                  projects: [{ id: 'new-project', name: 'New Project' }],
                  protocols: [{ id: 'new-protocol', name: 'New Protocol' }],
                  settings: {
                    dashboard: {
                      quickLogDraft: 'new root draft',
                      quickLogEntries: [{
                        id: 'new-quick-log',
                        text: 'New root observation',
                        createdAt: '2026-04-02T10:00:00.000Z',
                        updatedAt: '2026-04-02T10:00:00.000Z'
                      }]
                    }
                  }
                },
                summary: { protocols: 1, quickLogEntries: 1 },
                warnings: []
              };
            }
          }
        }
      });

      const result = await controller.runStorageRootImport('/new/root', {
        persistMergedState: true,
        resetWorkspace: true
      });

      assert.equal(result.ok, true);
      assert.equal(result.refreshed, true);
      assert.equal(ensuredPath, '/new/root');
      // The old workspace stays whole while the new folder is read.
      assert.equal(stateAtImport.projects.some((project) => project.id === 'old-project'), true);
      assert.notEqual(stateAtImport.settings.storagePath, '/new/root');
      assert.equal(state.settings.storagePath, '/new/root');
      assert.equal(state.notebookEntries.length, 0);
      assert.equal(state.papers.length, 0);
      assert.equal(state.assays.length, 0);
      assert.equal(state.gelAnalyses.length, 0);
      assert.equal(state.samples.length, 0);
      assert.equal(state.agentChat.sessions.length, 0);
      assert.equal(state.projects.some((project) => project.id === 'old-project'), false);
      assert.equal(state.projects.some((project) => project.id === 'new-project'), true);
      assert.equal(state.protocols.some((protocol) => protocol.id === 'new-protocol'), true);
      assert.equal(state.settings.llm.apiKey, 'keep-this-key');
      assert.equal(state.settings.dashboard.quickLogDraft, 'new root draft');
      assert.equal(state.settings.dashboard.quickLogEntries[0].id, 'new-quick-log');
      assert.equal(state.settings.storageImport.summary.quickLogEntries, 1);
      assert.equal(persistedSnapshot.projects.some((project) => project.id === 'new-project'), true);
    });
    test('startup hydrates the local cache without writing sidecars before the workspace opens', async () => {
      const { createStorageImportController } = loadEsmStyleModule(
        path.join(__dirname, 'src', 'renderer', 'app', 'storage-import.js'),
        { window: {} }
      );
      const state = structuredClone(shared.defaultState);
      state.settings.storagePath = '/existing/root';
      let autoSavedPayload = null;
      let persistedState = null;
      const controller = createStorageImportController({
        state,
        persist: () => {},
        persistState: () => {
          persistedState = structuredClone(state);
        },
        normalizeStateStoragePaths: () => {},
        windowObject: {
          hikariApi: {
            ensureStorageDirectory: async (storagePath) => ({ ok: true, path: storagePath }),
            importStorageRoot: async () => ({
              ok: true,
              statePatch: {
                projects: [{ id: 'project-1', name: 'Atlas' }]
              },
              summary: { bundles: 1 },
              warnings: []
            }),
            autoSaveDataFile: async (data, filePath) => {
              autoSavedPayload = {
                data: structuredClone(data),
                filePath
              };
              return { ok: true, filePath: '', sidecarPaths: {} };
            }
          }
        }
      });

      const result = await controller.hydrateStateFromStorageRoot();
      assert.equal(result.ok, true);
      assert.equal(result.sidecarSync, null);
      assert.equal(autoSavedPayload, null);
      assert.equal(persistedState.projects.some((project) => project.name === 'Atlas'), true);

      const setup = await controller.runStorageRootImport('/existing/root', { syncSidecars: true });
      assert.equal(setup.sidecarSync.ok, true);
      assert.equal(autoSavedPayload.filePath, '');
      assert.equal(autoSavedPayload.data.settings.storagePath, '/existing/root');
      assert.equal(autoSavedPayload.data.projects.some((project) => project.name === 'Atlas'), true);
    });
    test('startup hydration recovers the workspace root when localStorage lost it', async () => {
      const { createStorageImportController } = loadEsmStyleModule(
        path.join(__dirname, 'src', 'renderer', 'app', 'storage-import.js'),
        { window: {} }
      );
      const state = structuredClone(shared.defaultState);
      state.settings.storagePath = '';
      let importedPath = '';
      const controller = createStorageImportController({
        state,
        persist: () => {},
        persistState: () => {},
        normalizeStateStoragePaths: () => {},
        windowObject: {
          hikariApi: {
            getLastStorageRoot: async () => ({ ok: true, storagePath: '/recovered/root' }),
            ensureStorageDirectory: async (storagePath) => ({ ok: true, path: storagePath }),
            importStorageRoot: async (storagePath) => {
              importedPath = storagePath;
              return {
                ok: true,
                statePatch: { gelAnalyses: [{ id: 'gel-1', name: 'Saved Gel' }] },
                summary: {},
                warnings: []
              };
            },
            autoSaveDataFile: async () => ({ ok: true, filePath: '', sidecarPaths: {} })
          }
        }
      });

      const result = await controller.hydrateStateFromStorageRoot();
      assert.equal(result.ok, true);
      assert.equal(importedPath, '/recovered/root');
      assert.equal(state.settings.storagePath, '/recovered/root');
      assert.equal(state.gelAnalyses.some((gel) => gel.id === 'gel-1'), true);
    });
    test('startup hydration stays a no-op when no workspace root can be recovered', async () => {
      const { createStorageImportController } = loadEsmStyleModule(
        path.join(__dirname, 'src', 'renderer', 'app', 'storage-import.js'),
        { window: {} }
      );
      const state = structuredClone(shared.defaultState);
      state.settings.storagePath = '';
      let imported = false;
      const controller = createStorageImportController({
        state,
        persist: () => {},
        persistState: () => {},
        normalizeStateStoragePaths: () => {},
        windowObject: {
          hikariApi: {
            getLastStorageRoot: async () => ({ ok: false, storagePath: '' }),
            importStorageRoot: async () => {
              imported = true;
              return { ok: true, statePatch: {} };
            }
          }
        }
      });

      assert.equal(await controller.hydrateStateFromStorageRoot(), undefined);
      assert.equal(imported, false);
      assert.equal(state.settings.storagePath, '');
    });
    test('each chat log records its request, result and error without the API key', async () => {
      // Drive the real chat handler and read back everything it writes.
      const os = require('node:os');
      const { AGENT } = require(path.join(__dirname, 'src', 'shared', 'ipc', 'channels.js'));
      const registrarDir = path.join(__dirname, 'src', 'main', 'ipc', 'register-agent-ipc');
      const { registerAgentChatHandler } = require(path.join(registrarDir, 'agent-chat-handler.js'));
      const { createAgentLifecycleService } = require(path.join(registrarDir, 'agent-lifecycle-service.js'));
      const { createAgentControllerUtils } = require(path.join(__dirname, 'src', 'main', 'agent', 'shared', 'agent-controller-utils.js'));
      const { createAgentChatLogRuntime } = require(path.join(__dirname, 'src', 'main', 'agent', 'context', 'agent-chat-log.js'));
      const observability = require(path.join(__dirname, 'src', 'main', 'agent', 'shared', 'agent-observability.js'));
      const cleanText = (value, max = 2000) => String(value || '').trim().slice(0, max);
      const apiKey = 'sk-live-must-not-be-logged';
      const storagePath = fs.mkdtempSync(path.join(os.tmpdir(), 'hikari-agent-log-'));
      const handlers = new Map();
      let failNext = false;
      let persistedText = '';
      try {
        registerAgentChatHandler({
          ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
          cleanText,
          controllerUtils: createAgentControllerUtils({ cleanText }),
          observability,
          agentChatLogRuntime: createAgentChatLogRuntime(),
          getAgentChatSessionStoragePath: () => storagePath,
          lifecycleService: createAgentLifecycleService({ cleanText }),
          runAgentController: async () => {
            if (failNext) {
              throw new Error('Model unavailable.');
            }
            return { ok: true, codex_agent: { answer: 'Done.', status: 'completed' } };
          }
        });
        const llm = { provider: 'codex', model: 'gpt-test', apiKey };
        await handlers.get(AGENT.CHAT)({}, { message: 'Summarize the run.', llm });
        failNext = true;
        await handlers.get(AGENT.CHAT)({}, { message: 'Summarize it again.', llm });
        const readAll = (dir) => fs.readdirSync(dir, { withFileTypes: true }).map((entry) => (
          entry.isDirectory() ? readAll(path.join(dir, entry.name)) : fs.readFileSync(path.join(dir, entry.name), 'utf8')
        )).join('\n');
        persistedText = readAll(storagePath);
      } finally {
        fs.rmSync(storagePath, { recursive: true, force: true });
      }

      assert.match(persistedText, /"apiKeyProvided":\s*true/);
      assert.match(persistedText, /agent-chat-result/);
      assert.match(persistedText, /agent-chat-error/);
      assert.equal(persistedText.includes(apiKey), false, 'saved chat sessions must not carry the key');
    });
    test('agent chat holds a request open until its reply is saved, and answers when the reply cannot be built', async () => {
      const { createAgentChatRequestHandler } = require(path.join(__dirname, 'src', 'main', 'agent', 'runtime', 'agent-chat-request.js'));
      const { createAgentLifecycleService } = require(path.join(__dirname, 'src', 'main', 'ipc', 'register-agent-ipc', 'agent-lifecycle-service.js'));
      const { createAgentControllerUtils } = require(path.join(__dirname, 'src', 'main', 'agent', 'shared', 'agent-controller-utils.js'));
      const observability = require(path.join(__dirname, 'src', 'main', 'agent', 'shared', 'agent-observability.js'));
      const cleanText = (value) => String(value || '').trim();
      const activeRequests = new Map();
      const openWhileSaving = [];
      let replyError = null;
      const handleAgentChat = createAgentChatRequestHandler({
        activeRequests,
        cleanText,
        controllerUtils: createAgentControllerUtils({ cleanText }),
        observability,
        agentChatLogRuntime: {
          ensureSession: async () => ({ session: { id: 'chat-1' } }),
          appendRows: async () => {
            await new Promise((resolve) => { setImmediate(resolve); });
            openWhileSaving.push(activeRequests.has('client-1'));
            return { session: { id: 'chat-1' } };
          },
          buildAssistantMessageFromResult: () => {
            if (replyError) throw replyError;
            return { id: 'assistant-1', text: 'Done.' };
          },
          buildAssistantMessageFromError: ({ errorMessage }) => ({ id: 'assistant-1', text: errorMessage })
        },
        getAgentChatSessionStoragePath: () => '/unused',
        lifecycleService: createAgentLifecycleService({ cleanText }),
        runAgentController: async () => ({ ok: true, codex_agent: { answer: 'Done.' } })
      });

      const saved = await handleAgentChat({}, { message: 'Go.', clientRequestId: 'client-1' });
      assert.equal(saved.ok, true);
      assert.deepEqual(openWhileSaving, [true, true], 'the user row, then the reply rows');
      assert.equal(activeRequests.size, 0);

      replyError = new Error('Unreadable reply.');
      const failed = await handleAgentChat({}, { message: 'Go.', clientRequestId: 'client-1' });
      assert.equal(failed.ok, false);
      assert.equal(failed.error, 'Unreadable reply.');
    });
};
