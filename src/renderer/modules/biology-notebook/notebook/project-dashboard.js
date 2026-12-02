import { createPresentation } from "../../../lib/i18n/presentation.js";
import "../localization.js";
const i18nUi = createPresentation("notebook");
import { setNotebookText } from '../localization.js';
import { renderMarkdown } from '../../../lib/markdown.js';
import {
  matchesNotebookType,
  resolveEntryProject,
  resolveEntryProtocol
} from '../entry/entry-helpers.js';

// Project lookups shared across the notebook view, plus the project-dashboard
// description field and the page-starter's project chip.
function createNotebookProjectDashboard({
  state,
  persist,
  onProjectsChanged,
  notebookType,
  notebookPageStarter,
  notebookPageStarterProject,
  notebookProjectSelect,
  notebookProtocolSearchInput,
  safeText = (value) => String(value ?? '')
} = {}) {
  function matchesType(entry) {
    return matchesNotebookType(entry, notebookType);
  }

  function getEntryProject(entry) {
    return resolveEntryProject(entry, state.projects);
  }

  function getEntryProtocol(entry) {
    return resolveEntryProtocol(entry, state.protocols);
  }

  function findSelectedProject() {
    return state.projects.find((item) => item.id === notebookProjectSelect.value) || null;
  }

  function syncPageStarterProject() {
    const project = findSelectedProject();
    if (notebookPageStarterProject) {
      if (project?.name) {
        notebookPageStarterProject.removeAttribute?.('data-i18n');
        notebookPageStarterProject.removeAttribute?.('data-i18n-params');
        i18nUi.setText(notebookPageStarterProject, project.name);
      } else setNotebookText(notebookPageStarterProject, 'project.chooseFolder');
    }
    if (notebookPageStarter) {
      notebookPageStarter.dataset.projectId = project?.id || '';
    }
    if (notebookProtocolSearchInput) {
      notebookProtocolSearchInput.disabled = !project;
    }
  }

  function setPageStarterVisible() {
    if (notebookPageStarter) {
      notebookPageStarter.hidden = true;
    }
  }

  function findDashboardProject(projectId, projectName = '') {
    const cleanProjectId = String(projectId || '').trim();
    if (cleanProjectId) {
      const project = state.projects.find((item) => String(item?.id || '') === cleanProjectId);
      if (project) {
        return project;
      }
    }
    const cleanProjectName = String(projectName || '').trim().toLowerCase();
    if (!cleanProjectName) {
      return null;
    }
    return state.projects.find((item) => String(item?.name || '').trim().toLowerCase() === cleanProjectName) || null;
  }

  function findProjectDescriptionInputTarget(event) {
    const target = event?.target;
    if (!target) {
      return null;
    }
    return target?.closest?.('[data-project-description]')
      || (target?.dataset?.projectDescription ? target : null);
  }

  function updateProjectDescription(projectId, description) {
    const project = findDashboardProject(projectId);
    if (!project) {
      return;
    }
    const nextDescription = String(description || '').trim();
    if (String(project.description || '') === nextDescription) {
      return;
    }
    project.description = nextDescription;
    project.updatedAt = new Date().toISOString();
    persist();
    if (typeof onProjectsChanged === 'function') {
      onProjectsChanged();
    }
  }

  function onProjectDashboardDescriptionInput(event) {
    const input = findProjectDescriptionInputTarget(event);
    if (!input) {
      return;
    }
    updateProjectDescription(input.dataset.projectDescription, input.value);
  }

  // Description panel modes: read (rendered text + Edit), empty (one "Add a
  // description" line), edit (textarea + Done). Typing saves as before.
  function setDescriptionMode(panel, mode) {
    const input = panel.querySelector('[data-project-description]');
    const preview = panel.querySelector('[data-project-description-preview]');
    const button = panel.querySelector('[data-project-description-mode]');
    if (mode === 'read' && !String(input?.value || '').trim()) mode = 'empty';
    if (mode !== 'edit' && preview && input) {
      i18nUi.setHtml(preview, renderMarkdown(String(input.value || ''), safeText));
    }
    panel.dataset.mode = mode;
    if (button) setNotebookText(button, mode === 'edit' ? 'project.descriptionDone' : 'project.descriptionEdit');
    if (mode === 'edit') {
      input?.focus?.();
      input?.setSelectionRange?.(input.value.length, input.value.length);
    }
  }

  function onProjectDashboardDescriptionClick(event) {
    const panel = event?.target?.closest?.('[data-project-description-panel]');
    if (!panel) return;
    if (event.target.closest('[data-project-description-mode]')) {
      setDescriptionMode(panel, panel.dataset.mode === 'edit' ? 'read' : 'edit');
    } else if (event.target.closest('[data-project-description-add]')
      || (event.target.closest('[data-project-description-preview]') && !event.target.closest('a'))) {
      setDescriptionMode(panel, 'edit');
    }
  }

  function onProjectDashboardDescriptionKeydown(event) {
    if (event?.key !== 'Escape' || !findProjectDescriptionInputTarget(event)) return;
    const panel = event.target.closest('[data-project-description-panel]');
    if (panel?.dataset.mode !== 'edit') return;
    event.preventDefault();
    setDescriptionMode(panel, 'read');
  }

  return {
    onProjectDashboardDescriptionClick,
    onProjectDashboardDescriptionKeydown,
    matchesType,
    getEntryProject,
    getEntryProtocol,
    findSelectedProject,
    syncPageStarterProject,
    setPageStarterVisible,
    findDashboardProject,
    findProjectDescriptionInputTarget,
    updateProjectDescription,
    onProjectDashboardDescriptionInput
  };
}

export { createNotebookProjectDashboard };
