'use strict';

const path = require('node:path');

// vendor/ sits beside src/ in a checkout and in the packaged app alike.
//
// Why vendored sql.js and not node:sqlite: experiment-query-worker.js runs SQL
// the agent writes, and its time limit works by terminating the worker. That
// stops wasm within milliseconds. A native node:sqlite query ignores it and
// keeps a core busy until the app quits, and node:sqlite has no interrupt.
const SQLJS_WASM_JS_PATH = path.join(__dirname, '..', '..', '..', 'vendor', 'sqljs', 'sql-wasm.js');
let sqlJsInitPromise = null;

async function loadSqlJs() {
  if (!sqlJsInitPromise) {
    sqlJsInitPromise = (async () => {
      const initSqlJs = require(SQLJS_WASM_JS_PATH);
      return initSqlJs({
        locateFile: (fileName) => path.join(path.dirname(SQLJS_WASM_JS_PATH), fileName)
      });
    })();
  }
  return sqlJsInitPromise;
}

function querySqlRows(db, sql, values = []) {
  const statement = db.prepare(sql);
  const rows = [];
  try {
    statement.bind(values);
    while (statement.step()) {
      rows.push(statement.getAsObject());
    }
  } finally {
    statement.free();
  }
  return rows;
}

function querySqlRow(db, sql, values = []) {
  return querySqlRows(db, sql, values)[0] || null;
}

function readSqliteTableNames(db) {
  return new Set(
    querySqlRows(db, "SELECT name FROM sqlite_master WHERE type='table'")
      .map((row) => String(row?.name || '').trim())
      .filter(Boolean)
  );
}

module.exports = {
  SQLJS_WASM_JS_PATH,
  loadSqlJs,
  querySqlRow,
  querySqlRows,
  readSqliteTableNames
};
