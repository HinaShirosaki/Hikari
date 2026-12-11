import { createPresentation } from "../../lib/i18n/presentation.js";
import "../../lib/i18n/shell.js";
const i18nUi = createPresentation("shell");
import { showTransientNotice } from '../../lib/notify.js';

function getDocumentRef() {
  return typeof document !== 'undefined' ? document : null;
}

// Printing goes through a hidden iframe so only the document, not the app
// chrome, reaches the print dialog. The frame is removed a few seconds after
// print() returns, giving the dialog time to read it.
function createPrintFrame() {
  const doc = getDocumentRef();
  if (!doc || !doc.body) {
    return null;
  }
  const frame = doc.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.style.opacity = '0';
  frame.style.pointerEvents = 'none';
  doc.body.appendChild(frame);
  return frame;
}

function disposePrintFrame(frame, blobUrl) {
  if (!frame) {
    return;
  }
  try {
    frame.parentNode?.removeChild(frame);
  } catch {
    /* noop */
  }
  if (blobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {
      /* noop */
    }
  }
}

function invokePrintOnFrame(frame) {
  const win = frame?.contentWindow;
  if (!win) {
    showTransientNotice(i18nUi.message("Could not open the print dialog."), { type: 'error' });
    return false;
  }
  try {
    win.focus();
    win.print();
    return true;
  } catch (error) {
    console.error('Failed to invoke print dialog:', error);
    showTransientNotice(String(error?.message || error || 'Could not open the print dialog.'), { type: 'error' });
    return false;
  }
}

export function printPdfBlob(blob, { title = 'Print' } = {}) {
  const doc = getDocumentRef();
  if (!doc || !blob || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return false;
  }
  const frame = createPrintFrame();
  if (!frame) {
    return false;
  }

  const blobUrl = URL.createObjectURL(blob);
  const cleanup = () => {
    setTimeout(() => disposePrintFrame(frame, blobUrl), 5000);
  };

  frame.addEventListener('load', () => {
    const ok = invokePrintOnFrame(frame);
    if (!ok) {
      disposePrintFrame(frame, blobUrl);
      return;
    }
    cleanup();
  }, { once: true });

  try {
    i18nUi.setAttribute(frame, "title", title);
    frame.src = blobUrl;
  } catch (error) {
    console.error('Failed to load PDF for printing:', error);
    showTransientNotice(i18nUi.message("Could not load the PDF for printing."), { type: 'error' });
    disposePrintFrame(frame, blobUrl);
    return false;
  }
  return true;
}

export function printPdfBytes(bytes, { title = 'Print' } = {}) {
  if (!bytes) {
    return false;
  }
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const blob = new Blob([source], { type: 'application/pdf' });
  return printPdfBlob(blob, { title });
}
