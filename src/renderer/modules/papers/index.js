import "./localization.js";
import { bindPaperFinder } from './paper-finder.js';
import { createPapersPdfViewer } from './pdf-viewer/index.js';
import { printPdfBytes } from '../print/index.js';
import { createPapersActions } from './actions.js';
import { createPapersCommentController } from './comments.js';
import { createPapersLibraryController } from './library.js';
import { ensurePaperHighlights } from './model.js';
import { resolveStoredPaperPath } from './storage.js';
import { normalizePaperSummary } from './normalizers.js';
import { bindFileDropTarget } from '../../lib/file-drop.js';
import { boxesToPdfQuadPoints, normalizeHighlightBoxes, normalizePageDimension } from './pdf-viewer/pdf-viewer-geometry.js';
import { getPaperDisplayTitle, hasPaperPdfMetadata, normalizePaperPdfMetadata } from './pdf-metadata.js';
import { createDiscoveryMerge } from './management/discovery-merge.js';
import { createStoredPaperDiscovery } from './management/discover-stored.js';
import { createExternalLinkOpener } from './management/external-links.js';
import { getPapersElements } from './management/elements.js';
import { searchPaperDatabaseForSelectedText } from './management/paper-search-text.js';
import { createPaperResearchBrief } from './research-brief.js';
import { createPapersWorkspaceControls } from './workspace-controls.js';
import { createPaperAgentChatContextGetter } from './agent-context.js';
import { createPaperCitationNavigator } from './citation-navigation.js';
import { paperFailure, paperNotice, paperUi, setPaperAttribute } from './localization.js';
import { shellText } from '../../lib/i18n/shell.js';

// Papers view: library rail (folders = projects + journal clubs), pdf.js
// viewer with highlights/comments, and LLM summaries/extractions. PDFs live
// under the storage folder; papers found on disk but missing from state are
// merged in by a scan whenever the view opens (management/discover-stored.js).
// Sub-controllers share one `context` object and are wired onto it below.
export function initPapersManagement({
  state,
  persist,
  createId,
  safeText,
  onCreateProtocolDraft,
  onActivePaperChanged = () => {},
  searchWithAgent,
  onAskSelectedText = () => {},
  contextActions = null,
  document: providedDocument = null,
  window: providedWindow = null,
  createPdfViewer = createPapersPdfViewer
}) {
  const documentRef = providedDocument || (typeof document !== 'undefined' ? document : null);
  const windowRef = providedWindow || (typeof window !== 'undefined' ? window : null);
  const elements = getPapersElements(documentRef);
  const commentState = {
    currentPageNumber: 1,
    selectedCommentId: ''
  };
  const libraryState = {
    selectedFolderKey: '',
    expandedFolderKeys: new Set()
  };
  const libraryContextState = {
    folderKey: '',
    folderId: '',
    folderType: '',
    paperId: ''
  };
  const uiState = {
    commentsCollapsed: true,
    contextPanel: 'outline',
    summaryCollapsed: false
  };

  // Intake only ever runs inside a session, so a paper still marked 'running' at
  // boot is left over from a quit or a crash. Clearing it keeps the Processing
  // badge from sticking on a row nothing is working on.
  (state.papers || []).forEach((paper) => {
    if (paper?.ingestionStatus === 'running') {
      paper.ingestionStatus = 'uploaded';
    }
  });



  const { openPdfExternalWebsite } = createExternalLinkOpener({ windowRef });

  const {
    mergeDiscoveredJournalClubs,
    mergeDiscoveredPapers
  } = createDiscoveryMerge({ state });

  let readingPageSaveTimer = 0;
  const context = {
    state,
    persist,
    createId,
    safeText,
    onCreateProtocolDraft,
    onActivePaperChanged,
    document: documentRef,
    window: windowRef,
    elements,
    commentState,
    libraryState,
    libraryContextState,
    uiState,
    comments: null,
    actions: null,
    library: null,
    renderLibrarySidebar() {},
    renderCommentSidebar() {},
    renderSummarySection() {},
    renderCommentPanelState() {},
    syncViewerHighlights() {},
    render() {},
    setCommentsCollapsed(collapsed) {
      const nextValue = Boolean(collapsed);
      if (uiState.commentsCollapsed === nextValue) {
        return;
      }
      uiState.commentsCollapsed = nextValue;
      context.renderCommentPanelState();
      context.library?.schedulePapersEdgeBleedSync?.();
    },
    toggleCommentsCollapsed() {
      context.setCommentsCollapsed(!uiState.commentsCollapsed);
    },
    setSummaryCollapsed(collapsed) {
      const nextValue = Boolean(collapsed);
      if (uiState.summaryCollapsed === nextValue) {
        return;
      }
      uiState.summaryCollapsed = nextValue;
      context.renderSummarySection();
    },
    toggleSummaryCollapsed() {
      context.setSummaryCollapsed(!uiState.summaryCollapsed);
    },
    getPaperById(paperId) {
      return (state.papers || []).find((paper) => paper.id === paperId) || null;
    },
    getActivePaper() {
      const activePaperId = context.paperViewer.getActivePaperId();
      return (state.papers || []).find((paper) => paper.id === activePaperId) || null;
    },
    async searchSelectedTextInPapers({ scope = 'library', text = '', paperId = '' } = {}) {
      const normalizedScope = String(scope || 'library').trim();
      if (normalizedScope === 'open-paper') {
        const targetPaperId = String(paperId || '').trim();
        if (!targetPaperId || !context.getPaperById(targetPaperId)) {
          return { ok: false, error: 'Paper was not found.' };
        }
        await context.actions?.viewPaperPdf?.(targetPaperId);
        return { ok: true };
      }
      const activePaperId = context.paperViewer?.getActivePaperId?.() || '';
      const matches = searchPaperDatabaseForSelectedText(state.papers || [], text, {
        activePaperId
      });
      return {
        ok: true,
        matches,
        total: matches.length
      };
    },
    askAgentAboutSelection(selection = {}) {
      const selectedText = String(selection?.text || '').replace(/\s+/g, ' ').trim();
      if (!selectedText || typeof onAskSelectedText !== 'function') {
        return false;
      }
      const activePaper = context.getActivePaper?.() || context.getPaperById?.(selection?.paperId) || null;
      const didOpen = onAskSelectedText({
        text: selectedText,
        pageNumber: Math.max(1, Math.round(Number(selection?.pageNumber) || 1)),
        paperId: String(selection?.paperId || activePaper?.id || '').trim(),
        paperTitle: getPaperDisplayTitle(activePaper || {
          title: selection?.paperTitle,
          fileName: selection?.paperTitle
        }),
        selection
      });
      return didOpen !== false;
    },
    applyResolvedPdfMetadata({ paperId = '', metadata = null } = {}) {
      const paper = context.getPaperById(paperId);
      if (!paper) {
        return;
      }

      const normalized = normalizePaperPdfMetadata(metadata);
      if (!hasPaperPdfMetadata(normalized)) {
        context.renderSummarySection();
        return;
      }

      const current = normalizePaperPdfMetadata(paper.pdfMetadata);
      const metadataChanged = JSON.stringify(normalized) !== JSON.stringify(current);
      const titleChanged = Boolean(normalized.title) && normalized.title !== String(paper.title || '').trim();
      if (!metadataChanged && !titleChanged) {
        context.renderSummarySection();
        return;
      }

      paper.pdfMetadata = normalized;
      if (normalized.title) {
        paper.title = normalized.title;
      }

      persist();
      context.renderLibrarySidebar?.(libraryState.selectedFolderKey);
      context.renderSummarySection();
    },
    applyResolvedPdfBookmarks({ paperId = '', bookmarks = [] } = {}) {
      const paper = context.getPaperById(paperId);
      if (!paper) {
        return;
      }
      paper.pdfBookmarks = Array.isArray(bookmarks) ? bookmarks : [];
      context.comments?.renderBookmarkSection?.();
    },
    // The next open starts at this page. lastReadPage is unversioned (never an
    // undo step); the save waits for scrolling to settle.
    rememberReadingPage(pageNumber) {
      const paper = context.getActivePaper();
      if (!paper || paper.lastReadPage === pageNumber) {
        return;
      }
      paper.lastReadPage = pageNumber;
      windowRef?.clearTimeout?.(readingPageSaveTimer);
      readingPageSaveTimer = windowRef?.setTimeout?.(() => persist(), 1000);
    }
  };

  const paperViewer = createPdfViewer({
    shell: elements.paperViewerShell,
    emptyState: elements.paperViewerEmpty,
    workspace: elements.paperViewerWorkspace,
    stage: elements.paperViewerStage,
    pageLayer: elements.paperViewerPageLayer,
    canvas: elements.paperViewerCanvas,
    overlay: elements.paperViewerOverlay,
    title: elements.paperViewerTitle,
    meta: elements.paperViewerMeta,
    status: elements.paperViewerStatus,
    toolbar: elements.paperViewerToolbar,
    prevBtn: elements.paperViewerPrevBtn,
    nextBtn: elements.paperViewerNextBtn,
    pageInput: elements.paperViewerPageInput,
    pageCount: elements.paperViewerPageCount,
    zoomOutBtn: elements.paperViewerZoomOutBtn,
    zoomInBtn: elements.paperViewerZoomInBtn,
    zoomResetBtn: elements.paperViewerZoomResetBtn,
    fitWidthBtn: elements.paperViewerFitWidthBtn,
    zoomLabel: elements.paperViewerZoomLabel,
    openExternalBtn: elements.paperViewerOpenExternalBtn,
    printBtn: elements.paperViewerPrintBtn,
    saveFormBtn: elements.paperViewerSaveFormBtn,
    selectionMenu: elements.paperSelectionMenu,
    selectionCommentBtn: elements.paperSelectionCommentBtn,
    selectionHighlightBtn: elements.paperSelectionHighlightBtn,
    selectionUnderlineBtn: elements.paperSelectionUnderlineBtn,
    selectionSearchBtn: elements.paperSelectionSearchBtn,
    selectionAskBtn: elements.paperSelectionAskBtn,
    selectionCopyBtn: elements.paperSelectionCopyBtn,
    selectionSearchPopover: elements.paperSelectionSearchPopover,
    selectionSearchPdfBtn: elements.paperSelectionSearchPdfBtn,
    selectionSearchLibraryBtn: elements.paperSelectionSearchLibraryBtn,
    selectionSearchNav: elements.paperSelectionSearchNav,
    selectionSearchPrevBtn: elements.paperSelectionSearchPrevBtn,
    selectionSearchNextBtn: elements.paperSelectionSearchNextBtn,
    selectionSearchCount: elements.paperSelectionSearchCount,
    selectionSearchResults: elements.paperSelectionSearchResults,
    selectionCommentPopover: elements.paperSelectionCommentPopover,
    selectionCommentText: elements.paperSelectionCommentText,
    selectionCommentSaveBtn: elements.paperSelectionCommentSaveBtn,
    selectionCommentCancelBtn: elements.paperSelectionCommentCancelBtn,
    highlightCommentPopover: elements.paperHighlightCommentPopover,
    onMetadataResolved: (...args) => context.applyResolvedPdfMetadata(...args),
    onBookmarksResolved: (...args) => context.applyResolvedPdfBookmarks(...args),
    onPageChange: (pageNumber) => {
      context.rememberReadingPage(pageNumber);
      context.comments?.onViewerPageChange(pageNumber);
    },
    onPinSelect: (...args) => context.comments?.onViewerPinSelect(...args),
    onHighlightSelection: (...args) => context.createPaperHighlight?.(...args),
    onDeleteHighlight: (...args) => context.deletePaperHighlight?.(...args),
    onSelectionComment: (...args) => context.createPaperTextComment?.(...args),
    onSelectionSearch: (...args) => context.searchSelectedTextInPapers?.(...args),
    onSelectionAsk: (...args) => context.askAgentAboutSelection?.(...args),
    getContextActions: () => contextActions?.list('paper-selection') || [],
    onContextAction: (key, selection) => contextActions?.invoke(key, { kind: 'paper-selection', ...selection })
      || Promise.resolve({ ok: false, error: 'Plugin context actions are unavailable.' }),
    onExternalLink: openPdfExternalWebsite,
    onClose: (...args) => {
      context.comments?.onViewerClose(...args);
      context.onActivePaperChanged?.(null);
    }
  });

  context.paperViewer = paperViewer;

  const comments = createPapersCommentController(context);
  context.comments = comments;

  const actions = createPapersActions(context);
  context.actions = actions;

  const library = createPapersLibraryController(context);
  context.library = library;

  const { maybeDiscoverStoredPapers, markStale: markStoredPapersStale } = createStoredPaperDiscovery({
    state,
    elements,
    windowRef,
    library,
    comments,
    mergeDiscoveredJournalClubs,
    mergeDiscoveredPapers,
    persist
  });


  context.renderLibrarySidebar = (...args) => library.renderLibrarySidebar(...args);
  context.renderCommentSidebar = (...args) => comments.renderCommentSidebar(...args);
  context.renderSummarySection = (...args) => comments.renderSummarySection(...args);
  context.syncViewerHighlights = () => {
    const activePaper = context.getActivePaper?.() || null;
    paperViewer.setHighlights(activePaper ? ensurePaperHighlights(activePaper) : []);
  };
  context.createPaperHighlight = ({ pageNumber, text, boxes, pageWidth, pageHeight, kind = 'highlight', commentId = '' } = {}) => {
    const activePaper = context.getActivePaper?.() || null;
    const normalizedText = String(text || '').trim();
    const normalizedPageNumber = Math.max(1, Math.round(Number(pageNumber) || 1));
    const normalizedBoxes = normalizeHighlightBoxes(boxes);
    const normalizedPageWidth = normalizePageDimension(pageWidth);
    const normalizedPageHeight = normalizePageDimension(pageHeight);
    const normalizedKind = String(kind || '').trim().toLowerCase() === 'underline' ? 'underline' : 'highlight';
    const normalizedCommentId = String(commentId || '').trim();
    const quadPoints = boxesToPdfQuadPoints(normalizedBoxes, {
      pageWidth: normalizedPageWidth,
      pageHeight: normalizedPageHeight
    });

    if (!activePaper || !normalizedText || !normalizedBoxes.length) {
      return false;
    }

    const now = new Date().toISOString();
    const highlightRecord = {
      id: createId(),
      pageNumber: normalizedPageNumber,
      text: normalizedText,
      kind: normalizedKind,
      boxes: normalizedBoxes,
      createdAt: now,
      updatedAt: now
    };
    if (normalizedCommentId) {
      highlightRecord.commentId = normalizedCommentId;
    }
    if (normalizedPageWidth && normalizedPageHeight && quadPoints.length) {
      highlightRecord.pageWidth = normalizedPageWidth;
      highlightRecord.pageHeight = normalizedPageHeight;
      highlightRecord.quadPoints = quadPoints;
    }
    ensurePaperHighlights(activePaper).push(highlightRecord);
    activePaper.updatedAt = now;
    persist();
    context.syncViewerHighlights();
    context.renderLibrarySidebar?.(libraryState.selectedFolderKey);
    return true;
  };
  context.deletePaperHighlight = ({ paperId, highlightId } = {}) => {
    const activePaper = context.getActivePaper?.() || null;
    if (!activePaper || activePaper.id !== paperId || !highlightId) {
      return false;
    }
    const highlights = ensurePaperHighlights(activePaper);
    const highlight = highlights.find((item) => item.id === highlightId);
    if (!highlight) {
      return false;
    }
    activePaper.highlights = highlights.filter((item) => item.id !== highlightId);
    // The note and its text anchor form one annotation and one undo step.
    activePaper.comments = (activePaper.comments || []).filter((comment) => (
      comment.highlightId !== highlightId && (!highlight.commentId || comment.id !== highlight.commentId)
    ));
    if (!activePaper.comments.some((comment) => comment.id === commentState.selectedCommentId)) {
      commentState.selectedCommentId = '';
    }
    activePaper.updatedAt = new Date().toISOString();
    persist();
    context.comments?.syncViewerComments?.();
    context.renderLibrarySidebar?.(libraryState.selectedFolderKey);
    return true;
  };
  context.createPaperTextComment = ({ pageNumber, text, boxes, pageWidth, pageHeight, commentText } = {}) => {
    const activePaper = context.getActivePaper?.() || null;
    const normalizedCommentText = String(commentText || '').trim();
    const normalizedSelectedText = String(text || '').trim();
    const normalizedPageNumber = Math.max(1, Math.round(Number(pageNumber) || 1));
    const normalizedBoxes = normalizeHighlightBoxes(boxes);
    const normalizedPageWidth = normalizePageDimension(pageWidth);
    const normalizedPageHeight = normalizePageDimension(pageHeight);
    const quadPoints = boxesToPdfQuadPoints(normalizedBoxes, {
      pageWidth: normalizedPageWidth,
      pageHeight: normalizedPageHeight
    });

    if (!activePaper || !normalizedCommentText || !normalizedSelectedText || !normalizedBoxes.length) {
      return false;
    }

    const now = new Date().toISOString();
    const commentId = createId();
    const highlightId = createId();
    const commentRecord = {
      id: commentId,
      pageNumber: normalizedPageNumber,
      highlightId,
      text: normalizedCommentText,
      selectedText: normalizedSelectedText,
      author: String(
        state.settings?.personalInfo?.name
        || state.settings?.personalInfo?.hikariEmail
        || 'Local user'
      ).trim() || 'Local user',
      createdAt: now,
      updatedAt: now
    };
    const highlightRecord = {
      id: highlightId,
      pageNumber: normalizedPageNumber,
      text: normalizedSelectedText,
      kind: 'highlight',
      commentId,
      boxes: normalizedBoxes,
      createdAt: now,
      updatedAt: now
    };
    if (normalizedPageWidth && normalizedPageHeight && quadPoints.length) {
      highlightRecord.pageWidth = normalizedPageWidth;
      highlightRecord.pageHeight = normalizedPageHeight;
      highlightRecord.quadPoints = quadPoints;
    }

    ensurePaperHighlights(activePaper).push(highlightRecord);
    if (!Array.isArray(activePaper.comments)) {
      activePaper.comments = [];
    }
    activePaper.comments.push(commentRecord);
    activePaper.updatedAt = now;
    persist();
    context.comments?.syncViewerComments?.();
    context.renderLibrarySidebar?.(libraryState.selectedFolderKey);
    return true;
  };
  context.renderCommentPanelState = () => {
    const collapsed = Boolean(uiState.commentsCollapsed);
    const briefOpen = !collapsed && uiState.contextPanel === 'brief';
    const detailsOpen = !collapsed && uiState.contextPanel === 'details';
    const outlineOpen = !collapsed && (uiState.contextPanel || 'outline') === 'outline';
    elements.papersLayout?.classList?.toggle('is-comments-collapsed', collapsed);
    elements.papersRightColumn?.classList?.toggle('is-collapsed', collapsed);
    if (elements.paperCommentSidebar) {
      elements.paperCommentSidebar.hidden = !outlineOpen;
    }
    if (elements.paperCommentToggleBtn) {
      const label = outlineOpen ? 'panel.closeOutline' : 'panel.openOutline';
      elements.paperCommentToggleBtn.classList?.toggle('is-collapsed', !outlineOpen);
      elements.paperCommentToggleBtn.setAttribute?.('aria-expanded', String(outlineOpen));
      setPaperAttribute(elements.paperCommentToggleBtn, 'aria-label', label);
      setPaperAttribute(elements.paperCommentToggleBtn, 'title', label);
    }
    if (elements.paperDetailsSidebar) elements.paperDetailsSidebar.hidden = !detailsOpen;
    if (elements.paperDetailsToggleBtn) {
      const label = detailsOpen ? 'panel.closeDetails' : 'panel.openDetails';
      elements.paperDetailsToggleBtn.setAttribute('aria-expanded', String(detailsOpen));
      setPaperAttribute(elements.paperDetailsToggleBtn, 'aria-label', label);
      setPaperAttribute(elements.paperDetailsToggleBtn, 'title', label);
    }
    if (detailsOpen) context.renderSummarySection();
    if (elements.paperResearchBrief) elements.paperResearchBrief.hidden = !briefOpen;
    if (elements.paperBriefToggleBtn) {
      const label = briefOpen ? 'panel.closeBrief' : 'panel.openBrief';
      elements.paperBriefToggleBtn.setAttribute('aria-expanded', String(briefOpen));
      setPaperAttribute(elements.paperBriefToggleBtn, 'aria-label', label);
      setPaperAttribute(elements.paperBriefToggleBtn, 'title', label);
    }
    context.renderResearchBrief?.();
    context.syncWorkspaceControls?.();
  };
  context.render = () => {
    context.renderCommentPanelState();
    library.renderLibrarySidebar();
    comments.syncViewerComments();
    comments.renderCommentSidebar();
    library.schedulePapersEdgeBleedSync();
    void maybeDiscoverStoredPapers();
  };

  context.renderResearchBrief = createPaperResearchBrief(context).render;
  createPapersWorkspaceControls(context);

  elements.paperViewerPrintBtn?.addEventListener('click', async () => {
    const activePaper = context.getActivePaper?.() || null;
    if (!activePaper) {
      return;
    }
    try {
      const bytes = await actions.resolvePaperPdfBytes(activePaper);
      if (!bytes) {
        return;
      }
      printPdfBytes(bytes, { title: getPaperDisplayTitle(activePaper) || 'Paper' });
    } catch (error) {
      paperNotice(paperFailure(error, 'notice.printFailed'), { type: 'error' });
    }
  });

  elements.paperViewerSaveFormBtn?.addEventListener('click', async () => {
    const activePaper = context.getActivePaper?.() || null;
    if (!activePaper) {
      return;
    }
    await actions.saveFilledPaperPdf(activePaper);
  });

  bindFileDropTarget({
    target: elements.paperViewerShell?.closest?.('.left-rail-template__main') || elements.paperViewerShell,
    caption: () => shellText('fileDrop.caption.paperOpen'),
    accept: elements.paperPdfInput?.getAttribute?.('accept') || 'application/pdf,.pdf',
    multiple: false,
    onFiles: async (files) => {
      await actions.uploadAndViewPaperFile(files[0]);
    },
    onRejected: () => {
      paperNotice(paperUi('notice.dropOne'), { type: 'error' });
    },
    onError: (error) => {
      paperNotice(paperFailure(error, 'notice.dropOpenFailed'), { type: 'error' });
    }
  });

  bindPaperFinder({
    document: documentRef, state, searchWithAgent, openPdfExternalWebsite,
    openPaper: id => paperViewer.isPaperOpen(id) || actions.viewPaperPdf(id)
  });
  actions.bindEvents();
  comments.bindEvents();
  library.bindEvents();
  library.observeViewActivation();
  context.renderCommentPanelState();

  const getAgentChatContext = createPaperAgentChatContextGetter({
    state,
    getActivePaperId: () => paperViewer.getActivePaperId()
  });

  // For other modules (Home, project Paper Finder): open a PDF saved under the
  // storage root. The caller shows the Papers view first, which starts the scan
  // that adds a newly saved file; a miss forces one more scan before giving up.
  async function openStoredPaper({ filePath = '', relativePath = '' } = {}) {
    const wantedRelative = String(relativePath || '').trim().replace(/\\/g, '/').toLowerCase();
    const wantedPath = String(filePath || '').trim();
    const findPaper = () => (state.papers || []).find((paper) => (
      (wantedRelative && String(paper?.storedRelativePath || '').replace(/\\/g, '/').toLowerCase() === wantedRelative)
      || (wantedPath && resolveStoredPaperPath(paper, state.settings?.storagePath) === wantedPath)
    ));
    let paper = findPaper();
    if (!paper) {
      await maybeDiscoverStoredPapers({ force: true, metadataOnly: true });
      paper = findPaper();
    }
    if (!paper) {
      paperNotice(paperUi('notice.notInLibrary'), { type: 'error' });
      return false;
    }
    // Reopening would reread the file and reset the reader's zoom.
    if (paperViewer.isPaperOpen(paper.id)) return true;
    return await actions.viewPaperPdf(paper.id) === true;
  }

  return {
    getAgentChatContext,
    getActivePaperId: () => paperViewer.getActivePaperId(),
    openStoredPaper,
    openPaperCitation: createPaperCitationNavigator({ state, api: windowRef?.hikariApi, openStoredPaper, paperViewer }),
    // Main saved a PDF under the storage root: rescan now if Papers is open,
    // otherwise on the next visit, regardless of the scan throttle.
    handleStoredPaperSaved() {
      markStoredPapersStale();
      void maybeDiscoverStoredPapers();
    },
    startPaperScreenshotSelection: () => paperViewer.startPaperScreenshotSelection?.(),
    render: context.render,
    renderLinkTargets: library.renderLinkTargets
  };
}

export { normalizePaperSummary };

export {
  normalizePaperSelectionSearchText,
  collectPaperDatabaseSearchValues,
  searchPaperDatabaseForSelectedText
} from './management/paper-search-text.js';
