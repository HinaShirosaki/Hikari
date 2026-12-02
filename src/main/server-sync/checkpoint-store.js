'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { atomicJson, relativePath } = require('../../server-terminal/files');

// Small per-transfer journal entries preserve crash recovery. One compaction
// replaces the full snapshot at completion; unchanged runs write nothing.
function createCheckpointStore(file) {
  const journal = `${file}.journal`;
  let sequence = 0, generation = '', directoryReady = false;
  function validateUpdates(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid sync checkpoint updates.');
    for (const [name, digest] of Object.entries(value)) {
      relativePath(name);
      if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid sync checkpoint hash.');
    }
    return value;
  }
  async function load(expectedGeneration) {
    generation = expectedGeneration; sequence = 0;
    const baseline = Object.create(null);
    try {
      const saved = JSON.parse(await fs.readFile(file, 'utf8'));
      if (saved.version !== 1 || typeof saved.generation !== 'string') throw new Error('Invalid saved sync checkpoint.');
      validateUpdates(saved.baseline);
      if (saved.generation === generation) {
        Object.assign(baseline, saved.baseline);
        sequence = saved.journalSequence ?? 0;
        if (!Number.isSafeInteger(sequence) || sequence < 0) throw new Error('Invalid checkpoint sequence.');
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const coveredSequence = sequence;
    try {
      const bytes = await fs.readFile(journal);
      const complete = bytes.lastIndexOf(10) + 1;
      const lines = bytes.subarray(0, complete).toString('utf8').split('\n').filter(Boolean);
      for (const line of lines) {
        const entry = JSON.parse(line);
        if (entry.version !== 1 || typeof entry.generation !== 'string' || !Number.isSafeInteger(entry.sequence) || entry.sequence < 1) throw new Error('Invalid checkpoint journal.');
        validateUpdates(entry.updates);
        if (entry.generation !== generation || entry.sequence <= coveredSequence) continue;
        if (entry.sequence !== sequence + 1) throw new Error('Checkpoint journal has a missing or duplicated entry.');
        Object.assign(baseline, entry.updates); sequence = entry.sequence;
      }
      // A killed append can leave one unfinished line. Trim only that tail so
      // the next append cannot join it to a new record.
      if (complete !== bytes.length) await fs.truncate(journal, complete);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    return baseline;
  }
  async function save(baseline, { updates = {}, final = false } = {}) {
    if (final) {
      await atomicJson(file, { version: 1, generation, journalSequence: sequence, baseline });
      // The snapshot watermark makes a crash before this unlink harmless.
      await fs.rm(journal, { force: true });
      return;
    }
    validateUpdates(updates);
    if (!Object.keys(updates).length) return;
    if (!directoryReady) { await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 }); directoryReady = true; }
    const nextSequence = sequence + 1;
    await fs.appendFile(journal, JSON.stringify({ version: 1, generation, sequence: nextSequence, updates }) + '\n', { mode: 0o600 });
    sequence = nextSequence;
  }
  async function reset(nextGeneration, baseline = {}) {
    generation = nextGeneration; sequence = 0;
    await save(baseline, { final: true });
  }
  async function remove() { await fs.rm(file, { force: true }); await fs.rm(journal, { force: true }); }
  return { load, save, reset, remove };
}
module.exports = { createCheckpointStore };
