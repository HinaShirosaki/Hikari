'use strict';

const { transformPaperRecordsToMarkdown } = require('../../papers/parse/paper-markdown-import.js');

// Storage scans and root imports do not pass through the renderer upload gate.
function createPaperImportTransformer({
  getCodexLoginStatus,
  getCodexCliWorkingDirectory,
  paperKnowledgeDatabaseRuntime
} = {}) {
  async function canUsePaperIntake() {
    try {
      const status = await getCodexLoginStatus({ cwd: getCodexCliWorkingDirectory(), forceRefresh: true });
      return status.cliAvailable !== false && (status.loggedIn === true
        || (status.source === 'stored' && status.canRefresh === true));
    } catch {
      // Keep local extraction available when account status cannot be checked.
      return false;
    }
  }

  return async (input = {}) => {
    // Login status waits for CLI maintenance. During a normal reopen all PDFs
    // may already have Markdown, so check only on the first actual ingestion.
    let intakeCheck;
    return transformPaperRecordsToMarkdown({
      ...input,
      paperIntake: input.paperIntake === false ? false : () => (intakeCheck ??= canUsePaperIntake()),
      paperKnowledgeDatabaseRuntime
    });
  };
}

module.exports = { createPaperImportTransformer };
