export { canonical, same, mergeSharedProject } from '../server-terminal/template-merge.mjs';
function clean(value) {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['markdownRevision','sharedServerKey'].includes(key)).map(([key, child]) => [key, clean(child)]));
  return value;
}
// Structured records travel through their record API; each checkout rebuilds its
// Markdown/JSON sidecars locally instead of syncing a second copy of the record.
export const isProjectAsset = name => !/(?:^|\/)(?:project|protocol|page|notebook|assay|gel|workflow|workflow-template|template)\.(?:json|md|log)$/i.test(name)
  && !/(?:^|\/)\.hikari\//.test(name);
export function sharedPublication(value) {
  const collections = clean(value.collections);
  if (collections.sequences) collections.sequences = collections.sequences.map(entry => ({ ...Object.fromEntries(Object.entries(entry)
    .filter(([key]) => !['createdAt', 'updatedAt', 'sourcePath', 'folderName'].includes(key))),
  gbkRelPath: String(entry.gbkRelPath || '').replace(/^workspace:/, '') }));
  return { protocol: 1, workspaceId: value.workspaceId, project: clean(value.project), collections,
    files: value.files.filter(file => isProjectAsset(file.path)).map(file => ({ path: file.path, hash: file.hash, size: file.size })).sort((a, b) => a.path.localeCompare(b.path)),
    unavailable: [...value.unavailable].sort() };
}
