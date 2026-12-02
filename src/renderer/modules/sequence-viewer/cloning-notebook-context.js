import { asArray } from '../../lib/normalize.js';
import { cleanText } from './shared.js';

export function getCloningSourceEntryId(source = {}) {
  return cleanText(source.parentEntryId
    || source.proteinBuilderDesign?.backbone?.entryId
    || source.proteinBuilderDesign?.backbone?.hostVectorId, 200);
}

// A page keeps its chosen project when the DNA is subsequently moved. Folder
// names are display text; only the library's project:<id> association owns it.
export function resolveCloningNotebookProject({ projects, projectId, entry, sourceEntry } = {}) {
  const id = cleanText(projectId || entry?.projectId, 200)
    || (String(sourceEntry?.folderId || '').startsWith('project:')
      ? String(sourceEntry.folderId).slice('project:'.length) : '');
  return asArray(projects).find(project => project.id === id) || null;
}

export function buildCloningNotebookContext({ entryId, existingEntry, sourceEntryId, donorEntryId, templateEntryIds = [], name } = {}) {
  return {
    ...existingEntry?.cloningContext,
    designId: cleanText(existingEntry?.cloningContext?.designId || entryId, 160),
    name: cleanText(existingEntry?.cloningContext?.name || name, 220),
    sourceEntryId: cleanText(existingEntry?.cloningContext?.sourceEntryId || sourceEntryId, 200),
    donorEntryId: cleanText(donorEntryId || existingEntry?.cloningContext?.donorEntryId, 200),
    templateEntryIds: [...new Set([sourceEntryId, donorEntryId, ...asArray(templateEntryIds)]
      .map(id => cleanText(id, 200)).filter(Boolean))],
    stepIndex: 0
  };
}
