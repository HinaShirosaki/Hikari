import { renderPurchaseRecommendationCards } from './rendering-purchase.js';
import { renderUserQuestionCard } from './rendering-question-card.js';
import { renderDraftCards } from './rendering-drafts.js';

export function renderAssistantMeta(meta, messageId = '', {
  safeText,
  notebookDraftAdapter,
  protocolReviewAdapter,
  notebookEntries = [],
  canAnswerQuestion = true,
  showUserQuestion = true
}) {
  if (!meta || typeof meta !== 'object') {
    return '';
  }
  const liveProgress = meta.live_progress && typeof meta.live_progress === 'object'
    ? meta.live_progress
    : null;
  if (liveProgress) {
    return '';
  }

  const hasPurchaseRecommendation = meta.purchase_recommendation && typeof meta.purchase_recommendation === 'object';
  const userQuestionCard = showUserQuestion
    ? renderUserQuestionCard(meta, messageId, safeText, {
      disabled: canAnswerQuestion !== true
    })
    : '';
  const sections = [
    userQuestionCard,
    hasPurchaseRecommendation ? renderPurchaseRecommendationCards(meta.purchase_recommendation, safeText) : '',
    renderDraftCards(meta, messageId, { safeText, notebookDraftAdapter, protocolReviewAdapter, notebookEntries })
  ].filter(Boolean);
  if (!sections.length) {
    return '';
  }
  return `<div class="agent-meta-grid agent-meta-grid-streamlined">${sections.join('')}</div>`;
}
