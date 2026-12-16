// Run from the repository root with Electron after npm run build:ui.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function checkFinder() {
  const { bindPaperFinder } = await import('./src/renderer/modules/papers/paper-finder.js');
  const q = (s) => document.querySelector(s),
    dlg = q('#papers-find'),
    trigger = q('#papers-find-trigger');
  let events = [],
    finish;
  const started = Promise.withResolvers();
  let pending;
  const { initAgentChat } = await import('./src/renderer/modules/agent-chat/index.js');
  const { createScopedAgentChatState } = await import('./src/renderer/modules/agent-chat/scoped-state.js');
  const state = { papers: [{ id: 'one', title: 'RNA folding' }], settings: {}, projects: [] };
  window.hikariApi = {
    agentChat: ({ message }) => {
      events.push([q('[data-local]').innerText, message.includes('Then always')]);
      started.resolve();
      return new Promise((resolve) => (finish = resolve));
    },
  };
  const rail = initAgentChat({
    state: createScopedAgentChatState(state, { getScopeContext: () => ({ scopeType: 'paper' }) }),
    idPrefix: 'agent-rail',
    loadPersistentSessions: false,
    createId: () => crypto.randomUUID(),
    persist: () => {},
    safeText: String,
  });
  rail.render();
  bindPaperFinder({
    document,
    state,
    searchWithAgent: (msg) => (pending = rail.submitExternalMessage(msg, { waitForCompletion: true })),
    openPaper: (id) => events.push(id),
    openPdfExternalWebsite: (url) => events.push(url),
  });
  trigger.click();
  const input = q('#papers-find textarea');
  events.push(document.activeElement === input);
  input.value = 'Find papers on RNA folding';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
  q('[data-close]').click();
  await started.promise;
  finish({
    ok: true,
    codex_agent: { status: 'completed', answer: [
      'Online results',
      '1. Lee et al. (2020), [RNA folding](https://doi.org/10.123/test), RNA — Summary.',
      'Also https://example.com/paper. <img src=x> [unsafe](javascript:alert(1))',
    ].join('\n\n') },
  });
  await pending;
  trigger.click();
  events.push([dlg.open, dlg.clientWidth === dlg.scrollWidth, q('[data-answer] img') === null]);
  const links = document.querySelectorAll('[data-answer] button');
  events.push(links.length, q('.papers-find-citation button').textContent, q('.papers-find-meta').textContent,
    q('[data-answer] a') === null);
  links.forEach(link => link.click());
  q('[data-local] button').click();
  events.push(!dlg.open);
  trigger.click();

  const composer = q('#agent-rail-message-input');
  composer.value = 'Unsent draft';
  q('#papers-find form').requestSubmit();
  events.push((await pending).reason, composer.value, q('[data-local]').innerText);
  return events;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'papers-finder-'));
app.setPath('userData', profile);
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({ show: false, width: 1200, height: 800 });
    const file = path.join(profile, 'finder.html');
    const base = pathToFileURL(process.cwd() + path.sep);
    const papers = fs
      .readFileSync('ui/html/views/papers-view.html', 'utf8')
      .replace('class="view"', 'class="view is-active"');
    const shell = fs.readFileSync('ui/html/shell/end.html', 'utf8').split('<script')[0];
    fs.writeFileSync(
      file,
      `<!doctype html><base href="${base}"><link rel="stylesheet" href="styles.css"><body>${papers}${shell}`,
    );
    await win.loadFile(file);
    const timeout = setTimeout(() => {
      console.error('Finder timed out');
      app.exit(1);
    }, 10000);
    const events = await win.webContents.executeJavaScript(`(${checkFinder})()`);
    clearTimeout(timeout);
    assert.deepEqual(events, [
      true,
      ['RNA folding', true],
      [true, true, true],
      2, 'RNA folding', 'Lee et al. (2020)  ·  RNA', true,
      'https://doi.org/10.123/test',
      'https://example.com/paper',
      'one',
      true,
      'composer_not_empty',
      'Unsent draft',
      'RNA folding',
    ]);
    console.log(
      'Papers finder passed: focus, local-first order, reopen, safe links, local navigation and draft protection.',
    );
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
