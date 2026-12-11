'use strict';

const { DEFAULT_CIRCULAR_PLASMID_ANNOTATION_OPTIONS } = require('./constants');
const { normalizeDnaSequence, reverseComplementDna } = require('./dna-utils');
const {
  buildEmptyAnnotationResult,
  finalizeAnnotationResult,
  prepareDatabaseRecords,
  resolveRuntimeOptions
} = require('./records');
const { scanDatabaseChunk } = require('./scanner');

function annotateCircularPlasmidSequenceSync(querySequence, databaseRecords, options = {}) {
  const runtimeOptions = resolveRuntimeOptions({ ...options, maxWorkers: 1 });
  const query = normalizeDnaSequence(querySequence);
  if (!query.length) {
    return buildEmptyAnnotationResult(0, runtimeOptions, 0);
  }

  const preparedRecords = prepareDatabaseRecords(databaseRecords, runtimeOptions);
  if (!preparedRecords.length) {
    return buildEmptyAnnotationResult(query.length, runtimeOptions, 0);
  }

  const startedAt = Date.now();
  const result = scanDatabaseChunk(query, preparedRecords, runtimeOptions);
  return finalizeAnnotationResult(
    result.matches,
    [result],
    query.length,
    preparedRecords.length,
    1,
    startedAt,
    runtimeOptions
  );
}

module.exports = {
  DEFAULT_CIRCULAR_PLASMID_ANNOTATION_OPTIONS,
  annotateCircularPlasmidSequenceSync,
  normalizeDnaSequence,
  reverseComplementDna
};
