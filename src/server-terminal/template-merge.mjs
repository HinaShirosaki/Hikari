export function canonical(value) {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}
export const same = (a, b) => canonical(a) === canonical(b);
export function mergeSharedProject(base, local, remote, preference = 'remote') {
  const conflicts = [];
  function merge(before, here, there, location) {
    if (same(here, there) || same(here, before)) return there;
    if (same(there, before)) return here;
    if (location.endsWith('.updatedAt') && [here, there].every(value => typeof value === 'string')) return [here, there].sort().at(-1);
    const objects = [before, here, there].every(value => value && typeof value === 'object' && !Array.isArray(value));
    if (objects) {
      const result = Object.create(null);
      for (const key of new Set([...Object.keys(before), ...Object.keys(here), ...Object.keys(there)])) {
        const value = merge(before[key], here[key], there[key], `${location}.${key}`);
        if (value !== undefined) result[key] = value;
      }
      return result;
    }
    if ([before, here, there].every(Array.isArray)) {
      const values = [...before, ...here, ...there], key = location === 'project.files' ? 'path' : 'id';
      if (values.length && values.every(value => value && typeof value === 'object' && typeof value[key] === 'string')
        && [before, here, there].every(list => new Set(list.map(value => value[key])).size === list.length)) {
        const maps = [before, here, there].map(list => new Map(list.map(value => [value[key], value])));
        const ids = [before, here, there].map(list => list.map(value => value[key]));
        let order = same(ids[2], ids[0]) ? ids[1] : ids[2];
        if (same([...ids[1]].sort(), [...ids[2]].sort()) && !same(ids[1], ids[2]) && !same(ids[1], ids[0]) && !same(ids[2], ids[0])) {
          conflicts.push(`${location}.order`); order = preference === 'local' ? ids[1] : ids[2];
        }
        const result = [];
        for (const id of new Set([...order, ...ids[1], ...ids[0]])) {
          const value = merge(maps[0].get(id), maps[1].get(id), maps[2].get(id), `${location}[${id}]`);
          if (value !== undefined) result.push(value);
        }
        return result;
      }
    }
    conflicts.push(location); return preference === 'local' ? here : there;
  }
  return { value: merge(base, local, remote, 'project'), conflicts };
}
