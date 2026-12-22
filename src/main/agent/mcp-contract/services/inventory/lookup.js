'use strict';

const { createInventorySnapshotSearch } = require('./snapshot-search.js');
const { createInventorySqliteSearch } = require('./sqlite-search.js');
const { createAgentLookupSupport } = require('../../../../storage/lookup-support.js');
const {
  buildInventorySearchTerms: defaultBuildInventorySearchTerms
} = require('../../../shared/agent-inventory-search-terms.js');

const ALL_INVENTORY_KINDS = ['chemical', 'personal_container', 'personal_sample'];

function createAgentInventoryLookupRuntime(deps = {}) {
  // Every search helper comes from the one lookup support module; `deps` may
  // replace any of them.
  const {
    asArray,
    cleanText,
    ensureObject,
    uniqueStrings,
    buildSearchText,
    rankRows,
    buildTerms,
    buildLookupContext,
    withSqliteDatabase,
    readSqliteTables,
    collectLikeMatches
  } = createAgentLookupSupport(deps);
  const buildInventorySearchTerms = typeof deps.buildInventorySearchTerms === 'function'
    ? deps.buildInventorySearchTerms
    : defaultBuildInventorySearchTerms;
  const {
    resolvePersonalSections,
    buildContainerMapFromSnapshot,
    formatSampleLocation,
    buildInventoryFallbackItems
  } = createInventorySnapshotSearch({
    asArray,
    cleanText,
    ensureObject,
    uniqueStrings,
    buildSearchText,
    rankRows
  });

  const { searchInventorySqlite } = createInventorySqliteSearch({
    asArray,
    cleanText,
    uniqueStrings,
    rankRows,
    withSqliteDatabase,
    readSqliteTables,
    collectLikeMatches
  });

  function deriveInventoryLookupQuery({ message = '', parserPayload = {} } = {}) {
    const parser = ensureObject(parserPayload);
    const entities = ensureObject(parser.entities);
    const inventorySearch = ensureObject(parser.inventory_search);
    return cleanText(
      asArray(inventorySearch.candidate_terms)[0]
      || entities.inventory_item
      || entities.compound_name
      || message
      || entities.requested_output,
      300
    );
  }

  async function searchInventoryIndex({
    dataFilePath = '',
    fallbackDataFilePath = '',
    query = '',
    limit = 8,
    searchTerms = [],
    snapshot = {},
    kinds = []
  } = {}) {
    const context = await buildLookupContext({
      dataFilePath,
      fallbackDataFilePath,
      snapshot
    });

    // Optional kind scope (e.g. chemical_lookup passes ['chemical']); empty means all kinds.
    const kindSet = asArray(kinds).map((kind) => cleanText(kind, 40)).filter(Boolean);
    const scopeItems = (rows) => (kindSet.length
      ? asArray(rows).filter((row) => kindSet.includes(cleanText(row?.kind, 40)))
      : asArray(rows));

    const termsUsed = buildTerms({
      query,
      terms: asArray(searchTerms),
      maxTerms: 10
    });

    // Chemicals come from their SQLite index; containers and samples from the
    // loaded state (their JSON is the only copy). If the chemicals index cannot
    // be read, the loaded state answers for chemicals too.
    const maxItems = Math.max(1, Number(limit) || 8);
    const wantsChemicals = !kindSet.length || kindSet.includes('chemical');
    const sqlResult = wantsChemicals
      ? await searchInventorySqlite({
        chemicalsSqlitePath: context.bundlePaths?.chemicalsSqlitePath || '',
        query,
        searchTerms: termsUsed,
        limit
      })
      : { usedSqlite: false, items: [] };
    const snapshotKinds = sqlResult.usedSqlite
      ? (kindSet.length ? kindSet : ALL_INVENTORY_KINDS).filter((kind) => kind !== 'chemical')
      : kindSet;
    const snapshotItems = sqlResult.usedSqlite && !snapshotKinds.length
      ? []
      : buildInventoryFallbackItems({
        snapshot: context.hydratedSnapshot,
        query,
        searchTerms: termsUsed,
        limit,
        kinds: snapshotKinds
      }).items;
    const items = [...scopeItems(sqlResult.items), ...scopeItems(snapshotItems)]
      .sort((left, right) => (Number(right.score) || 0) - (Number(left.score) || 0))
      .slice(0, maxItems)
      .map(({ score: _score, ...item }) => item);
    let source = 'fallback_json';
    if (sqlResult.usedSqlite) {
      source = snapshotItems.length ? 'sqlite+fallback' : 'sqlite';
    }

    return {
      items,
      usedSqlite: sqlResult.usedSqlite === true,
      source,
      termsUsed,
      backfilledSql: false,
      query: cleanText(query, 300)
    };
  }

  async function executeInventoryLookup({
    message = '',
    parserPayload = {},
    snapshot = {},
    dataFilePath = '',
    fallbackDataFilePath = '',
    limit = 8,
    kinds = []
  } = {}) {
    const parser = ensureObject(parserPayload);
    const query = deriveInventoryLookupQuery({ message, parserPayload: parser });
    const termsUsed = buildInventorySearchTerms({
      inventorySearch: ensureObject(parser.inventory_search),
      fallbackQuery: query,
      maxTerms: 10
    });

    const searchResult = await searchInventoryIndex({
      dataFilePath,
      fallbackDataFilePath,
      query,
      limit,
      searchTerms: termsUsed,
      snapshot,
      kinds
    });

    const items = asArray(searchResult.items).slice(0, Math.max(1, Number(limit) || 8));
    return {
      status: items.length ? 'matched' : 'no_match',
      query: cleanText(searchResult.query || query, 300),
      terms_used: uniqueStrings(searchResult.termsUsed || termsUsed, 10),
      source: cleanText(searchResult.source, 80) || 'fallback_json',
      backfilled_sql: searchResult.backfilledSql === true,
      items
    };
  }

  return {
    resolvePersonalSections,
    buildContainerMapFromSnapshot,
    formatSampleLocation,
    buildInventoryFallbackItems,
    searchInventorySqlite,
    deriveInventoryLookupQuery,
    searchInventoryIndex,
    executeInventoryLookup
  };
}

module.exports = {
  createAgentInventoryLookupRuntime
};
