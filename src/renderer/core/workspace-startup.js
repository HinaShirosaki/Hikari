import { readStartupWorkspace } from '../app/storage-read.js';

// Start listening before the disk read. A save can arrive while feature code
// is still loading, or after the snapshot has been read but before its merge.
export function beginWorkspaceStartup(api, storagePath) {
  const protocols = [];
  let paperSaved = false;
  let handlers;
  api?.onProtocolRecordSaved?.(payload => {
    if (handlers) handlers.protocol(payload);
    else protocols.push(payload);
  });
  api?.onPaperFileSaved?.(() => {
    if (handlers) handlers.paper();
    else paperSaved = true;
  });

  return {
    read: readStartupWorkspace(api, storagePath),
    connect(callbacks) {
      handlers = callbacks;
      if (paperSaved) handlers.paper();
      return protocols.splice(0);
    }
  };
}
