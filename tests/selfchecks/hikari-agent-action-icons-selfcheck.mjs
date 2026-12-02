import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');

const sourceMarkup = [
  read('ui/html/views/agent-view.html'),
  read('ui/html/shell/end.html'),
  read('ui/html/views/home-view.html'),
  read('ui/html/views/protocol-management-view.html'),
  read('ui/html/views/biology-notebook-view.html')
].join('\n');
const hasMark = (id) => new RegExp(`<button[^>]*id="${id}"[^>]*class="[^"]*hikari-agent-action`).test(sourceMarkup);

// Buttons that start a model call carry the Hikari mark (which the agent gate also hides offline)...
for (const id of [
  'dashboard-quick-log-agent-btn',
  'protocol-generate-btn',
  'protocol-polish-btn',
  'protocol-generate-send-btn',
  'clarify-save-biology-notebook-btn'
]) {
  assert.equal(hasMark(id), true, `${id} should display the Hikari model-action mark`);
}

// ...and local-only or review/apply actions must not imply that clicking them starts one.
for (const id of [
  'dashboard-quick-log-save-btn',
  'agent-send-btn',
  'agent-rail-send-btn',
  'protocol-generate-apply-btn',
  'protocol-polish-apply-btn'
]) {
  assert.equal(hasMark(id), false, `${id} should not display the model-action mark`);
}

console.log('Hikari agent action icon self-check passed.');
