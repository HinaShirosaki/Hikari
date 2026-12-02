'use strict';

const { createAppServices } = require('../../src/main/agent/mcp-contract/app-services/index.js');
const { createLabAppServices } = require('../../src/main/agent/mcp-contract/app-services/lab.js');
const { createResearchAppServices } = require('../../src/main/agent/mcp-contract/app-services/research.js');
const { createSystemAppServices } = require('../../src/main/agent/mcp-contract/app-services/system.js');
const { defaultCleanText } = require('../../src/main/agent/mcp-contract/app-services/shared.js');

function registerAppServiceFixtures(deps = {}) {
  const services = createAppServices(deps);
  for (const [name, handler] of Object.entries(services)) {
    deps.genericAgentToolRuntime.registerToolExecutor(name, handler);
  }
  return Object.keys(services);
}

function registerServiceGroup(factory, runtime, deps) {
  const services = factory({ cleanText: defaultCleanText, ...deps });
  for (const [name, handler] of Object.entries(services)) runtime.registerToolExecutor(name, handler);
}

module.exports = {
  registerAppServiceFixtures,
  registerLabServiceFixtures: (runtime, deps) => registerServiceGroup(createLabAppServices, runtime, deps),
  registerResearchServiceFixtures: (runtime, deps) => registerServiceGroup(createResearchAppServices, runtime, deps),
  registerSystemServiceFixtures: (runtime, deps) => registerServiceGroup(createSystemAppServices, runtime, deps)
};
