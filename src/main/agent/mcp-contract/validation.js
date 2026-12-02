'use strict';

const { cloneJson, ensureObject } = require('../../lib/normalize.js');
const { normalizeToolInvocationArgs } = require('./arguments.js');
const { validateValueAgainstSchema } = require('./schema-validation.js');

function validateMcpToolArguments(definition, input = {}) {
  const args = ensureObject(normalizeToolInvocationArgs(input));
  const schema = definition.inputSchema;
  const validation = validateValueAgainstSchema(args, schema, schema, `${definition.name}.arguments`);
  return validation.ok ? { ok: true, arguments: cloneJson(args, {}) } : validation;
}

module.exports = { validateMcpToolArguments };
