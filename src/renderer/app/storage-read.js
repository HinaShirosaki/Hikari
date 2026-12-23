// Reading is independent of the UI. Keep all state changes (including resets
// when explicitly switching folders) under the import controller's control.
export async function readStorageRoot(api, storagePath) {
  if (!storagePath || !api?.importStorageRoot) return { ok: false, skipped: true };
  try {
    const ensured = await api.ensureStorageDirectory?.(storagePath);
    if (ensured?.ok === false) {
      return { ok: false, error: ensured.error || 'Unable to initialize the storage folder.' };
    }
  } catch (error) {
    return { ok: false, error: error?.message || 'Unable to initialize the storage folder.' };
  }
  try {
    return await api.importStorageRoot(storagePath);
  } catch (error) {
    return { ok: false, error: error?.message || 'Storage import failed.' };
  }
}

export async function readStartupWorkspace(api, cachedPath) {
  let storagePath = String(cachedPath || '').trim();
  if (!storagePath) {
    // The durable pointer survives loss of localStorage.
    try {
      const recovered = await api?.getLastStorageRoot?.();
      storagePath = String(recovered?.storagePath || '').trim();
    } catch {
      return null;
    }
  }
  if (!storagePath) return null;
  return { storagePath, result: await readStorageRoot(api, storagePath) };
}
