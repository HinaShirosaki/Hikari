'use strict';

const { createAgentLlmRuntimeHelpers } = require('../../lib/llm/runtime-helpers.js');
const { cloneJson } = require('../shared/paper-comment-context.js');
const { scorePaperCandidate, selectPaperCandidates } = require('../search/literature-candidates.js');
const { shouldUseCodexPaperContextWorkflow } = require('./codex-paper-context-workflow.js');
const {
  defaultEnsureObject,
  chunkArray,
  sanitizeFolderName
} = require('./literature-workflow/helpers.js');
const { createSearchContext } = require('./literature-workflow/search-context.js');
const { createPaperAcquisition } = require('./literature-workflow/paper-acquisition.js');
const { createPaperReading } = require('./literature-workflow/paper-reading.js');
const { createRunLiteratureWorkflow } = require('./literature-workflow/run-workflow.js');
const { runCodexLiteratureResearch } = require('./codex-literature-research-workflow.js');
const { getLiteratureResearchSession } = require('./literature-research-session.js');
const { startLiteratureResearchJob, waitForLiteratureResearch } = require('./literature-research-jobs.js');

function createLiteratureSearchWorkflowRuntime(deps = {}) {
  const {
    asArray,
    cleanText,
    uniqueStrings
  } = createAgentLlmRuntimeHelpers(deps);

  const literatureSearchRuntime = deps.literatureSearchRuntime && typeof deps.literatureSearchRuntime === 'object'
    ? deps.literatureSearchRuntime
    : null;
  const paperContextLoaderRuntime = deps.paperContextLoaderRuntime && typeof deps.paperContextLoaderRuntime === 'object'
    ? deps.paperContextLoaderRuntime
    : null;
  const paperDownloadRuntime = deps.paperDownloadRuntime && typeof deps.paperDownloadRuntime === 'object'
    ? deps.paperDownloadRuntime
    : null;
  const paperKnowledgeDatabaseRuntime = deps.paperKnowledgeDatabaseRuntime
    && typeof deps.paperKnowledgeDatabaseRuntime === 'object'
    ? deps.paperKnowledgeDatabaseRuntime
    : null;
  const createSubAgentRuntime = typeof deps.createSubAgentRuntime === 'function'
    ? deps.createSubAgentRuntime
    : null;
  const codexSubAgentRuntime = deps.subAgentRuntime && typeof deps.subAgentRuntime === 'object'
    ? deps.subAgentRuntime
    : null;
  const subAgentStore = deps.subAgentStore instanceof Map ? deps.subAgentStore : new Map();
  const now = typeof deps.now === 'function' ? deps.now : (() => new Date().toISOString());

  const {
    getCandidateSearchRuntime,
    buildCopiedContext,
    buildSubAgentSystemPrompt,
    buildSubAgentMessage
  } = createSearchContext({
    asArray,
    cleanText,
    uniqueStrings,
    literatureSearchRuntime
  });

  const {
    assignCanonicalPaperIds,
    enrichPaperForDownload,
    downloadSelectedPapers,
    partitionByLocalKnowledge
  } = createPaperAcquisition({
    asArray,
    cleanText,
    uniqueStrings,
    paperContextLoaderRuntime,
    paperDownloadRuntime,
    paperKnowledgeDatabaseRuntime
  });

  const { readSelectedPapers } = createPaperReading({
    asArray,
    cleanText,
    paperContextLoaderRuntime
  });

  const { runLiteratureWorkflow } = createRunLiteratureWorkflow({
    asArray,
    cleanText,
    uniqueStrings,
    codexSubAgentRuntime,
    getCandidateSearchRuntime,
    assignCanonicalPaperIds,
    enrichPaperForDownload,
    downloadSelectedPapers,
    partitionByLocalKnowledge,
    readSelectedPapers
  });


  async function execute(input = {}) {
    const source = defaultEnsureObject(input);
    if (source.research_id) {
      return waitForLiteratureResearch(source.research_id, deps.researchPollWaitMs);
    }
    const query = cleanText(
      source.query
      || (literatureSearchRuntime && typeof literatureSearchRuntime.buildLiteratureQuery === 'function'
        ? literatureSearchRuntime.buildLiteratureQuery(source)
        : '')
      || source.topic
      || source.message,
      600
    );
    if (!query) {
      return {
        ok: false,
        status: 'error',
        error: 'Literature search workflow requires query, topic, or message.'
      };
    }

    const copiedContext = buildCopiedContext(source, query);
    // All four exits -- Codex-context and delegated sub-agent, each ok or failed
    // -- report the same search payload. Only ok/status/error, the sub-agent
    // fields and the summary differ, so those are the caller's to pass.
    const buildWorkflowResult = (workflowResult, extra = {}) => {
      const found = defaultEnsureObject(workflowResult);
      return {
        query,
        sources: asArray(found.sources),
        items: asArray(found.items),
        citations: asArray(found.citations),
        source_counts: cloneJson(defaultEnsureObject(found.source_counts), {}),
        source_errors: cloneJson(defaultEnsureObject(found.source_errors), {}),
        selected_papers: asArray(found.selected_papers),
        downloaded_papers: asArray(found.downloaded_papers),
        loaded_context_blocks: asArray(found.loaded_context_blocks),
        papers_read_count: Number(found.papers_read_count) || 0,
        sub_agent_context: found.sub_agent_context || copiedContext,
        ...extra
      };
    };
    // The bounded view of a sub-agent that leaves this workflow: enough to show
    // what ran, without its full transcript.
    const describeSubAgent = (record) => (record
      ? {
        id: cleanText(record.id, 160),
        name: cleanText(record.name, 160),
        status: cleanText(record.status, 40),
        created_at: cleanText(record.created_at, 80),
        updated_at: cleanText(record.updated_at, 80),
        message_count: asArray(record.messages).length,
        task: cloneJson(defaultEnsureObject(record.task), null),
        last_response: cloneJson(defaultEnsureObject(record.last_response), null)
      }
      : null);
    if (source.snapshot?.literature_research) {
      const session = getLiteratureResearchSession(source.snapshot);
      const search = getCandidateSearchRuntime();
      if (!session || !search) {
        return { ok: false, status: 'error', error: 'Paper research session is no longer active.' };
      }
      const initial = session.input;
      const result = await search({
        ...initial,
        ...source,
        query,
        ...(initial.journals?.length ? { journals: initial.journals } : {}),
        ...(initial.sources?.length ? { sources: initial.sources } : {}),
        ...(initial.allow_unfiltered_fallback === false ? { allow_unfiltered_fallback: false } : {}),
        defer_web_search_to_codex: true
      });
      session.searches.push(result);
      return {
        ...result,
        selected_papers: selectPaperCandidates(asArray(result.items), query, 0, copiedContext.preferred_journals).map((paper) => ({
          ...paper,
          paper_title: paper.title,
          download_status: 'not_requested'
        })),
        downloaded_papers: [],
        loaded_context_blocks: [],
        papers_read_count: 0
      };
    }
    const useCodexPaperContext = Boolean(codexSubAgentRuntime)
      && shouldUseCodexPaperContextWorkflow(source);
    const taskContext = source.snapshot?.scheduled_task || source.snapshot?.scheduledTask;
    const denyDownloads = taskContext?.deny_paper_download === true || taskContext?.denyPaperDownload === true;
    if (useCodexPaperContext && !denyDownloads) {
      return startLiteratureResearchJob(query, () => runCodexLiteratureResearch({ ...source, query, project: copiedContext.project }, copiedContext, codexSubAgentRuntime, {
        findLocalPaper: async (args) => {
          // Existing Markdown elsewhere in the library does not satisfy a save
          // into this project. Reuse only a verified PDF in its destination.
          if (copiedContext.project?.name) {
            const saved = await paperDownloadRuntime?.findSavedPaper?.({
              ...args,
              storage_path: copiedContext.storage_path,
              linked_type: 'project',
              linked_name: copiedContext.project.name,
              collection_name: copiedContext.project.name
            });
            return saved?.knowledge_markdown_path ? saved : null;
          }
          const { reused } = await partitionByLocalKnowledge([{ ...args, title: args.paper_title }], copiedContext.storage_path, source);
          return reused[0] || null;
        }
      }), deps.researchPollWaitMs);
    }
    const isExperimentSuggestion = taskContext?.task_type === 'notebook_suggestion'
      && taskContext.deny_paper_download === true;
    if (useCodexPaperContext || isExperimentSuggestion) {
      const workflowResult = await runLiteratureWorkflow({
        ...source,
        query,
        message: cleanText(source.message, 1600) || query
      }, copiedContext);
      if (workflowResult?.ok === false) {
        return buildWorkflowResult(workflowResult, {
          ok: false,
          status: cleanText(workflowResult.status, 40) || 'error',
          error: cleanText(workflowResult.error, 1200) || `Literature search failed for ${query}.`,
          sub_agent_id: cleanText(workflowResult.sub_agent_id, 160),
          sub_agent: workflowResult.sub_agent || null,
          codex_paper_context: workflowResult.codex_paper_context === true,
          summary: cleanText(workflowResult.summary || workflowResult.error, 600)
            || `Literature search failed for ${query}.`
        });
      }
      return buildWorkflowResult(workflowResult, {
        ok: true,
        status: 'completed',
        sub_agent_id: cleanText(workflowResult.sub_agent_id, 160),
        sub_agent: workflowResult.sub_agent || null,
        codex_paper_context: workflowResult.codex_paper_context === true,
        summary: cleanText(workflowResult.summary, 600)
          || `Completed delegated literature search for ${query}.`
      });
    }
    if (!createSubAgentRuntime) {
      return {
        ok: false,
        status: 'error',
        query,
        error: 'Literature workflow requires a sub-agent runtime from the application composition layer.',
        summary: `Literature search could not start for ${query}.`
      };
    }
    const subAgentRuntime = createSubAgentRuntime({
      now,
      store: subAgentStore,
      runSubAgentTurn: async () => {
        const workflowResult = await runLiteratureWorkflow({
          ...source,
          query,
          message: cleanText(source.message, 1600) || query
        }, copiedContext);
        return {
          assistant_message: cleanText(workflowResult?.summary, 1200) || cleanText(workflowResult?.error, 1200),
          summary: cleanText(workflowResult?.summary, 500),
          output: workflowResult,
          metadata: {
            query
          }
        };
      }
    });

    const created = await subAgentRuntime.createSubAgent({
      name: sanitizeFolderName(
        cleanText(source.sub_agent_name || source.subAgentName, 160)
        || `literature-search-${Date.now()}`
      ),
      system_prompt: buildSubAgentSystemPrompt(copiedContext),
      message: buildSubAgentMessage(copiedContext),
      metadata: {
        task_type: 'literature-search',
        parent_request_id: cleanText(source.traceContext?.requestId || source.request_id, 160),
        tags: ['literature', 'papers', 'search'],
        copied_context: copiedContext
      }
    });

    if (!created?.ok) {
      return {
        ok: false,
        status: cleanText(created?.status, 40) || 'error',
        error: cleanText(created?.error, 1200) || 'Failed to create literature search sub-agent.'
      };
    }

    const agentId = cleanText(created?.agent?.id, 160);
    if (agentId) {
      try {
        subAgentRuntime.startSubAgentTask({
          agent_id: agentId,
          task_type: 'literature-search',
          summary: `Searching and reading papers for ${query}.`,
          metadata: {
            query
          }
        });
      } catch {
        // Ignore task bookkeeping failures.
      }
    }

    const subAgentRecord = agentId
      ? subAgentRuntime.getSubAgent({ agent_id: agentId })?.agent
      : (created?.agent || null);
    const workflowResult = defaultEnsureObject(subAgentRecord?.last_response?.output || created?.agent?.last_response?.output);
    if (workflowResult.ok === false) {
      const failureSummary = cleanText(workflowResult.summary || workflowResult.error, 240)
        || `Literature search failed for ${query}.`;
      if (agentId) {
        try {
          subAgentRuntime.failSubAgentTask({
            agent_id: agentId,
            summary: failureSummary,
            error: cleanText(workflowResult.error, 1200),
            metadata: {
              query
            }
          });
        } catch {
          // Ignore task bookkeeping failures.
        }
      }
      const failedSubAgentRecord = agentId
        ? subAgentRuntime.getSubAgent({ agent_id: agentId })?.agent
        : subAgentRecord;
      return buildWorkflowResult(workflowResult, {
        ok: false,
        status: cleanText(workflowResult.status, 40) || 'error',
        error: cleanText(workflowResult.error, 1200) || failureSummary,
        sub_agent_id: agentId,
        sub_agent: describeSubAgent(failedSubAgentRecord),
        summary: failureSummary
      });
    }

    if (agentId) {
      try {
        subAgentRuntime.completeSubAgentTask({
          agent_id: agentId,
          summary: cleanText(subAgentRecord?.last_response?.summary, 240) || workflowResult.summary || `Completed literature search for ${query}.`,
          metadata: {
            query,
            selected_count: asArray(workflowResult.selected_papers).length,
            downloaded_count: asArray(workflowResult.downloaded_papers).filter((item) => item?.ok === true && item?.status !== 'reused').length,
            context_block_count: asArray(workflowResult.loaded_context_blocks).length
          }
        });
      } catch {
        // Ignore task bookkeeping failures.
      }
    }
    const completedSubAgentRecord = agentId
      ? subAgentRuntime.getSubAgent({ agent_id: agentId })?.agent
      : subAgentRecord;

    const summary = cleanText(workflowResult.summary || created?.summary, 600)
      || `Completed delegated literature search for ${query}.`;

    return buildWorkflowResult(workflowResult, {
      ok: true,
      status: 'completed',
      sub_agent_id: agentId,
      sub_agent: describeSubAgent(completedSubAgentRecord),
      summary
    });
  }

  return {
    execute,
    runLiteratureWorkflow,
    selectPaperCandidates,
    scorePaperCandidate,
    downloadSelectedPapers,
    chunkArray,
    buildCopiedContext
  };
}

module.exports = {
  createLiteratureSearchWorkflowRuntime
};
