'use strict';

const { asArray: defaultAsArray } = require('../../lib/normalize.js');
const { extractSourceDomain, safeHttpUrl } = require('../../lib/web-text.js');

// Every LLM call Hikari makes goes to the signed-in Codex CLI. This is the one
// place that turns an agent request into a `codex exec` prompt, traces it, and
// reads the answer back. Text, file and image requests differ only in which
// attachment the caller supplies -- requestCodexCliText stages them all -- so
// they share one call; web search adds its own prompt and result shape.

function defaultCleanText(value) {
  return String(value || '');
}

// Strict on purpose: the prompt asks for "JSON only", so prose or a code fence
// around the answer is a failed request rather than something to salvage.
function parseJsonObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function createCodexLlmRequests(deps = {}) {
  const asArray = typeof deps.asArray === 'function' ? deps.asArray : defaultAsArray;
  const cleanText = typeof deps.cleanText === 'function' ? deps.cleanText : defaultCleanText;
  const requestCodexCliText = typeof deps.requestCodexCliText === 'function' ? deps.requestCodexCliText : null;
  const getWorkingDirectory = typeof deps.getWorkingDirectory === 'function'
    ? deps.getWorkingDirectory
    : (() => process.cwd());
  const recordAgentLlmTrace = typeof deps.recordAgentLlmTrace === 'function'
    ? deps.recordAgentLlmTrace
    : (async () => {});

  function stageName(input) {
    return cleanText(input.stage, 120) || 'agent_stage';
  }

  // The CLI stages an explicit attachments list when it gets one and falls back
  // to the single file/image data URL otherwise (it forces a .pdf name on that
  // path), so hand it both and let it choose.
  function attachmentArgs(input) {
    return {
      attachments: asArray(input.attachments).map((attachment) => {
        const source = attachment && typeof attachment === 'object' ? attachment : {};
        return {
          kind: cleanText(source.kind, 40),
          name: cleanText(source.name, 240) || 'attachment',
          dataUrl: cleanText(source.dataUrl || source.data_url, 400000)
        };
      }).filter((attachment) => attachment.dataUrl),
      fileName: cleanText(input.fileName, 240),
      pdfDataUrl: cleanText(input.fileDataUrl || input.pdfDataUrl, 240000),
      imageDataUrl: cleanText(input.imageDataUrl || input.imageUrl, 400000)
    };
  }

  function traceAttachments({ attachments, fileName, pdfDataUrl, imageDataUrl }) {
    if (attachments.length) {
      return attachments.map((attachment) => ({ name: attachment.name, kind: attachment.kind }));
    }
    return [
      ...(pdfDataUrl ? [{ name: fileName || 'paper.pdf', kind: 'file' }] : []),
      ...(imageDataUrl ? [{ name: 'image.png', kind: 'image' }] : [])
    ];
  }

  async function runCodex(input, prompt, extraArgs = {}) {
    const stage = stageName(input);
    const model = cleanText(input.model, 120);
    const reasoningEffort = cleanText(input.reasoningEffort || input.reasoning_effort, 40);
    try {
      const raw = await requestCodexCliText({
        prompt,
        model,
        reasoningEffort,
        cwd: getWorkingDirectory(),
        ...extraArgs
      });
      await recordAgentLlmTrace(input.traceContext, {
        stage,
        provider: 'codex',
        model,
        summary: `${stage} completed via Codex agent transport.`,
        request_payload: {
          model,
          reasoningEffort,
          prompt,
          enableWebSearch: extraArgs.enableWebSearch === true,
          ...(extraArgs.attachments ? { attachments: traceAttachments(extraArgs) } : {})
        },
        response_payload: raw
      });
      return { ok: true, raw };
    } catch (error) {
      return {
        ok: false,
        error: cleanText(error?.message || error, 600) || `${stage} request failed.`
      };
    }
  }

  // text / file / image. `requires` names the attachment the caller promised, so
  // a file request with no file is refused instead of sent as a bare prompt.
  async function requestCodexText(input = {}, requires = '') {
    const stage = stageName(input);
    if (!requestCodexCliText) {
      return {
        ok: false,
        error: cleanText(input.defaultError, 600) || `Codex agent ${requires || 'text'} input is not configured.`
      };
    }
    const args = attachmentArgs(input);
    if (requires === 'file' && !args.pdfDataUrl) {
      return { ok: false, error: `${stage} file input is required.` };
    }
    if (requires === 'image' && !args.imageDataUrl) {
      return { ok: false, error: `${stage} image input is required.` };
    }

    const prompt = [
      cleanText(input.systemPrompt, 12000),
      cleanText(input.userPrompt, 48000),
      input.expectJson === true ? 'Return JSON only.' : ''
    ].filter(Boolean).join('\n\n');
    const run = await runCodex(input, prompt, {
      ...args,
      enableWebSearch: input.enableWebSearch === true,
      outputSchema: input.expectJson === true ? input.schema : null
    });
    if (!run.ok) {
      return run;
    }

    const text = cleanText(run.raw, 120000);
    if (!text) {
      return { ok: false, error: `${stage} response was empty.`, raw: run.raw };
    }
    if (input.expectJson === true) {
      const payload = parseJsonObject(run.raw);
      if (!payload) {
        return { ok: false, error: `${stage} response was not valid JSON.`, raw: run.raw };
      }
      return { ok: true, payload, text, raw: run.raw };
    }
    return { ok: true, text, raw: run.raw };
  }

  function normalizeWebSearchPayload(payload = {}, maxResults = 8) {
    const source = payload && typeof payload === 'object' ? payload : {};
    const results = asArray(source.results || source.items || source.search_results)
      .map((item) => {
        const result = item && typeof item === 'object' ? item : {};
        const url = safeHttpUrl(result.url || result.link);
        return {
          title: cleanText(result.title || result.name, 320),
          url,
          summary: cleanText(result.summary || result.snippet || result.description, 1200),
          source_domain: cleanText(result.source_domain, 120).toLowerCase() || extractSourceDomain(url)
        };
      })
      .filter((item) => item.url)
      .slice(0, Math.max(1, Number(maxResults) || 8));
    return {
      results,
      reasoning: cleanText(source.reasoning || source.summary, 600)
    };
  }

  async function requestWebSearch(input = {}) {
    const stage = cleanText(input.stage, 120) || 'web_search';
    if (!requestCodexCliText) {
      return {
        ok: false,
        error: cleanText(input.defaultError, 600) || 'Codex agent web search is not configured.'
      };
    }
    const query = cleanText(input.query, 1200);
    if (!query) {
      return { ok: false, error: 'Web search query is required.' };
    }

    const prompt = [
      'If internet access is available in this Codex environment, search the web for the requested query. If internet access is unavailable, return an empty results array and explain that in reasoning.',
      `Search query: ${query}`,
      `Max results: ${Math.max(1, Number(input.maxResults) || 8)}`,
      `Allowed domains: ${asArray(input.allowedDomains).map((item) => cleanText(item, 160)).filter(Boolean).join(', ') || '-'}`,
      `User location: ${input.userLocation && typeof input.userLocation === 'object' ? JSON.stringify(input.userLocation) : '-'}`,
      'Return JSON only with this shape:',
      '{"results":[{"title":"...","url":"https://...","summary":"...","source_domain":"example.com"}],"reasoning":"brief note"}'
    ].join('\n\n');
    const run = await runCodex({ ...input, stage }, prompt, { enableWebSearch: true });
    if (!run.ok) {
      return run;
    }
    const payload = parseJsonObject(run.raw);
    if (!payload) {
      return { ok: false, error: `${stage} response was not valid JSON.`, raw: run.raw };
    }
    const normalized = normalizeWebSearchPayload(payload, input.maxResults);
    return {
      ok: true,
      results: normalized.results,
      reasoning: normalized.reasoning,
      raw: run.raw
    };
  }

  return {
    requestText: (input = {}) => requestCodexText(input),
    requestFileInput: (input = {}) => requestCodexText(input, 'file'),
    requestImageInput: (input = {}) => requestCodexText(input, 'image'),
    requestWebSearch
  };
}

module.exports = { createCodexLlmRequests };
