'use strict';

const { asArray, ensureObject } = require('../normalize.js');

// Direct LLM calls are the one-shot requests Hikari makes outside agent chat:
// paper summaries, protocol polish, notebook naming, selection insights,
// inventory header mapping. Each names a module and a task, and this table is
// the whole registry -- it carries the per-task flags the caller does not pass.
const DIRECT_LLM_TASKS = Object.freeze({
  'papers/paper-summary': { requestKind: 'file' },
  'papers/paper-structured-extraction': { requestKind: 'file' },
  'papers/paper-methods-extraction': { requestKind: 'file' },
  'papers/paper-reagents-extraction': { requestKind: 'file' },
  'protocol/protocol-polish': { expectJson: true },
  'notebook/page-name': {},
  'notebook/note-clarify': {},
  'notebook/result-memory-conclusion': { expectJson: true },
  'selection-insights/what-is-it': {},
  'selection-insights/where-to-buy': { expectJson: true, enableWebSearch: true },
  'inventory/chemical-header-mapping': { expectJson: true },
  'shared/freeform-text': {}
});

function defaultCleanText(value) {
  return String(value || '');
}

function createDirectLlmRequest(deps = {}) {
  const cleanText = typeof deps.cleanText === 'function' ? deps.cleanText : defaultCleanText;
  const requestText = typeof deps.requestText === 'function' ? deps.requestText : null;
  const requestFileInput = typeof deps.requestFileInput === 'function' ? deps.requestFileInput : null;

  async function requestDirectLlm(rawPayload = {}) {
    const source = ensureObject(rawPayload);
    const moduleId = cleanText(source.moduleId, 80).trim();
    const taskId = cleanText(source.task, 80).trim();
    const task = DIRECT_LLM_TASKS[`${moduleId}/${taskId}`];
    if (!task) {
      return { ok: false, error: `Direct LLM task "${moduleId}/${taskId}" is not registered.` };
    }

    const prompt = cleanText(source.prompt, 48000);
    if (!prompt.trim()) {
      return { ok: false, error: 'Direct LLM prompt is required.' };
    }

    const llm = ensureObject(source.llm);
    const fileDataUrl = cleanText(source.fileDataUrl || source.pdfDataUrl, 400000);
    const sendFile = task.requestKind === 'file' || Boolean(fileDataUrl);
    const request = sendFile ? requestFileInput : requestText;
    if (!request) {
      return { ok: false, error: `Direct LLM ${sendFile ? 'file' : 'text'} requests are not configured.` };
    }

    const result = await request({
      model: cleanText(llm.model, 120),
      reasoningEffort: cleanText(llm.reasoningEffort, 40).toLowerCase(),
      stage: cleanText(source.stage, 120) || `direct_llm_${moduleId}_${taskId}`.replace(/-/g, '_'),
      systemPrompt: cleanText(source.systemPrompt, 12000),
      userPrompt: prompt,
      attachments: asArray(source.attachments)
        .map((attachment) => {
          const entry = ensureObject(attachment);
          return {
            kind: cleanText(entry.kind, 40),
            name: cleanText(entry.name, 240) || 'attachment',
            dataUrl: cleanText(entry.dataUrl, 400000)
          };
        })
        .filter((attachment) => attachment.dataUrl),
      fileName: cleanText(source.fileName, 240),
      fileDataUrl,
      expectJson: source.expectJson === true || task.expectJson === true,
      enableWebSearch: task.enableWebSearch === true,
      ...(source.schema && typeof source.schema === 'object' ? { schema: source.schema } : {}),
      ...(source.traceContext && typeof source.traceContext === 'object' ? { traceContext: source.traceContext } : {})
    });

    if (!result || result.ok === false) {
      return { ok: false, error: cleanText(result?.error, 1200) || 'Direct LLM request failed.' };
    }
    return {
      ok: true,
      text: cleanText(result.text, 120000),
      payload: result.payload && typeof result.payload === 'object' ? result.payload : null
    };
  }

  return requestDirectLlm;
}

module.exports = {
  DIRECT_LLM_TASKS,
  createDirectLlmRequest
};
