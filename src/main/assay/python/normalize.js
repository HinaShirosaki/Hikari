'use strict';

const {
  SANDBOX_MAX_RENDER_OUTPUTS,
  SANDBOX_MAX_RENDER_TEXT_CHARS,
  SANDBOX_MAX_RENDER_IMAGE_BASE64_CHARS,
  SANDBOX_ALLOWED_IMAGE_MIME_TYPES
} = require('./constants.js');
const {
  asArray,
  ensureObject,
  cleanText,
  normalizeRelativePath,
  truncateText,
  inferImageMimeType
} = require('./utils.js');

function normalizeRenderOutputTextContent(value, warnings, label = 'text output') {
  const limited = truncateText(String(value || ''), SANDBOX_MAX_RENDER_TEXT_CHARS);
  if (limited.truncated) {
    asArray(warnings).push(`${label} truncated to ${SANDBOX_MAX_RENDER_TEXT_CHARS} chars.`);
  }
  return limited.text;
}

function normalizePythonSandboxRenderOutputs(rawOutputs, warnings = []) {
  const outputs = [];
  asArray(rawOutputs).slice(0, SANDBOX_MAX_RENDER_OUTPUTS).forEach((entry, index) => {
    const source = ensureObject(entry);
    const type = cleanText(source.type, 40).toLowerCase();
    if (type === 'text') {
      const content = normalizeRenderOutputTextContent(
        source.content !== undefined ? source.content : source.text,
        warnings,
        `render_outputs[${index}]`
      );
      if (!content) {
        return;
      }
      const format = cleanText(source.format || source.mime_type, 80).toLowerCase() || 'text/plain';
      outputs.push({
        type: 'text',
        title: cleanText(source.title, 160),
        format,
        content
      });
      return;
    }

    if (type === 'image') {
      const mimeType = cleanText(source.mime_type, 120).toLowerCase()
        || inferImageMimeType(source.path)
        || 'image/png';
      if (!SANDBOX_ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
        warnings.push(`Skipped render_outputs[${index}] due to unsupported mime_type ${mimeType || 'unknown'}.`);
        return;
      }
      const dataBase64 = String(source.data_base64 || source.dataBase64 || '').replace(/\s+/g, '');
      if (!dataBase64) {
        warnings.push(`Skipped render_outputs[${index}] because image data was empty.`);
        return;
      }
      if (dataBase64.length > SANDBOX_MAX_RENDER_IMAGE_BASE64_CHARS) {
        warnings.push(`Skipped render_outputs[${index}] because image data exceeded ${SANDBOX_MAX_RENDER_IMAGE_BASE64_CHARS} chars.`);
        return;
      }
      if (!/^[A-Za-z0-9+/=]+$/.test(dataBase64)) {
        warnings.push(`Skipped render_outputs[${index}] because image data was not valid base64.`);
        return;
      }
      outputs.push({
        type: 'image',
        title: cleanText(source.title, 160),
        alt: cleanText(source.alt, 200) || cleanText(source.title, 160) || 'Python sandbox image output',
        mime_type: mimeType,
        data_base64: dataBase64,
        path: normalizeRelativePath(source.path)
      });
      return;
    }

    warnings.push(`Skipped render_outputs[${index}] due to unsupported type.`);
  });
  if (asArray(rawOutputs).length > SANDBOX_MAX_RENDER_OUTPUTS) {
    warnings.push(`render_outputs capped at ${SANDBOX_MAX_RENDER_OUTPUTS} entries.`);
  }
  return outputs;
}

module.exports = {
  normalizeRenderOutputTextContent,
  normalizePythonSandboxRenderOutputs
};
