import { bindFileDropTarget } from '../../lib/file-drop.js';
import { trimText } from './shared.js';
import { applyLiveProgressEvent } from './live-progress-state.js';
import { extractPlotlyGraphArtifactFromProgressEvent } from './plotly-artifacts.js';
import { agentFailure, agentUi } from './localization.js';
import { normalizeScopeKey } from '../app-state/agent-chat-normalizer.js';
import { shellText } from '../../lib/i18n/shell.js';

export function bindAgentChatEvents({
  dom,
  api,
  state,
  persist,
  runtime,
  render,
  sessionManager,
  shell,
  attachmentsController,
  payloadBuilder,
  requestController,
  slashActions,
  historyController,
  captureImageAttachment,
  onPlotlyGraphArtifact = () => {}
}) {
  function applySuggestedPrompt(event) {
    const suggestedPromptButton = event?.target?.closest?.('[data-agent-suggest-prompt]')
      || (event?.target?.dataset?.agentSuggestPrompt ? event.target : null);
    if (!suggestedPromptButton) {
      return false;
    }
    const prompt = trimText(suggestedPromptButton.dataset.agentSuggestPrompt, 3000);
    if (!prompt) {
      return true;
    }
    dom.input.value = prompt;
    shell.syncComposerHeight();
    dom.input.focus();
    shell.setStatus(agentUi('status.promptReady'));
    return true;
  }

  dom.projectSelect?.addEventListener('change', () => {
    shell.ensureAgentState();
    state.agentChat.projectId = dom.projectSelect.value || '';
    persist();
    render();
  });

  dom.sendBtn.addEventListener('pointerdown', (event) => {
    if (slashActions?.isOpen()) event.preventDefault();
  });
  dom.sendBtn.addEventListener('click', () => {
    if (slashActions?.selectActive()) return;
    slashActions?.close();
    void requestController.sendMessage();
  });

  dom.stopBtn?.addEventListener('click', () => {
    void requestController.stopMessage();
  });

  async function startNewChat() {
    const didStart = await sessionManager.startNewChatSession();
    if (!didStart) {
      return;
    }
    dom.input.value = '';
    attachmentsController.reset();
    payloadBuilder.consumeHiddenContexts?.();
    shell.syncComposerHeight();
  }

  dom.newChatBtn?.addEventListener('click', startNewChat);
  dom.sessionList?.addEventListener('click', (event) => {
    const button = event?.target?.closest?.('[data-agent-new-chat-folder]');
    if (!button || button.disabled || runtime.sendPending || runtime.sessionTransitionPending
      || (runtime.inFlight && !trimText(state.agentChat?.currentSessionId, 120))) {
      return;
    }
    if (sessionManager.selectFolder(button.dataset.agentNewChatFolder, { toggle: false })) {
      void startNewChat();
    }
  });

  dom.historyNode.addEventListener('click', (event) => {
    void historyController.onHistoryClick(event);
  });

  dom.questionDock?.addEventListener('click', (event) => {
    void historyController.onHistoryClick(event);
  });

  dom.questionDock?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey) {
      return;
    }
    const answerInput = event?.target?.closest?.('[data-agent-question-custom-input]')
      || (event?.target?.dataset?.agentQuestionCustomInput ? event.target : null);
    if (!answerInput) {
      return;
    }
    const card = answerInput.closest?.('[data-agent-user-question-card]');
    const submitButton = card?.querySelector?.('[data-agent-question-submit]');
    if (!submitButton) {
      return;
    }
    event.preventDefault();
    void historyController.onHistoryClick({ target: submitButton });
  });

  dom.quickPrompts?.addEventListener('click', (event) => {
    applySuggestedPrompt(event);
  });

  dom.historyNode.addEventListener('scroll', () => {
    shell.updateScrollToBottomButton();
  });

  dom.scrollToBottomBtn?.addEventListener('click', () => {
    shell.scrollHistoryToBottom(true);
  });

  dom.input.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229 || slashActions?.handleKeydown(event)) return;
    if (event.key !== 'Enter' || event.shiftKey) {
      return;
    }
    event.preventDefault();
    void requestController.sendMessage();
  });

  dom.input.addEventListener('input', () => {
    shell.syncComposerHeight();
  });

  dom.attachBtn?.addEventListener('click', () => {
    dom.attachmentInput?.click();
  });

  dom.paperScreenshotBtn?.addEventListener('click', async () => {
    if (typeof captureImageAttachment !== 'function') {
      shell.setStatus(agentUi('status.screenshotUnavailable'));
      return;
    }
    dom.paperScreenshotBtn.disabled = true;
    dom.paperScreenshotBtn.classList.add('is-active');
    dom.paperScreenshotBtn.setAttribute('aria-pressed', 'true');
    shell.setStatus(agentUi('status.screenshotDrag'));
    try {
      const result = await captureImageAttachment();
      if (!result?.ok) {
        if (!result?.cancelled) {
          shell.setStatus(trimText(result?.error, 240) || agentUi('status.screenshotNotCaptured'));
        }
        return;
      }
      const attachment = attachmentsController.addAttachment(result.attachment, { announce: false });
      if (!attachment) {
        shell.setStatus(agentUi('status.screenshotNotAttached'));
        return;
      }
      dom.input.focus();
      shell.syncComposerHeight();
      shell.setStatus(agentUi('status.screenshotAttached'));
    } catch (error) {
      shell.setStatus(agentFailure(error, 'status.screenshotFailed'));
    } finally {
      dom.paperScreenshotBtn.disabled = false;
      dom.paperScreenshotBtn.classList.remove('is-active');
      dom.paperScreenshotBtn.setAttribute('aria-pressed', 'false');
    }
  });

  dom.attachmentInput?.addEventListener('change', (event) => {
    void attachmentsController.handleSelection(event?.target?.files || []);
  });
  if (dom.attachmentInput) {
    const shell = dom.conversationShell || dom.input.closest?.('.agent-composer-shell');
    // Home hosts the chat inside a dialog: the whole dialog is the drop area.
    bindFileDropTarget({ target: shell?.closest?.('.app-dialog-surface') || shell, input: dom.attachmentInput, caption: () => shellText('fileDrop.caption.attach') });
  }

  dom.attachmentList?.addEventListener('click', (event) => {
    const removeButton = event?.target?.closest?.('[data-agent-remove-attachment]')
      || (event?.target?.dataset?.agentRemoveAttachment ? event.target : null);
    const attachmentId = trimText(
      removeButton?.getAttribute?.('data-agent-remove-attachment')
        || removeButton?.dataset?.agentRemoveAttachment,
      120
    );
    attachmentsController.removeById(attachmentId);
  });

  dom.hiddenContextList?.addEventListener('click', (event) => {
    const removeButton = event?.target?.closest?.('[data-agent-remove-hidden-context]')
      || (event?.target?.dataset?.agentRemoveHiddenContext !== undefined ? event.target : null);
    if (removeButton) {
      payloadBuilder.consumeHiddenContexts?.();
    }
  });

  api?.onAgentProgress?.((payload) => {
    const clientRequestId = trimText(payload?.client_request_id, 120);
    const request = runtime.activeRequests instanceof Map
      ? runtime.activeRequests.get(clientRequestId)
      : null;
    if (!clientRequestId || !request?.liveAssistantMessage) {
      return;
    }
    request.liveAssistantMessage = applyLiveProgressEvent(request.liveAssistantMessage, payload);
    if (payload?.meta?.sequence_actions?.length) {
      const document = dom.input?.ownerDocument;
      const EventClass = document?.defaultView?.CustomEvent;
      if (EventClass) document.dispatchEvent(new EventClass('sequence-library-agent-changed'));
    }
    const isVisible = trimText(request.sessionId, 120) === trimText(state.agentChat.currentSessionId, 120)
      && (!request.scopeKey || request.scopeKey === normalizeScopeKey(state.agentChatContext || {}));
    if (!isVisible) {
      return;
    }
    runtime.liveAssistantMessage = request.liveAssistantMessage;
    const plotlyGraphArtifact = extractPlotlyGraphArtifactFromProgressEvent(payload);
    if (plotlyGraphArtifact?.figure?.data?.length) {
      onPlotlyGraphArtifact(plotlyGraphArtifact, payload);
    }
    shell.renderHistoryView();
    shell.setStatus(trimText(request.liveAssistantMessage?.text, 320) || agentUi('status.working'));
  });
}
