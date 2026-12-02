'use strict';

function cleanText(value) {
  return String(value || '');
}

function safeParseJson(rawValue = '', fallback = null) {
  try {
    return JSON.parse(String(rawValue || ''));
  } catch {
    return fallback;
  }
}

module.exports = {
  cleanText,
  safeParseJson
};
