'use strict';

const { PLUGIN_PERMISSIONS } = require('../inspect-plugin-folder.js');

function getPluginAuthoringGuide() {
  return {
    ok: true,
    status: 'guide',
    permissions: PLUGIN_PERMISSIONS,
    instructions: [
      'Build a complete local HTML/CSS/JavaScript plugin for the requested task. Use a workspace by default; set manifest.tool=true for a small calculator or bench utility in Tools.',
      'Choose a new kebab-case id that starts with "generated-" (e.g. generated-serial-dilution), a clear name and version 1.0.0. Supply files relative to the plugin folder, including index.html. No absolute paths, parent segments, symlinks, dependencies to install or build commands. Text files only, at most 40 files and 2 MiB total.',
      'Hikari saves the plugin in <user-selected root>/Generated Plugin/<plugin-id>/. The selected root comes from Settings → Storage & data; a root must be selected before creation. The result returns the exact source_path. An existing plugin folder is never overwritten.',
      'plugin.json and the canonical hikari.js client are supplied by Hikari. Load <script src="./hikari.js"></script> before your own classic scripts, or use ES modules. Call window.HikariPlugin.hikari.call(verb, params); subscribe with .on(event, listener). Both return results through the sandbox host bridge.',
      'Implement the actual requested calculation/interaction, with labelled inputs, explicit units, validation and useful error states. Keep user text out of innerHTML. Use system fonts, compact accessible desktop controls and responsive sizing.',
      'Plugins have no Node, Electron, shell or direct local-file APIs. Browser storage is reset when Hikari restarts. Use the host storage permission/API for durable plugin data. Do not copy Hikari records into plugin storage without a reason.',
      'Request only the permissions the feature needs. Plugins requesting host access are installed switched off; tell the user to review host access in Settings → Plugins, switch on, then Reload App. Plugins without host permissions are enabled and need only Reload App. Never reload the app yourself.',
      'Host API results are committed only when the promise resolves. Catch and display failures, retain user inputs and prevent duplicate submissions. Do not invent host verbs. The examples below cover common APIs; use a self-contained local implementation for other functionality.',
      'Creation validates folder/manifest compatibility, not the correctness of generated code. Do not claim the plugin has been functionally tested unless you actually exercised it. Existing IDs are rejected; creating a plugin does not update another plugin.'
    ],
    host_api: {
      'app.info': { permission: null, call: "await hikari.call('app.info')", returns: 'Plugin identity and current app context.' },
      'storage.get': { permission: 'storage', call: "const { value, limit } = await hikari.call('storage.get')", returns: '{value,limit}; value is the saved plugin-owned JSON, or null.' },
      'storage.set': { permission: 'storage', call: "await hikari.call('storage.set', { value: { lastInput: 5 } })", returns: 'Saves a JSON value owned by this plugin.' },
      'projects.list': { permission: 'projects:read', call: "await hikari.call('projects.list')", returns: 'Array of {id,name}.' },
      'protocols.list': { permission: 'protocols:read', call: "await hikari.call('protocols.list')", returns: 'Array of protocol summaries with id, name, purpose.' },
      'protocols.get': { permission: 'protocols:read', call: "await hikari.call('protocols.get', { id })", returns: 'Protocol materials and steps.' },
      'samples.list': { permission: 'samples:read', call: "await hikari.call('samples.list')", returns: 'Array of {id,name,type}.' },
      'chemicals.list': { permission: 'chemicals:read', call: "await hikari.call('chemicals.list')", returns: 'Array of {name,mw,pKa,form,category,source}; inventory merged with reference chemicals.' },
      'notebook.list': { permission: 'notebook:read', call: "await hikari.call('notebook.list')", returns: 'Array of {id,experimentName,protocolId,projectId,savedAt}.' },
      'notebook.get': { permission: 'notebook:read', call: "await hikari.call('notebook.get', { id })", returns: 'Entry with resultText, resultTables and experimentName.' },
      'notebook.appendResult': { permission: 'notebook:write', call: "await hikari.call('notebook.appendResult', { entryId, text: 'Result notes' })", returns: 'Appends to an existing user-created notebook page; cannot create a page.' }
    },
    example: {
      manifest: { id: 'generated-custom-calculator', name: 'Custom Calculator', version: '1.0.0', permissions: [], tool: true },
      files: [
        { path: 'index.html', content: '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Custom Calculator</title><main><h1>Custom Calculator</h1><label>Value <input id="value" type="number" value="2"></label><button id="calculate" type="button">Square</button><output id="result" aria-live="polite"></output></main><script src="./hikari.js"></script><script src="./main.js"></script></html>' },
        { path: 'main.js', content: "document.getElementById('calculate').addEventListener('click', () => { const input = document.getElementById('value'); const value = Number(input.value); document.getElementById('result').textContent = input.value.trim() && Number.isFinite(value) ? String(value * value) : 'Enter a finite number.'; });" }
      ]
    }
  };
}

module.exports = { getPluginAuthoringGuide };
