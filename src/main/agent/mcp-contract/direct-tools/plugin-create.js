'use strict';

const { createDirectAppTool } = require('./generic-app-tool.js');
const { buildWriteToolAnnotations } = require('./shared.js');

const PLUGIN_CREATE_MCP_TOOL = Object.freeze({
  name: 'plugin_create',
  description: 'Create an installable Hikari plugin implementing the functionality the user requests. First call action:"guide" for the folder contract, bundled client and host API examples. Then author complete working HTML/CSS/JavaScript and call action:"create" with a unique request_id, manifest and UTF-8 files including index.html. Hikari saves it in <user-selected root>/Generated Plugin/<plugin-id>/; a root must be selected in Settings → Storage & data. Hikari supplies plugin.json and hikari.js; do not include them in files. This creates new local workspace or Tools plugins only; it never overwrites installed plugins or edits app source. Host permissions start disabled for user review in Settings → Plugins. A successful installation requires Reload App before opening; never reload automatically during a chat. Report source creation, installation and testing accurately; manifest validation is not functional testing.',
  annotations: buildWriteToolAnnotations('Create a plugin'),
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['action'],
    properties: {
      action: { type: 'string', enum: ['guide', 'create'] },
      request_id: { type: 'string', minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$', description: 'Unique creation ID. Retry identical arguments with the same ID after an uncertain acknowledgement.' },
      manifest: {
        type: 'object', additionalProperties: false, required: ['id', 'name', 'version'],
        properties: {
          id: { type: 'string', minLength: 1, maxLength: 80, pattern: '^generated-[a-z0-9]+(?:-[a-z0-9]+)*$' },
          name: { type: 'string', minLength: 1, maxLength: 120 },
          version: { type: 'string', pattern: '^\\d+\\.\\d+\\.\\d+$' },
          description: { type: 'string', maxLength: 400 },
          permissions: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 40 } },
          tool: { type: 'boolean', description: 'true for a small utility in Tools; false for a workspace.' },
          icon: { type: 'string', maxLength: 200, description: 'Optional relative SVG file included in files.' },
          settings: { type: 'array', maxItems: 24, items: { type: 'object' } }
        }
      },
      files: {
        type: 'array', minItems: 1, maxItems: 40,
        items: { type: 'object', additionalProperties: false, required: ['path', 'content'], properties: {
          path: { type: 'string', minLength: 1, maxLength: 200 },
          content: { type: 'string', maxLength: 2097152 }
        } }
      }
    }
  }
});

const tool = createDirectAppTool('plugin-create', PLUGIN_CREATE_MCP_TOOL);
module.exports = { PLUGIN_CREATE_MCP_TOOL, callPluginCreate: tool.handler };
