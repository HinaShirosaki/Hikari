'use strict';

const { getAgentRequestContext } = require('./request-context.js');
const { asArray: defaultAsArray } = require('../normalize.js');

function defaultCleanText(value) {
  return String(value || '');
}

function defaultSafeParseJson(text, fallback = null) {
  try {
    const parsed = JSON.parse(String(text || ''));
    if (parsed && typeof parsed === 'object') {
      return parsed;
    }
  } catch {
    // Fallback below.
  }
  return fallback;
}

function parseJsonObjectFromText(raw = '') {
  const text = String(raw || '').trim();
  if (!text) {
    return null;
  }
  const candidates = [text];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    candidates.push(fenced[1].trim());
  }
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1));
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

function createAgentLlmRuntimeHelpers(deps = {}) {
  const asArray = typeof deps.asArray === 'function'
    ? deps.asArray
    : defaultAsArray;
  const cleanText = typeof deps.cleanText === 'function'
    ? deps.cleanText
    : defaultCleanText;
  const uniqueStrings = typeof deps.uniqueStrings === 'function'
    ? deps.uniqueStrings
    : ((values, max = 50) => {
      const seen = new Set();
      const out = [];
      asArray(values).forEach((value) => {
        const normalized = cleanText(value, 220);
        if (!normalized) {
          return;
        }
        const key = normalized.toLowerCase();
        if (seen.has(key) || out.length >= max) {
          return;
        }
        seen.add(key);
        out.push(normalized);
      });
      return out;
    });
  const safeParseJson = typeof deps.safeParseJson === 'function'
    ? deps.safeParseJson
    : defaultSafeParseJson;
  const recordAgentLlmTrace = typeof deps.recordAgentLlmTrace === 'function'
    ? deps.recordAgentLlmTrace
    : (async () => {});
  // The Codex request functions (agent/shared/codex-llm.js) in the app, stubs in
  // tests. A missing one answers { ok: false } rather than throwing, so a module
  // built without an LLM still runs its non-LLM paths.
  const transport = (name, fallbackError) => {
    const candidate = deps[name];
    return typeof candidate === 'function'
      ? candidate
      : (async (options = {}) => ({ ok: false, error: cleanText(options.defaultError, 600) || fallbackError }));
  };
  const callText = transport('requestText', 'Text generation is not configured.');
  const callAssistantText = typeof deps.requestAssistantText === 'function' ? deps.requestAssistantText : null;
  const callImageInput = transport('requestImageInput', 'Image input is not configured.');
  const callFileInput = transport('requestFileInput', 'File input is not configured.');
  const callWebSearch = transport('requestWebSearch', 'Web search is not configured.');
  const callStructuredJsonPayload = typeof deps.requestStructuredJsonPayload === 'function'
    ? deps.requestStructuredJsonPayload
    : null;

  // The model the user picked travels with the request context, so a tool-side
  // call made deep in a turn asks the same model the chat does.
  function resolveLlmRequestOptions(options = {}) {
    const contextSource = getAgentRequestContext()?.llmSource;
    const boundSource = options.llmSource && typeof options.llmSource === 'object'
      ? options.llmSource
      : (options.source && typeof options.source === 'object' ? options.source : {});
    const model = cleanText(options.model, 120)
      || cleanText(boundSource.model, 120)
      || cleanText(contextSource && typeof contextSource === 'object' ? contextSource.model : '', 120);
    const resolved = { ...options, model, llmSource: { model } };
    delete resolved.source;
    return resolved;
  }

  async function requestText(options = {}) {
    return callText(resolveLlmRequestOptions(options));
  }

  async function requestAssistantText(options = {}) {
    const requestOptions = resolveLlmRequestOptions(options);
    return callAssistantText ? callAssistantText(requestOptions) : callText(requestOptions);
  }

  async function requestImageInput(options = {}) {
    return callImageInput(resolveLlmRequestOptions(options));
  }

  async function requestFileInput(options = {}) {
    return callFileInput(resolveLlmRequestOptions(options));
  }

  async function requestStructuredJsonPayload(options = {}) {
    const requestOptions = resolveLlmRequestOptions(options);
    if (callStructuredJsonPayload) {
      return callStructuredJsonPayload(requestOptions);
    }
    const normalizedFileData = cleanText(requestOptions.fileDataUrl || requestOptions.pdfDataUrl, 240000);
    const normalizedImageData = cleanText(requestOptions.imageDataUrl || requestOptions.imageUrl, 240000);
    const structuredRequest = {
      ...requestOptions,
      fileDataUrl: normalizedFileData,
      expectJson: true,
      defaultError: cleanText(requestOptions.defaultError, 600) || 'Structured JSON bridge is not configured.'
    };

    if (normalizedFileData) {
      return requestFileInput(structuredRequest);
    }
    if (normalizedImageData) {
      return requestImageInput({
        ...structuredRequest,
        imageDataUrl: cleanText(requestOptions.imageDataUrl, 240000),
        imageUrl: cleanText(requestOptions.imageUrl, 240000)
      });
    }
    return requestText(structuredRequest);
  }

  async function requestWebSearch(options = {}) {
    return callWebSearch(resolveLlmRequestOptions(options));
  }

  return {
    asArray,
    cleanText,
    uniqueStrings,
    safeParseJson,
    recordAgentLlmTrace,
    resolveLlmRequestOptions,
    requestText,
    requestAssistantText,
    requestImageInput,
    requestFileInput,
    requestStructuredJsonPayload,
    requestWebSearch
  };
}

module.exports = {
  defaultAsArray,
  defaultCleanText,
  defaultSafeParseJson,
  parseJsonObjectFromText,
  createAgentLlmRuntimeHelpers
};
