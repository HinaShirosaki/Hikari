import "./localization.js";
import { createPresentation } from "../../lib/i18n/presentation.js";
const i18nUi = createPresentation("home");
import { getGelAnalyses } from '../../lib/gel-records.js';
import { formatDateLocal, normalizeNotebookState } from './utils.js';
import {
  createContributionCalendar,
  formatContributionDate,
  resultTableHasContent
} from '../../lib/contribution-calendar.js';

// GitHub-style contribution heatmap covering the past 18 weeks. Aggregates
// notebook entries, completed protocol steps, file uploads, analysis notes,
// and quick logs into per-day buckets.
export function initContributionWidget({ state, safeText, elements }) {
  const { monthLabels, grid, summary, selected } = elements;
  let selectedDayKey = '';
  let visibleDays = [];

  grid.addEventListener('click', (event) => {
    const cell = event.target.closest('[data-contribution-day]');
    if (!cell || cell.disabled) {
      return;
    }
    selectedDayKey = cell.dataset.contributionDay;
    renderSelectedDay();
  });

  // Until a day is picked, the footer describes today.
  function renderSelectedDay() {
    const dayKey = selectedDayKey || formatDateLocal(new Date());
    const day = visibleDays.find((item) => item.dayKey === dayKey);
    if (selected) {
      i18nUi.setHtml(selected, day ? selectedDayMarkup(day) : '');
      i18nUi.setAttribute(selected, "title", (day ? contributionCellLabel(day) : ''));
    }
    grid.querySelectorAll('[data-contribution-day]').forEach((cell) => {
      cell.setAttribute('aria-selected', String(cell.dataset.contributionDay === day?.dayKey));
    });
  }

  function createContributionBucket() {
    return {
      notebookEntries: 0,
      completedProtocols: 0,
      dataUploads: 0,
      analysisNotes: 0,
      quickLogs: 0,
      total: 0
    };
  }

  // 18 weeks of history, one bucket per day.
  const {
    addContributionActivity,
    collectFileRecordActivity,
    buildContributionDays
  } = createContributionCalendar({ createBucket: createContributionBucket, weekCount: 18 });

  function collectNotebookContribution(dayMap) {
    (Array.isArray(state.notebookEntries) ? state.notebookEntries : []).forEach((entry) => {
      if (entry?.notebookState === 'suggested') return;
      const entryTimestamp = entry?.updatedAt || entry?.executedAt || entry?.createdAt;
      addContributionActivity(dayMap, entryTimestamp, 'notebookEntries');

      const isExecuted = normalizeNotebookState(entry?.notebookState) !== 'planned';
      if (isExecuted && (entry?.protocolId || entry?.protocolName || entry?.executedAt)) {
        addContributionActivity(dayMap, entry?.executedAt || entryTimestamp, 'completedProtocols');
      }

      const resultFileRecords = Array.isArray(entry?.resultFileRecords) ? entry.resultFileRecords : [];
      collectFileRecordActivity(dayMap, resultFileRecords, entryTimestamp);
      if (!resultFileRecords.length && Array.isArray(entry?.resultFiles) && entry.resultFiles.length) {
        addContributionActivity(dayMap, entryTimestamp, 'dataUploads', entry.resultFiles.length);
      }

      if (String(entry?.result || '').trim()) {
        addContributionActivity(dayMap, entryTimestamp, 'analysisNotes');
      }
      if (resultTableHasContent(entry)) {
        addContributionActivity(dayMap, entryTimestamp, 'analysisNotes');
      }
      if (Array.isArray(entry?.selectionInsights) && entry.selectionInsights.length) {
        addContributionActivity(dayMap, entryTimestamp, 'analysisNotes');
      }
    });
  }

  function collectWorkflowContribution(dayMap) {
    (Array.isArray(state.workflows) ? state.workflows : []).forEach((workflow) => {
      (Array.isArray(workflow?.entries) ? workflow.entries : []).forEach((entry) => {
        const stepStates = entry?.stepStates && typeof entry.stepStates === 'object' && !Array.isArray(entry.stepStates)
          ? entry.stepStates
          : {};
        Object.values(stepStates).forEach((stepState) => {
          const stepTimestamp = stepState?.updatedAt || stepState?.completedAt || workflow?.updatedAt || workflow?.createdAt;
          if (String(stepState?.status || '').trim().toLowerCase() === 'completed' || stepState?.completedAt) {
            addContributionActivity(dayMap, stepState?.completedAt || stepTimestamp, 'completedProtocols');
          }
          collectFileRecordActivity(dayMap, stepState?.resultFileRecords, stepTimestamp);
          if (
            (!Array.isArray(stepState?.resultFileRecords) || !stepState.resultFileRecords.length)
            && Array.isArray(stepState?.resultFiles)
            && stepState.resultFiles.length
          ) {
            addContributionActivity(dayMap, stepTimestamp, 'dataUploads', stepState.resultFiles.length);
          }
          if (String(stepState?.result || '').trim()) {
            addContributionActivity(dayMap, stepTimestamp, 'analysisNotes');
          }
        });
      });
    });
  }

  function collectAnalysisContribution(dayMap) {
    (Array.isArray(state.assays) ? state.assays : []).forEach((assay) => {
      const timestamp = assay?.updatedAt || assay?.createdAt;
      if (assay?.resultValues && typeof assay.resultValues === 'object' && Object.keys(assay.resultValues).length) {
        addContributionActivity(dayMap, timestamp, 'dataUploads');
      }
      if (assay?.latestAnalysis && typeof assay.latestAnalysis === 'object') {
        addContributionActivity(dayMap, assay.latestAnalysis.updatedAt || timestamp, 'analysisNotes');
      }
    });

    getGelAnalyses(state).forEach((analysis) => {
      const timestamp = analysis?.updatedAt || analysis?.createdAt;
      if (analysis?.imageName || analysis?.report || analysis?.previewImagePath || analysis?.previewImageDataUrl) {
        addContributionActivity(dayMap, timestamp, 'dataUploads');
      }
      addContributionActivity(dayMap, timestamp, 'analysisNotes');
    });
  }

  function collectQuickLogContribution(dayMap) {
    (Array.isArray(state.settings?.dashboard?.quickLogEntries) ? state.settings.dashboard.quickLogEntries : [])
      .forEach((entry) => {
        addContributionActivity(dayMap, entry?.createdAt || entry?.updatedAt, 'quickLogs');
      });
  }

  function collectContributionActivity() {
    const dayMap = new Map();
    collectNotebookContribution(dayMap);
    collectWorkflowContribution(dayMap);
    collectAnalysisContribution(dayMap);
    collectQuickLogContribution(dayMap);
    return dayMap;
  }

  function formatContributionPart(count, label) {
    const value = Number(count) || 0;
    if (!value) return null;
    const labels = {
      page: ['{count} page', '{count} pages'], protocol: ['{count} protocol', '{count} protocols'],
      upload: ['{count} upload', '{count} uploads'], note: ['{count} note', '{count} notes'],
      'quick log': ['{count} quick log', '{count} quick logs'],
      'notebook entry': ['{count} notebook entry', '{count} notebook entries'],
      'completed protocol': ['{count} completed protocol', '{count} completed protocols'],
      'data upload': ['{count} data upload', '{count} data uploads'],
      'analysis note': ['{count} analysis note', '{count} analysis notes'],
      experiment: ['{count} experiment', '{count} experiments']
    };
    return i18nUi.message(labels[label][value === 1 ? 0 : 1], { count: value });
  }

  function joinParts(parts, separator) {
    return parts.filter(Boolean).flatMap((part, index) => index ? [separator, part] : [part]);
  }

  function selectedDayMarkup(day) {
    const total = Number(day.bucket.total) || 0;
    const isToday = day.dayKey === formatDateLocal(new Date());
    const title = i18nUi.compose([
      isToday ? i18nUi.message('Today') : formatContributionDate(day.date), ' · ',
      i18nUi.message(total === 1 ? '{count} entry' : '{count} entries', { count: total })
    ]);
    const parts = [
      formatContributionPart(day.bucket.notebookEntries, 'page'),
      formatContributionPart(day.bucket.completedProtocols, 'protocol'),
      formatContributionPart(day.bucket.dataUploads, 'upload'),
      formatContributionPart(day.bucket.analysisNotes, 'note'),
      formatContributionPart(day.bucket.quickLogs, 'quick log')
    ].filter(Boolean);
    const detail = i18nUi.compose(parts.length ? joinParts(parts, ' · ')
      : [i18nUi.message(isToday ? 'nothing logged yet' : 'no activity')]);
    return `<strong>${i18nUi.render(title)}</strong> — ${i18nUi.render(detail)}`;
  }

  function contributionCellLabel(day) {
    const total = Number(day.bucket.total) || 0;
    const date = formatContributionDate(day.date);
    if (!total) return i18nUi.message('No logged activity on {date}', { date });
    const parts = [
      formatContributionPart(day.bucket.notebookEntries, 'notebook entry'),
      formatContributionPart(day.bucket.completedProtocols, 'completed protocol'),
      formatContributionPart(day.bucket.dataUploads, 'data upload'),
      formatContributionPart(day.bucket.analysisNotes, 'analysis note'),
      formatContributionPart(day.bucket.quickLogs, 'experiment')
    ];
    return i18nUi.compose([
      i18nUi.message(total === 1 ? '{count} logged activity on {date}: ' : '{count} logged activities on {date}: ', { count: total, date }),
      ...joinParts(parts, ', ')
    ]);
  }

  // One label per month, on the week holding its 1st. The partial first
  // month is labelled only when the next label leaves room for it.
  function renderContributionMonthLabels(days) {
    const weekCount = Math.ceil(days.length / 7);
    const labels = [];
    days.forEach((day, index) => {
      if (index > 0 && day.date.getDate() !== 1) {
        return;
      }
      labels.push({
        column: Math.min(Math.floor(index / 7) + 1, weekCount - 1),
        label: day.date.toLocaleDateString([], { month: 'short' })
      });
    });
    const visible = labels.filter((label, index) => !labels[index + 1] || labels[index + 1].column - label.column >= 3);
    monthLabels.style.gridTemplateColumns = `repeat(${weekCount}, var(--contribution-cell-size))`;
    i18nUi.setHtml(monthLabels, visible.map((label) => `
      <span class="home-contribution-month-label" style="grid-column: ${label.column} / span 2;">${safeText(label.label)}</span>
    `).join(''));
  }

  function renderContributionWidget(days) {
    renderContributionMonthLabels(days);
    i18nUi.setHtml(grid, days.map((day) => `
      <button
        type="button"
        class="home-contribution-cell"
        data-contribution-day="${day.dayKey}"
        data-level="${day.isFuture ? 0 : day.level}"
        role="gridcell"
        aria-selected="${day.dayKey === selectedDayKey}"
        ${day.isFuture ? 'disabled' : ''}
        ${i18nUi.attributeMessage("title", contributionCellLabel(day))}
        ${i18nUi.attributeMessage("aria-label", contributionCellLabel(day))}
      ></button>
    `).join(''));
  }

  function computeLoggingStreak(dayMap) {
    const cursor = new Date();
    cursor.setHours(0, 0, 0, 0);
    // Keep an unbroken streak visible until a full day is actually missed:
    // if today has no activity yet, count from yesterday.
    if (!((dayMap.get(formatDateLocal(cursor))?.total || 0) > 0)) {
      cursor.setDate(cursor.getDate() - 1);
    }
    let count = 0;
    while ((dayMap.get(formatDateLocal(cursor))?.total || 0) > 0) {
      count += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return count;
  }

  function render() {
    const dayMap = collectContributionActivity();
    const days = buildContributionDays(dayMap);
    visibleDays = days;
    renderContributionWidget(days);
    renderSelectedDay();
    if (summary) {
      const total = days.reduce((sum, day) => sum + (Number(day.bucket.total) || 0), 0);
      const week = days.slice(-7).reduce((sum, day) => sum + (Number(day.bucket.total) || 0), 0);
      const streak = computeLoggingStreak(dayMap);
      i18nUi.setHtml(summary, `<strong>${total}</strong> ${i18nUi.render((total === 1 ? i18nUi.message("entry") : i18nUi.message("entries")))}`
        + ` · <strong>${week}</strong> ${i18nUi.html("this week")}`
        + (streak ? ` · <strong>${streak}</strong>${i18nUi.html("-day streak")}` : ''));
    }
  }

  return {
    render,
    handleEscape: () => false
  };
}
