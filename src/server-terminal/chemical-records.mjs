// Browser-compatible record model shared by the desktop and standalone server.
export const MAX_CHEMICALS = 20000;
export const MAX_CHEMICAL_BODY_BYTES = 8 * 1024 * 1024;

export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}
export const same = (left, right) => canonical(left) === canonical(right);
export function chemicalRecord(value, id = value?.id) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof id !== 'string'
    || !id.trim() || id.length > 220 || /[\x00-\x1f]/.test(id) || value.id !== id
    || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 320) throw new Error('Invalid chemical record.');
  const copy = JSON.parse(JSON.stringify(value));
  if (new TextEncoder().encode(canonical(copy)).byteLength > 65536) throw new Error('Chemical record exceeds 64 KiB.');
  // SQLite's compatibility aliases are derived fields, not separate edits.
  for (const [field, alias] of [['casNumber', 'cas'], ['amountInStock', 'amount'], ['vendor', 'supplier']]) {
    if (copy[field] === undefined && copy[alias] !== undefined) copy[field] = copy[alias];
    delete copy[alias];
  }
  for (const field of ['casNumber', 'location', 'locationCode', 'vendor', 'catalogNumber', 'unitSize', 'price', 'amountInStock', 'url', 'expirationDate', 'updatedAt']) {
    if (copy[field] !== undefined && (typeof copy[field] !== 'string' || copy[field].length > 10000)) throw new Error('Invalid chemical field.');
  }
  return copy;
}
export function chemicalEntries(entries) {
  if (!Array.isArray(entries) || entries.length > MAX_CHEMICALS) throw new Error('Invalid shared chemical inventory.');
  const seen = new Set();
  return entries.map(entry => {
    const id = entry?.id;
    if (typeof id !== 'string' || !id.trim() || id.length > 220 || /[\x00-\x1f]/.test(id) || seen.has(id)) throw new Error('Invalid shared chemical identity.');
    seen.add(id);
    return { id, value: entry.value === null ? null : chemicalRecord(entry.value, id) };
  });
}

// Non-overlapping field edits combine. Conflicting fields keep the selected
// side; the server archives the rejected proposal before returning it.
export function mergeChemical(base, local, remote, preferLocal = false) {
  if (same(local, remote) || same(local, base)) return { value: remote, fields: [] };
  if (same(remote, base)) return { value: local, fields: [] };
  if (!base || !local || !remote) return { value: preferLocal ? local : remote, fields: ['record'] };
  const result = Object.create(null), fields = [];
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
    let value;
    if (same(local[key], remote[key]) || same(local[key], base[key])) value = remote[key];
    else if (same(remote[key], base[key])) value = local[key];
    else if (key === 'updatedAt') value = [local[key], remote[key]].filter(value => typeof value === 'string').sort().at(-1);
    else {
      value = preferLocal ? local[key] : remote[key];
      if (!['locationCode', 'locationNumber'].includes(key)) fields.push(key);
    }
    if (value !== undefined) result[key] = value;
  }
  return { value: result, fields };
}

function locationLetter(index) {
  let value = index, text = '';
  while (value >= 0) { text = String.fromCharCode(65 + value % 26) + text; value = Math.floor(value / 26) - 1; }
  return text;
}
function casNumberCode(cas) {
  const digits = String(cas || '').replace(/\D/g, '');
  if (!digits) return 0;
  let hash = 2166136261;
  for (const digit of digits) { hash ^= digit.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return ((hash >>> 0) % 900000) + 100000;
}
export function alignChemicalLocations(records, preferredMap = {}) {
  const map = Object.create(null), next = Object.create(null), used = new Set();
  for (const [key, letter] of Object.entries(preferredMap)) {
    if (key !== key.trim().toLowerCase() || !key || !/^[A-Z]{1,8}$/.test(letter) || used.has(letter)) throw new Error('Invalid shared chemical location map.');
    map[key] = letter; used.add(letter);
  }
  const normalized = records.map(record => chemicalRecord(record));
  for (const record of normalized) {
    const key = String(record.location || '').trim().toLowerCase();
    if (!key) continue;
    const existing = /^([A-Z]+)(\d+)$/.exec(record.locationCode || '');
    if (!map[key]) {
      let letter = existing?.[1];
      if (!letter || used.has(letter)) { let index = 0; while (used.has(locationLetter(index))) index++; letter = locationLetter(index); }
      map[key] = letter; used.add(letter);
    }
    const number = Number(existing?.[2] || record.locationNumber || 0);
    if (Number.isSafeInteger(number) && number > 0 && number < 100000) next[key] = Math.max(next[key] || 1, number + 1);
  }
  const chemicals = normalized.map(record => {
    const key = String(record.location || '').trim().toLowerCase();
    if (!key) return record;
    const existing = /^([A-Z]+)(\d+)$/.exec(record.locationCode || '');
    let number = casNumberCode(record.casNumber) || Number(existing?.[2] || record.locationNumber || 0);
    if (!Number.isSafeInteger(number) || number <= 0) { number = next[key] || 1; next[key] = number + 1; }
    return { ...record, locationCode: `${map[key]}${number}`, locationNumber: number };
  });
  return { chemicals, locationCodeMap: map, locationCodeNextByLocation: next };
}
