'use strict';

const fs = require('fs/promises');
const path = require('path');
const { asArray, cleanText, ensureObject, forEachInBatches } = require('../storage-utils');
const { readRecordDocument } = require('../record-markdown/document-storage');
const { buildProjectFolderDisplayName, buildProjectFolderFallbackId, buildProjectIdResolverByFolder, parseProjectMemoryMarkdown, pickLatestTimestamp } = require('./project-memory.js');
const { isPermissionDeniedError } = require('./sqlite-inventory.js');

async function readProjectMemoryRecord(projectFolderPath) {
  const memoryPath = path.join(projectFolderPath, 'MEMORY.md');
  try {
    const raw = await fs.readFile(memoryPath, 'utf8');
    return parseProjectMemoryMarkdown(raw);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return {};
    }
    throw error;
  }
}

async function readNotebookEntriesForProjectFolder(projectFolderPath, defaults = {}) {
  const notebookRootPath = path.join(projectFolderPath, 'Notebook');
  const notebookEntries = [];
  const warnings = [];
  const alerts = [];
  const documents = new Set();
  const defaultProjectId = cleanText(defaults.projectId, 220);
  const defaultProjectName = cleanText(defaults.projectName, 320);

  async function walk(currentPath) {
    let entries = [];
    try {
      entries = await fs.readdir(currentPath, { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') {
        return;
      }
      throw error;
    }
    for (const entry of entries) {
      const absPath = path.join(currentPath, entry.name);
      if (entry.isDirectory()) {
        await walk(absPath);
        continue;
      }
      if (!entry.isFile() || !['page.md', 'page.json', 'page.json.pending'].includes(entry.name)) {
        continue;
      }
      const filePath = absPath.replace(/\.json(?:\.pending)?$/, '.md');
      documents.add(filePath);
    }
  }

  await walk(notebookRootPath);
  // A page and its legacy companions share one read. Merge in discovery
  // order so concurrent reads cannot change project defaults or duplicate IDs.
  const files = [...documents];
  const pages = [];
  await forEachInBatches(files, async (filePath, index) => {
    pages[index] = await readRecordDocument(filePath, 'notebook', defaults.documentCache);
  });
  for (const [index, payload] of pages.entries()) {
    warnings.push(...payload.warnings);
    alerts.push(...payload.alerts);
    if (!payload.ok) {
      if (payload.exists && payload.error) {
        warnings.push(payload.error);
      }
      continue;
    }
    const notebookEntry = ensureObject(payload.data?.notebookEntry);
    const notebookId = cleanText(notebookEntry.id, 220);
    if (!notebookId) {
      continue;
    }
    notebookEntries.push({
      ...notebookEntry,
      id: notebookId,
      projectId: cleanText(notebookEntry.projectId, 220) || defaultProjectId,
      projectName: cleanText(notebookEntry.projectName, 320) || defaultProjectName,
      storageFolder: path.dirname(files[index]),
      storageDocumentFile: payload.markdownLoaded ? 'page.md' : 'page.json'
    });
  }
  return {
    notebookEntries,
    warnings,
    alerts
  };
}

async function hydrateProjectRootFromStoragePath({
  storagePath = '',
  documentCache,
  knownProjects = []
} = {}) {
  const resolvedStoragePath = cleanText(storagePath, 2400);
  if (!resolvedStoragePath) {
    return {
      exists: false,
      projects: [],
      notebookEntries: [],
      warnings: []
    };
  }

  const projectRootPath = path.join(resolvedStoragePath, 'Project');
  let projectFolders = [];
  try {
    projectFolders = await fs.readdir(projectRootPath, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return {
        exists: false,
        projects: [],
        notebookEntries: [],
        warnings: []
      };
    }
    if (isPermissionDeniedError(error)) {
      return {
        exists: false,
        projects: [],
        notebookEntries: [],
        warnings: [`Permission denied reading project root ${projectRootPath}: ${String(error?.message || error)}`]
      };
    }
    throw error;
  }

  const knownProjectIdForFolder = buildProjectIdResolverByFolder(knownProjects);
  const projectMap = new Map();
  const notebookMap = new Map();
  const warnings = [];
  const alerts = [];
  let discoveredProjectFolder = false;

  for (const entry of projectFolders) {
    if (!entry.isDirectory()) {
      continue;
    }
    discoveredProjectFolder = true;
    const projectFolderName = cleanText(entry.name, 320);
    const projectFolderPath = path.join(projectRootPath, entry.name);
    let memoryRecord = {};
    try {
      memoryRecord = await readProjectMemoryRecord(projectFolderPath);
    } catch (error) {
      warnings.push(`Failed to read project memory for ${projectFolderName}: ${String(error?.message || error)}`);
    }

    // A live project owning this folder outranks anything read back out of it:
    // MEMORY.md carries no id, and a stale page.json may carry an old one.
    const knownProjectId = knownProjectIdForFolder(projectFolderName);
    const fallbackProjectId = knownProjectId
      || cleanText(memoryRecord.id, 220)
      || buildProjectFolderFallbackId(projectFolderName);
    const fallbackProjectName = cleanText(memoryRecord.name, 320) || buildProjectFolderDisplayName(projectFolderName);

    try {
      const hydratedProject = await readNotebookEntriesForProjectFolder(projectFolderPath, {
        documentCache,
        projectId: fallbackProjectId,
        projectName: fallbackProjectName
      });
      asArray(hydratedProject.warnings).forEach((warning) => {
        if (warning) {
          warnings.push(String(warning));
        }
      });
      alerts.push(...asArray(hydratedProject.alerts));

      let projectId = knownProjectId || cleanText(memoryRecord.id, 220);
      let projectName = cleanText(memoryRecord.name, 320);
      let createdAt = cleanText(memoryRecord.createdAt, 80);
      let updatedAt = cleanText(memoryRecord.updatedAt, 80);

      hydratedProject.notebookEntries.forEach((notebookEntry) => {
        const notebookId = cleanText(notebookEntry.id, 220);
        if (notebookId) {
          notebookMap.set(notebookId, notebookEntry);
        }
        projectId = projectId || cleanText(notebookEntry.projectId, 220);
        projectName = projectName || cleanText(notebookEntry.projectName, 320);
        createdAt = createdAt || cleanText(notebookEntry.createdAt, 80);
        updatedAt = pickLatestTimestamp(updatedAt, notebookEntry.updatedAt, notebookEntry.createdAt);
      });

      const resolvedProjectId = projectId || fallbackProjectId;
      const resolvedProjectName = projectName || fallbackProjectName;
      if (resolvedProjectId || resolvedProjectName || hydratedProject.notebookEntries.length) {
        projectMap.set(resolvedProjectId || fallbackProjectId, {
          id: resolvedProjectId || fallbackProjectId,
          name: resolvedProjectName || fallbackProjectName,
          description: cleanText(memoryRecord.description, 4000),
          createdAt,
          updatedAt
        });
      }
    } catch (error) {
      warnings.push(`Failed to read project folder ${projectFolderName}: ${String(error?.message || error)}`);
    }
  }

  return {
    exists: discoveredProjectFolder || notebookMap.size > 0 || projectMap.size > 0,
    projects: [...projectMap.values()],
    notebookEntries: [...notebookMap.values()],
    warnings,
    alerts
  };
}

module.exports = {
  hydrateProjectRootFromStoragePath
};
