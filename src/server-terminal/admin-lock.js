'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { rootDirectory } = require('./files');

const HOST = createHash('sha256').update(os.hostname()).digest('hex').slice(0, 12);
const OWNER = /^owner-([a-f0-9]{12})-([1-9]\d*)-([a-f0-9-]{36})\.json$/;
const OWNERLESS_GRACE_MS = 30000;
const busy = () => new Error('Another client administration command is running.');
function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}
async function removeMarker(lock, marker) {
  await fs.unlink(path.join(lock, marker)).catch(error => { if (error.code !== 'ENOENT') throw error; });
}
async function removeEmpty(lock) {
  try { await fs.rmdir(lock); return true; }
  catch (error) { if (error.code === 'ENOENT') return true; if (['ENOTEMPTY', 'EEXIST'].includes(error.code)) return false; throw error; }
}
async function recover(lock) {
  let stat;
  try { stat = await fs.lstat(lock); } catch (error) { if (error.code === 'ENOENT') return true; throw error; }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid client administration lock.');
  const entries = await fs.readdir(lock).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  if (!entries.length) {
    // Covers legacy empty locks and a crash between mkdir and owner creation.
    if (Date.now() - stat.mtimeMs < OWNERLESS_GRACE_MS) return false;
    return removeEmpty(lock);
  }
  for (const entry of entries) {
    const owner = OWNER.exec(entry);
    const pid = Number(owner?.[2]);
    if (!owner || owner[1] !== HOST || !Number.isSafeInteger(pid) || pid > 2147483647 || alive(pid)) return false;
  }
  // Remove only the dead owner's unique marker. A replacement lock's marker
  // has another nonce and cannot be unlinked by an older recovery attempt.
  for (const entry of entries) await removeMarker(lock, entry);
  return removeEmpty(lock);
}

async function withAdminLock(root, operation) {
  await rootDirectory(root);
  const lock = path.join(root, '.admin-lock');
  for (let attempt = 0; attempt < 4; attempt++) {
    try { await fs.mkdir(lock, { mode: 0o700 }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (await recover(lock)) continue;
      throw busy();
    }
    const marker = `owner-${HOST}-${process.pid}-${randomUUID()}.json`;
    let owned = false;
    try {
      await fs.writeFile(path.join(lock, marker), JSON.stringify({ pid: process.pid, host: os.hostname() }) + '\n', { flag: 'wx', mode: 0o600 });
      const entries = await fs.readdir(lock);
      if (entries.length !== 1 || entries[0] !== marker) throw busy();
      owned = true;
      return await operation();
    } catch (error) {
      if (owned || error.code !== 'ENOENT') throw error;
      // An ownerless stale directory may have been removed during acquisition.
    } finally {
      await removeMarker(lock, marker);
      await removeEmpty(lock);
    }
  }
  throw busy();
}
module.exports = { withAdminLock, OWNERLESS_GRACE_MS };
