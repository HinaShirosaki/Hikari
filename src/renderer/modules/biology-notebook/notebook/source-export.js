import { exportNotebookEntryPdf } from '../../pdf-export/index.js';
import { createLinkedPreviewImageLoader } from '../results/linked-previews-renderer.js';
import { createResultFileAttachmentLoader } from '../results/result-file-attachments.js';
import { findLatestLinkedRecord } from '../linked-previews.js';

// Export is explicit. Only the selected page and its referenced images are read.
export async function exportSourcePage({ result, provider, pdfSettings, print = false }) {
  const readFileBase64 = async path => ({ ok: true, ...await provider.readAsset(path.replace(/^workspace:/, '')) });
  const previews = createLinkedPreviewImageLoader({ readFileBase64 });
  const attachments = createResultFileAttachmentLoader({ readFileBase64 });
  const linkedGel = findLatestLinkedRecord(result.related?.gelAnalyses || [], result.entry.id);
  const linkedAssay = findLatestLinkedRecord(result.related?.assays || [], result.entry.id);
  const [linkedGelPreviewImage, linkedAssayPlotImage, resultFileImages] = await Promise.all([
    linkedGel ? previews.resolveGelPreviewImage(linkedGel) : '',
    linkedAssay ? previews.resolveAssayPlotImage(linkedAssay) : '', attachments.resolveEntryImages(result.entry)
  ]);
  return exportNotebookEntryPdf({ entry: result.entry, protocol: result.notebookProtocol, linkedGel, linkedAssay,
    linkedGelPreviewImage, linkedAssayPlotImage, resultFileImages, pdfSettings, print });
}
