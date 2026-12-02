import { createPresentation } from "../../../lib/i18n/presentation.js";
import "../localization.js";
const i18nUi = createPresentation("notebook");
import { notebookMessage } from '../localization.js';
import {
  matchesNotebookType,
  normalizeNotebookState,
  resolveEntryCollectionName,
  resolveEntryExperimentName
} from './entry-helpers.js';
import {
  attachRailHoverCard,
  createFolderTreeState,
  renderFolderTreeLeaf,
  renderFolderTreeNode
} from '../../../lib/folder-tree.js';

export function createEntryListRenderer({
  listEl,
  notebookType,
  safeText,
  getNotebookEntries,
  getProjects,
  getWorkflows = () => [],
  getSearchQuery = () => '',
  getEditingEntryId,
  getActiveProjectDashboardId = () => ''
} = {}) {
  const folderTree = createFolderTreeState({ defaultExpanded: true });
  let searchQuery = '';
  let searchFolderTree = null;
  const hidePreview = attachRailHoverCard(listEl, {
    rowSelector: '[data-notebook-entry-id]',
    getText: (row, clippedName) => [clippedName, row.dataset.suggestionReason].filter(Boolean).join('\n\n')
  });

  function matchesType(entry) {
    return matchesNotebookType(entry, notebookType);
  }

  function buildEntryButtonHtml(entry) {
    const isActive = entry.id === getEditingEntryId();
    const stateKey = `state.${normalizeNotebookState(entry?.notebookState)}`;
    const stateClass = ` is-${normalizeNotebookState(entry?.notebookState)}`;
    const reason = normalizeNotebookState(entry?.notebookState) === 'suggested'
      ? String(entry.agentDraftMeta?.rationale || '').trim() : '';
    return renderFolderTreeLeaf({
      active: isActive,
      wrapperClass: 'biology-notebook-page-leaf',
      controlClass: `biology-notebook-page-row folder-tree-template__rail-leaf${stateClass}`,
      controlAttributes: { 'data-notebook-entry-id': entry.id, ...(reason ? { 'data-suggestion-reason': reason, 'aria-description': reason } : {}) },
      contentHtml: `
        <span class="biology-notebook-page-name folder-tree-template__leaf-label">${safeText(resolveEntryExperimentName(entry))}</span>
        <span class="biology-notebook-page-badge folder-tree-template__leaf-meta">${notebookMessage(stateKey)}</span>
      `
    });
  }

  function groupEntries(entries) {
    const projects = getProjects();
    const workflowRecords = getWorkflows();
    const workflows = Array.isArray(workflowRecords) ? workflowRecords : [];
    const workflowsById = new Map(workflows.map((workflow) => [String(workflow?.id || ''), workflow]));
    const groups = new Map();
    projects
      .slice()
      .sort((left, right) => String(left?.name || '').localeCompare(String(right?.name || '')))
      .forEach((project) => {
        groups.set(project.id, {
          groupKey: project.id,
          groupName: project.name || 'Untitled Project',
          projectId: project.id,
          groupClass: 'biology-notebook-folder--project',
          itemClass: 'biology-notebook-folder-item--project',
          entries: [],
          processes: new Map()
        });
      });
    workflows.forEach((workflow) => {
      const projectGroup = groups.get(String(workflow?.projectId || ''));
      if (!projectGroup || !workflow?.id) return;
      const key = `__process__:${workflow.id}`;
      projectGroup.processes.set(key, {
        key,
        id: workflow.id,
        name: workflow.name || 'Untitled process',
        entries: []
      });
    });
    entries.forEach((entry) => {
      const workflowId = String(entry?.workflowContext?.workflowId || '').trim();
      const workflowEntryId = String(entry?.workflowContext?.workflowEntryId || '').trim();
      const workflowName = String(entry?.workflowContext?.workflowName || '').trim();
      const isWorkflowEntry = Boolean(workflowId || workflowEntryId || workflowName);
      const groupName = resolveEntryCollectionName(entry, projects);
      const workflow = workflowsById.get(workflowId);
      const projectName = isWorkflowEntry ? entry?.projectName : groupName;
      const project = (projects.find((item) => String(item?.id || '') === String(workflow?.projectId || entry?.projectId || ''))
          || projects.find((item) => String(item?.name || '').trim().toLowerCase() === String(projectName || '').trim().toLowerCase())
          || null);
      const projectId = project?.id || '';
      if (!isWorkflowEntry && projectId && entry.cloningContext?.designId) {
        const projectGroup = groups.get(projectId);
        const key = `__cloning__:${projectId}:${entry.cloningContext.designId}`;
        if (!projectGroup.processes.has(key)) {
          projectGroup.processes.set(key, { key, id: '', cloning: true,
            name: entry.cloningContext.name || resolveEntryExperimentName(entry), entries: [] });
        }
        projectGroup.processes.get(key).entries.push(entry);
        return;
      }
      if (isWorkflowEntry && projectId) {
        const projectGroup = groups.get(projectId);
        const key = `__process__:${workflowId || `${projectId}:${workflowEntryId || workflowName || entry.id}`}`;
        if (!projectGroup.processes.has(key)) {
          projectGroup.processes.set(key, {
            key,
            id: workflow?.id || '',
            name: workflow?.name || workflowName || groupName,
            entries: []
          });
        }
        projectGroup.processes.get(key).entries.push(entry);
        return;
      }
      const groupKey = isWorkflowEntry
        ? `__workflow__:${workflowEntryId || workflowName || entry.id}`
        : (projectId || entry.projectId || `__project__:${groupName}`);
      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          groupKey,
          groupName,
          projectId,
          groupClass: isWorkflowEntry
            ? 'biology-notebook-folder--workflow'
            : 'biology-notebook-folder--project',
          itemClass: isWorkflowEntry
            ? 'biology-notebook-folder-item--workflow'
            : 'biology-notebook-folder-item--project',
          entries: [],
          processes: new Map()
        });
      }
      groups.get(groupKey).entries.push(entry);
    });
    return groups;
  }

  function renderEntries() {
    hidePreview();
    if (!listEl) {
      return;
    }
    const projects = getProjects();
    const entries = (getNotebookEntries() || [])
      .filter((entry) => matchesType(entry))
      .slice()
      .sort((left, right) => {
        const collectionCompare = resolveEntryCollectionName(left, projects)
          .localeCompare(resolveEntryCollectionName(right, projects));
        if (collectionCompare !== 0) {
          return collectionCompare;
        }
        const suggestionOrder = Number(normalizeNotebookState(right.notebookState) === 'suggested')
          - Number(normalizeNotebookState(left.notebookState) === 'suggested');
        if (suggestionOrder) return suggestionOrder;
        return new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime();
      });

    const groups = groupEntries(entries);
    const query = String(getSearchQuery() || '').trim().toLowerCase();
    if (query !== searchQuery) {
      searchQuery = query;
      searchFolderTree = query ? createFolderTreeState({ defaultExpanded: true }) : null;
    }
    const terms = query.split(/\s+/).filter(Boolean);
    const matches = (...values) => {
      const text = values.filter(Boolean).join(' ').toLowerCase();
      return terms.every((term) => text.includes(term));
    };
    const matchesEntry = (entry, ...parents) => matches(
      ...parents,
      resolveEntryExperimentName(entry),
      entry.protocolName,
      entry.protocolSnapshot?.name,
      entry.result
    );
    const visibleGroups = Array.from(groups.values()).filter((group) => {
      if (!query || matches(group.groupName)) return true;
      group.entries = group.entries.filter((entry) => matchesEntry(entry, group.groupName));
      group.processes = new Map([...group.processes].filter(([, process]) => {
        if (matches(group.groupName, process.name)) return true;
        process.entries = process.entries.filter((entry) => matchesEntry(entry, group.groupName, process.name));
        return process.entries.length > 0;
      }));
      return group.entries.length > 0 || group.processes.size > 0;
    });
    if (query && !visibleGroups.length) {
      i18nUi.setHtml(listEl, `<p class="biology-notebook-page-list-empty" role="status">${notebookMessage('rail.noMatches')}</p>`);
      return;
    }
    const activeFolderTree = searchFolderTree || folderTree;
    const activeProjectDashboardId = String(getActiveProjectDashboardId() || '');
    i18nUi.setHtml(listEl, visibleGroups.map((group) => {
      const entryButtons = group.entries.length
        ? group.entries.map((entry) => buildEntryButtonHtml(entry)).join('')
        : (!group.processes.size
          ? `<p class="biology-notebook-page-list-empty biology-notebook-page-list-empty--folder">${notebookMessage('list.noPages')}</p>`
          : '');
      const processFolders = [...group.processes.values()].map((process) => {
        if (process.cloning) process.entries.sort((a, b) => (a.cloningContext.stepIndex || 0) - (b.cloningContext.stepIndex || 0));
        const expanded = activeFolderTree.isExpanded(process.key, true);
        return renderFolderTreeNode({
          key: process.key,
          expanded,
          label: process.name,
          childrenHtml: process.entries.length
            ? process.entries.map((entry) => buildEntryButtonHtml(entry)).join('')
            : `<p class="biology-notebook-page-list-empty biology-notebook-page-list-empty--folder">${notebookMessage('list.noPages')}</p>`,
          nodeClass: `biology-notebook-folder biology-notebook-folder--process${expanded ? '' : ' is-collapsed'}`,
          rowClass: 'biology-notebook-folder-item biology-notebook-folder-item--process',
          disclosureClass: 'biology-notebook-folder-toggle',
          mainClass: 'biology-notebook-folder-name-btn',
          labelClass: 'biology-notebook-folder-name',
          glyphClass: 'biology-notebook-folder-glyph',
          childrenClass: 'biology-notebook-folder-children biology-notebook-folder-children--pages folder-tree-template__children--full-width-leaves',
          disclosureAttributes: { 'data-notebook-folder-toggle': process.key },
          mainAttributes: process.id ? { 'data-notebook-process-id': process.id } : {},
          mainHtml: process.id ? '' : `
            <div class="biology-notebook-folder-static folder-tree-template__main">
              <span class="biology-notebook-folder-glyph left-rail-folder-glyph" aria-hidden="true"></span>
              <span class="biology-notebook-folder-name folder-tree-template__label">${safeText(process.name)}</span>
            </div>
          `
        });
      }).join('');
      const isActiveProject = group.projectId && group.projectId === activeProjectDashboardId;
      const isExpanded = activeFolderTree.isExpanded(group.groupKey, true);
      const mainHtml = group.projectId ? '' : `
        <div class="biology-notebook-folder-static folder-tree-template__main">
          <span class="biology-notebook-folder-glyph left-rail-folder-glyph" aria-hidden="true"></span>
          <span class="biology-notebook-folder-name folder-tree-template__label">${safeText(group.groupName)}</span>
        </div>
      `;
      return renderFolderTreeNode({
        key: group.groupKey,
        expanded: isExpanded,
        active: Boolean(isActiveProject),
        label: group.groupName,
        childrenHtml: entryButtons + processFolders,
        nodeClass: `biology-notebook-folder ${group.groupClass}${isExpanded ? '' : ' is-collapsed'}`,
        rowClass: `biology-notebook-folder-item ${group.itemClass}`,
        disclosureClass: 'biology-notebook-folder-toggle',
        mainClass: 'biology-notebook-folder-name-btn',
        labelClass: 'biology-notebook-folder-name',
        glyphClass: 'biology-notebook-folder-glyph',
        childrenClass: 'biology-notebook-folder-children biology-notebook-folder-children--pages folder-tree-template__children--full-width-leaves',
        disclosureAttributes: { 'data-notebook-folder-toggle': group.groupKey },
        mainAttributes: group.projectId ? {
          'data-notebook-project-id': group.projectId,
          'data-notebook-project-name': group.groupName
        } : {},
        mainHtml
      });
    }).join(''));
  }

  function toggleFolder(folderKey) {
    const key = String(folderKey || '');
    if (!key) {
      return;
    }
    (searchFolderTree || folderTree).toggle(key, true);
    renderEntries();
  }

  return {
    renderEntries,
    toggleFolder
  };
}
