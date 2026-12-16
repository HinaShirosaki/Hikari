// The contribution heatmap's calendar maths, shared by the home dashboard and
// the project dashboard. Both bucket activity by local day and lay those days
// out as a week grid; only the bucket's kinds and the number of weeks differ,
// so those are the arguments. Each dashboard keeps its own bucket shape, its
// own collectors, and its own labels.

import { asArray } from './normalize.js';

function cleanText(value) {
  return String(value || '').trim();
}

// Local, not UTC: a day key has to match the day the user saw.
export function formatDateLocal(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function startOfWeek(date) {
  const clone = new Date(date);
  clone.setHours(0, 0, 0, 0);
  clone.setDate(clone.getDate() - clone.getDay());
  return clone;
}

export function addDays(date, days) {
  const clone = new Date(date);
  clone.setDate(clone.getDate() + days);
  return clone;
}

export function contributionLevel(total) {
  const count = Number(total) || 0;
  if (count <= 0) {
    return 0;
  }
  if (count === 1) {
    return 1;
  }
  if (count <= 3) {
    return 2;
  }
  if (count <= 6) {
    return 3;
  }
  return 4;
}

export function formatContributionDate(date) {
  return date.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric'
  });
}

export function dayKeyFromTimestamp(timestamp) {
  const parsed = new Date(cleanText(timestamp));
  if (Number.isNaN(parsed.getTime())) {
    return '';
  }
  return formatDateLocal(parsed);
}

// A result table counts as content when any cell other than the row id is set.
export function resultTableHasContent(entry) {
  const tables = asArray(entry?.resultTables).length
    ? asArray(entry.resultTables)
    : [entry?.resultTable].filter(Boolean);
  return tables.some((table) => asArray(table?.rows).some((row) => (
    Object.entries(row || {}).some(([key, value]) => key !== 'id' && cleanText(value))
  )));
}

export function createContributionCalendar({ createBucket, weekCount } = {}) {
  function addContributionActivity(dayMap, timestamp, kind, weight = 1) {
    const dayKey = dayKeyFromTimestamp(timestamp);
    if (!dayKey) {
      return;
    }
    const amount = Math.max(1, Math.round(Number(weight) || 1));
    const bucket = dayMap.get(dayKey) || createBucket();
    // An unknown kind is dropped rather than added, so a bucket shape stays the
    // list of kinds its dashboard knows how to label.
    if (!Object.prototype.hasOwnProperty.call(bucket, kind)) {
      return;
    }
    bucket[kind] += amount;
    bucket.total += amount;
    dayMap.set(dayKey, bucket);
  }

  function collectFileRecordActivity(dayMap, records, fallbackTimestamp) {
    asArray(records).forEach((record) => {
      addContributionActivity(
        dayMap,
        record?.importedAt || record?.updatedAt || fallbackTimestamp,
        'dataUploads'
      );
    });
  }

  function buildContributionDays(dayMap) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = startOfWeek(today);
    start.setDate(start.getDate() - ((weekCount - 1) * 7));
    return Array.from({ length: weekCount * 7 }, (_item, index) => {
      const date = addDays(start, index);
      const dayKey = formatDateLocal(date);
      const bucket = dayMap.get(dayKey) || createBucket();
      return {
        date,
        dayKey,
        bucket,
        level: contributionLevel(bucket.total),
        isFuture: date.getTime() > today.getTime()
      };
    });
  }

  return {
    addContributionActivity,
    collectFileRecordActivity,
    buildContributionDays
  };
}
