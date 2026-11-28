import { createPresentation } from "../../../lib/i18n/presentation.js";
import "../localization.js";
const i18nUi = createPresentation("notebook");
import { showTransientNotice } from '../../../lib/notify.js';
import { asArray, ensureObject } from '../../../lib/normalize.js';
import { escapeHtml } from '../../../lib/html.js';
import { setNotebookText } from '../localization.js';

function cleanText(value) {
  return String(value || '').trim();
}

function localTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function timeValueFromDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function taskConfig(task = {}) {
  return ensureObject(ensureObject(ensureObject(task).metadata).paper_finding);
}

function formatNextRun(task = {}) {
  if (task.enabled === false) {
    return 'Paused';
  }
  const raw = cleanText(task.next_run_at || task.nextRunAt);
  if (!raw) {
    return 'Not scheduled';
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return 'Scheduled';
  }
  const timezone = cleanText(ensureObject(task.schedule).timezone);
  return `Next: ${parsed.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    ...(timezone ? { timeZone: timezone, timeZoneName: 'short' } : {})
  })}`;
}

function paperCountFromRun(result = {}) {
  const run = ensureObject(result.run);
  const structured = ensureObject(run.result || ensureObject(result.task).last_run?.result);
  return asArray(structured.papers).length;
}

function taskRunResult(task = {}) {
  return ensureObject(ensureObject(task).last_run?.result);
}

function safeHttpUrl(value) {
  const raw = cleanText(value);
  return /^https?:\/\//i.test(raw) ? raw : '';
}

function renderPaperCard(paper = {}) {
  const source = ensureObject(paper);
  const title = escapeHtml(source.title) || 'Untitled paper';
  const url = safeHttpUrl(source.url);
  const heading = url
    ? `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer noopener">${title}</a>`
    : title;
  const metaBits = [source.journal, source.published_at, source.source]
    .map(escapeHtml)
    .filter(Boolean);
  const summary = escapeHtml(source.summary);
  const reason = escapeHtml(source.relevance_reason);
  // Saved before this run (already_local) or from a card since (download_status).
  const localFile = ensureObject(source.local_file);
  const savedPath = source.already_local === true || source.download_status === 'saved'
    ? cleanText(localFile.file_path)
    : '';
  return [
    '<article class="project-paper-finder-result" data-paper-finder-result>',
    `<h4>${heading}</h4>`,
    metaBits.length
      ? `<p class="small-note project-paper-finder-result-meta">${metaBits.join(' · ')}</p>`
      : '',
    summary ? `<p class="project-paper-finder-result-summary">${summary}</p>` : '',
    reason ? `<p class="small-note project-paper-finder-result-reason">${i18nUi.html("Why:")} ${reason}</p>` : '',
    savedPath
      ? `<p class="project-paper-finder-result-saved">${i18nUi.html("Saved")}<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 6 9 17l-5-5"/></svg><button type="button" class="project-paper-finder-open" data-paper-finder-open="${escapeHtml(savedPath)}" data-paper-finder-open-relative="${escapeHtml(localFile.relative_path)}" title="Open in Papers" data-i18n-title="notebook.full.b3b7756b">${i18nUi.html("Open")}</button></p>`
      : '',
    '</article>'
  ].join('');
}

// Project dashboard card for scheduled paper finding. Schedules are main-
// process scheduled tasks (one per project, matched by project id in the task
// metadata); each run asks the agent to search the web for papers matching the
// project's requirements and returns metadata-only cards (no PDF download).
// This controller only edits the schedule and shows the last run's results.
export function createProjectPaperFinderController({
  host,
  state,
  api,
  onOpenPaper = null,
  onTaskChanged = () => {}
} = {}) {
  let activeProject = null;
  let activeTask = null;
  let loadRevision = 0;
  let busy = false;
  let scheduleTimezone = localTimeZone();

  function findElement(selector) {
    return host?.querySelector?.(selector) || null;
  }

  function elements() {
    return {
      form: findElement('[data-paper-finder-form]'),
      stateLabel: findElement('[data-paper-finder-state]'),
      frequencyValue: findElement('[data-paper-finder-frequency-value]'),
      frequencyUnit: findElement('[data-paper-finder-frequency-unit]'),
      weekdayField: findElement('[data-paper-finder-weekday-field]'),
      weekday: findElement('[data-paper-finder-weekday]'),
      monthdayField: findElement('[data-paper-finder-monthday-field]'),
      monthday: findElement('[data-paper-finder-monthday]'),
      time: findElement('[data-paper-finder-time]'),
      timezone: findElement('[data-paper-finder-timezone]'),
      requirements: findElement('[data-paper-finder-requirements]'),
      saveBtn: findElement('[data-paper-finder-save]'),
      runBtn: findElement('[data-paper-finder-run]'),
      toggleBtn: findElement('[data-paper-finder-toggle]'),
      removeBtn: findElement('[data-paper-finder-remove]'),
      status: findElement('[data-paper-finder-status]'),
      results: findElement('[data-paper-finder-results]'),
      panel: findElement('[data-paper-finder-panel]'),
      summary: findElement('[data-paper-finder-summary]'),
      expandBtn: findElement('[data-paper-finder-expand]'),
      expandLabel: findElement('[data-paper-finder-expand-label]')
    };
  }

  // The panel folds to one row: "Set up" when nothing is scheduled, otherwise
  // the saved schedule in words with Run now / Pause / Edit schedule. The
  // summary is taken from the fields right after they load a saved task, so
  // edits that were never saved do not show up in it.
  let savedScheduleSummary = null;

  function describeSchedule(controls) {
    const count = Math.max(1, Number(controls.frequencyValue?.value) || 1);
    const unit = controls.frequencyUnit?.value || 'week';
    const [hours, minutes] = String(controls.time?.value || '09:00').split(':').map(Number);
    const time = new Date(2000, 0, 1, hours || 0, minutes || 0).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const weekday = String(controls.weekday?.selectedOptions?.[0]?.textContent || '').trim();
    const day = String(controls.monthday?.value || '1');
    const key = unit === 'day' ? 'day' : unit === 'month' ? 'month' : 'week';
    return { key: `paperFinder.summary.${key}${count > 1 ? 's' : ''}`, params: { count, time, weekday, day } };
  }

  function syncFoldedRow() {
    const controls = elements();
    if (!controls.panel) return;
    const collapsed = controls.panel.dataset.collapsed !== 'false';
    const hasTask = Boolean(activeTask?.id);
    if (controls.summary) {
      if (hasTask && savedScheduleSummary) setNotebookText(controls.summary, savedScheduleSummary.key, savedScheduleSummary.params);
      else setNotebookText(controls.summary, 'paperFinder.hint');
    }
    if (controls.expandBtn) {
      controls.expandBtn.setAttribute('aria-expanded', String(!collapsed));
      controls.expandBtn.classList.toggle('primary-btn', collapsed && !hasTask);
      controls.expandBtn.classList.toggle('ghost-btn', !(collapsed && !hasTask));
    }
    if (controls.expandLabel) {
      setNotebookText(controls.expandLabel, !collapsed ? 'paperFinder.close' : hasTask ? 'paperFinder.editSchedule' : 'paperFinder.setUp');
    }
  }

  function setCollapsed(collapsed) {
    const controls = elements();
    if (!controls.panel) return;
    controls.panel.dataset.collapsed = String(collapsed);
    syncFoldedRow();
    if (!collapsed) controls.requirements?.focus?.();
  }

  function syncScheduleFields() {
    const controls = elements();
    const unit = cleanText(controls.frequencyUnit?.value) || 'week';
    if (controls.weekdayField) {
      controls.weekdayField.hidden = unit !== 'week';
    }
    if (controls.monthdayField) {
      controls.monthdayField.hidden = unit !== 'month';
    }
    if (controls.frequencyValue) {
      controls.frequencyValue.max = String({ day: 365, week: 52, month: 12 }[unit] || 1);
    }
    if (controls.timezone) {
      const localZone = localTimeZone();
      i18nUi.setText(controls.timezone, (scheduleTimezone === localZone ? i18nUi.message("Local time · {p0}", { p0: localZone }) : i18nUi.message("Time zone · {p0}", { p0: scheduleTimezone })));
    }
  }

  function renderResults(task = activeTask) {
    const container = elements().results;
    if (!container) {
      return;
    }
    const result = taskRunResult(task);
    const papers = asArray(result.papers);
    if (!papers.length) {
      i18nUi.setHtml(container, '');
      container.hidden = true;
      return;
    }
    const runSummary = escapeHtml(result.summary)
      || `Found ${papers.length} paper${papers.length === 1 ? '' : 's'}.`;
    i18nUi.setHtml(container, [
      `<p class="small-note project-paper-finder-results-head">${runSummary}</p>`,
      ...papers.map(renderPaperCard)
    ].join(''));
    container.hidden = false;
  }

  function setStatus(message = '', { error = false } = {}) {
    if (error && message) {
      showTransientNotice(message, { type: 'error' });
    }
    const status = elements().status;
    if (!status) {
      return;
    }
    i18nUi.setOwnedText(status, cleanText(message));
    status.classList?.toggle?.('is-error', Boolean(error));
  }

  function setBusy(nextBusy) {
    busy = Boolean(nextBusy);
    const controls = elements();
    [controls.saveBtn, controls.runBtn, controls.toggleBtn, controls.removeBtn]
      .filter(Boolean)
      .forEach((button) => {
        button.disabled = busy;
      });
  }

  function syncTask(task = null) {
    activeTask = task && typeof task === 'object' ? task : null;
    const controls = elements();
    const hasTask = Boolean(activeTask?.id);
    if (controls.form) {
      controls.form.dataset.taskId = hasTask ? activeTask.id : '';
    }
    if (controls.stateLabel) {
      i18nUi.setText(controls.stateLabel, (hasTask ? formatNextRun(activeTask) : i18nUi.message("Not scheduled")));
      controls.stateLabel.dataset.state = !hasTask ? 'none' : activeTask.enabled === false ? 'paused' : 'active';
    }
    if (controls.saveBtn) {
      i18nUi.setText(controls.saveBtn, (hasTask ? i18nUi.message("Save schedule") : i18nUi.message("Schedule")));
    }
    [controls.runBtn, controls.toggleBtn, controls.removeBtn].filter(Boolean).forEach((button) => {
      button.hidden = !hasTask;
    });
    if (controls.toggleBtn && hasTask) {
      i18nUi.setText(controls.toggleBtn, (activeTask.enabled === false ? i18nUi.message("Resume") : i18nUi.message("Pause")));
    }
    syncFoldedRow();
  }

  function hydrateFields(task = null) {
    const controls = elements();
    const config = taskConfig(task);
    const schedule = ensureObject(task?.schedule);
    const referenceDate = new Date(schedule.anchor_at || task?.next_run_at || '');
    const hasReferenceDate = !Number.isNaN(referenceDate.getTime());
    const frequencyUnit = cleanText(schedule.interval_unit || config.frequency_unit) || 'week';
    if (controls.frequencyValue) {
      controls.frequencyValue.value = String(Number(schedule.interval_value || config.frequency_value) || 1);
    }
    if (controls.frequencyUnit) {
      controls.frequencyUnit.value = frequencyUnit;
    }
    if (controls.weekday) {
      controls.weekday.value = String(
        Number(schedule.day_of_week ?? config.schedule_day_of_week ?? (hasReferenceDate ? referenceDate.getDay() : 1))
      );
    }
    if (controls.monthday) {
      controls.monthday.value = String(
        Number(schedule.day_of_month ?? config.schedule_day_of_month ?? (hasReferenceDate ? referenceDate.getDate() : 1))
      );
    }
    if (controls.time) {
      controls.time.value = cleanText(schedule.time_of_day || config.schedule_time)
        || (hasReferenceDate ? timeValueFromDate(referenceDate) : '')
        || '09:00';
    }
    scheduleTimezone = cleanText(schedule.timezone || config.schedule_timezone) || localTimeZone();
    if (controls.requirements) {
      controls.requirements.value = cleanText(config.requirements);
    }
    syncScheduleFields();
    savedScheduleSummary = task ? describeSchedule(controls) : null;
    syncFoldedRow();
  }

  function taskMatchesProject(task, project) {
    const config = taskConfig(task);
    const taskProject = ensureObject(task.project);
    return Boolean(
      cleanText(project?.id)
      && cleanText(project?.id) === cleanText(taskProject.id || config.project_id)
    );
  }

  // loadRevision guards against a slow task list for a project the user has
  // already navigated away from.
  async function load(project) {
    activeProject = project && typeof project === 'object' ? project : null;
    activeTask = null;
    const revision = ++loadRevision;
    syncTask(null);
    hydrateFields(null);
    renderResults(null);
    setStatus('');
    if (!activeProject || !host) {
      return null;
    }
    if (typeof api?.listPaperFindingTasks !== 'function') {
      setStatus(i18nUi.text("Scheduled paper finding is unavailable in this build."), { error: true });
      const controls = elements();
      if (controls.saveBtn) {
        controls.saveBtn.disabled = true;
      }
      return null;
    }

    setStatus(i18nUi.text("Loading schedule..."));
    try {
      const response = await api.listPaperFindingTasks();
      if (revision !== loadRevision || cleanText(activeProject?.id) !== cleanText(project?.id)) {
        return null;
      }
      if (response?.ok !== true) {
        setStatus((((((response?.error || i18nUi.text("Could not load the paper-finding schedule.")))))), { error: true });
        return null;
      }
      const task = asArray(response.tasks).find((entry) => taskMatchesProject(entry, project)) || null;
      syncTask(task);
      hydrateFields(task);
      renderResults(task);
      setStatus('');
      return task;
    } catch (error) {
      if (revision === loadRevision) {
        setStatus((((((error?.message || i18nUi.text("Could not load the paper-finding schedule.")))))), { error: true });
      }
      return null;
    }
  }

  function buildInput() {
    const controls = elements();
    const settings = ensureObject(state?.settings);
    const llm = ensureObject(settings.llm);
    return {
      project: {
        id: cleanText(activeProject?.id),
        name: cleanText(activeProject?.name),
        description: cleanText(activeProject?.description),
        storage_path: cleanText(settings.storagePath),
        data_file_path: cleanText(state?.data_file_path || state?.dataFilePath)
      },
      requirements: cleanText(controls.requirements?.value),
      frequency: {
        value: Number(controls.frequencyValue?.value) || 1,
        unit: cleanText(controls.frequencyUnit?.value) || 'week'
      },
      timing: {
        time_of_day: cleanText(controls.time?.value) || '09:00',
        timezone: scheduleTimezone,
        day_of_week: Number(controls.weekday?.value ?? 1),
        day_of_month: Number(controls.monthday?.value ?? 1)
      },
      preferred_journals: asArray(settings.preferredJournals),
      enabled: true,
      execution: {
        model: cleanText(llm.model),
        reasoning_effort: cleanText(llm.reasoningEffort) || 'medium',
        enable_web_search: true,
        timeout_ms: 900_000
      }
    };
  }

  async function save(event) {
    event?.preventDefault?.();
    if (busy || !activeProject) {
      return null;
    }
    const saveSchedule = api?.schedulePaperFinding;
    if (typeof saveSchedule !== 'function') {
      setStatus(i18nUi.text("Scheduled paper finding is unavailable in this build."), { error: true });
      return null;
    }
    setBusy(true);
    setStatus((((((activeTask ? i18nUi.text("Saving schedule...") : i18nUi.text("Creating schedule...")))))));
    try {
      const response = await saveSchedule(buildInput());
      if (response?.ok !== true || !response.task) {
        setStatus((((((response?.error || i18nUi.text("Could not save the paper-finding schedule.")))))), { error: true });
        return null;
      }
      syncTask(response.task);
      hydrateFields(response.task);
      setCollapsed(true);
      setStatus(i18nUi.text("Schedule saved. Results will remain metadata-only."));
      onTaskChanged(response.task);
      return response.task;
    } catch (error) {
      setStatus((((((error?.message || i18nUi.text("Could not save the paper-finding schedule.")))))), { error: true });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function runNow() {
    if (busy || !activeTask?.id || typeof api?.runPaperFindingTask !== 'function') {
      return null;
    }
    setBusy(true);
    setStatus(i18nUi.text("Finding papers..."));
    try {
      const response = await api.runPaperFindingTask(activeTask.id);
      if (response?.ok !== true) {
        setStatus((((((response?.error || i18nUi.text("Paper finding failed.")))))), { error: true });
        return null;
      }
      if (response.task) {
        syncTask(response.task);
      }
      renderResults(response.task || activeTask);
      const paperCount = paperCountFromRun(response);
      setStatus(
        (((((paperCount ? i18nUi.text((paperCount === 1 ? "Found {p0} paper card as metadata." : "Found {p0} paper cards as metadata."), { p0: paperCount }) : i18nUi.text("Paper finding completed with no matching cards."))))))
      );
      onTaskChanged(response.task || activeTask);
      return response;
    } catch (error) {
      setStatus((((((error?.message || i18nUi.text("Paper finding failed.")))))), { error: true });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled() {
    if (busy || !activeTask?.id || typeof api?.updateScheduledTask !== 'function') {
      return null;
    }
    const nextEnabled = activeTask.enabled === false;
    setBusy(true);
    setStatus((((((nextEnabled ? i18nUi.text("Resuming schedule...") : i18nUi.text("Pausing schedule...")))))));
    try {
      const response = await api.updateScheduledTask(activeTask.id, { enabled: nextEnabled });
      if (response?.ok !== true || !response.task) {
        setStatus((((((response?.error || i18nUi.text("Could not update the schedule.")))))), { error: true });
        return null;
      }
      syncTask(response.task);
      setStatus((((((nextEnabled ? i18nUi.text("Paper finding resumed.") : i18nUi.text("Paper finding paused.")))))));
      onTaskChanged(response.task);
      return response.task;
    } catch (error) {
      setStatus((((((error?.message || i18nUi.text("Could not update the schedule.")))))), { error: true });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (busy || !activeTask?.id || typeof api?.deletePaperFindingTask !== 'function') {
      return null;
    }
    setBusy(true);
    setStatus(i18nUi.text("Removing schedule..."));
    try {
      const response = await api.deletePaperFindingTask(activeTask.id);
      if (response?.ok !== true) {
        setStatus((((((response?.error || i18nUi.text("Could not remove the schedule.")))))), { error: true });
        return null;
      }
      syncTask(null);
      hydrateFields(null);
      renderResults(null);
      setStatus(i18nUi.text("Paper-finding schedule removed."));
      onTaskChanged(null);
      return response;
    } catch (error) {
      setStatus((((((error?.message || i18nUi.text("Could not remove the schedule.")))))), { error: true });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function openSavedPaper(filePath, relativePath = '') {
    if (!cleanText(filePath) || typeof onOpenPaper !== 'function') {
      return;
    }
    try {
      await onOpenPaper({ filePath, relativePath: cleanText(relativePath) });
    } catch (error) {
      showTransientNotice((((((error?.message || i18nUi.message("Could not open the saved PDF.")))))), { type: 'error' });
    }
  }

  function onHostSubmit(event) {
    const form = event?.target?.closest?.('[data-paper-finder-form]')
      || (event?.target?.dataset?.paperFinderForm !== undefined ? event.target : null);
    if (form) {
      void save(event);
    }
  }

  function onHostClick(event) {
    const target = event?.target;
    if (target?.closest?.('[data-paper-finder-expand]')) {
      setCollapsed(elements().panel?.dataset.collapsed === 'false');
    } else if (target?.closest?.('[data-paper-finder-run]') || target?.dataset?.paperFinderRun !== undefined) {
      void runNow();
    } else if (target?.closest?.('[data-paper-finder-toggle]') || target?.dataset?.paperFinderToggle !== undefined) {
      void toggleEnabled();
    } else if (target?.closest?.('[data-paper-finder-remove]') || target?.dataset?.paperFinderRemove !== undefined) {
      void remove();
    } else if (target?.closest?.('[data-paper-finder-open]')) {
      const openBtn = target.closest('[data-paper-finder-open]');
      void openSavedPaper(openBtn.dataset.paperFinderOpen, openBtn.dataset.paperFinderOpenRelative);
    }
  }

  function onHostChange(event) {
    if (
      event?.target?.matches?.('[data-paper-finder-frequency-unit]')
      || event?.target?.dataset?.paperFinderFrequencyUnit !== undefined
    ) {
      syncScheduleFields();
    }
  }

  host?.addEventListener?.('submit', onHostSubmit);
  host?.addEventListener?.('click', onHostClick);
  host?.addEventListener?.('change', onHostChange);

  return {
    getActiveTask: () => activeTask,
    load,
    remove,
    runNow,
    setCollapsed,
    save,
    syncScheduleFields,
    syncTask,
    toggleEnabled
  };
}
