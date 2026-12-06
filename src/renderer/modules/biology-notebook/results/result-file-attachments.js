import { createPresentation } from "../../../lib/i18n/presentation.js";
import { notebookAttributes, notebookNotice } from "../localization.js";
const i18nUi = createPresentation("notebook");
import { joinStoragePath } from '../../../lib/storage-paths.js';
import { escapeHtml } from '../../../lib/html.js';
import { blobToDataUrl, extractBase64Payload } from '../storage/file-import.js';

const IMAGE_MIME_BY_EXTENSION = Object.freeze({
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.webp': 'image/webp'
});

function cleanText(value) {
  return String(value || '').trim();
}

function extensionForName(value) {
  const name = cleanText(value).toLowerCase();
  const dotIndex = name.lastIndexOf('.');
  return dotIndex >= 0 ? name.slice(dotIndex) : '';
}

export function inferAttachmentImageMimeType(attachment = {}) {
  const declaredType = cleanText(attachment?.mimeType || attachment?.type).toLowerCase();
  if (declaredType.startsWith('image/')) {
    return declaredType;
  }
  return IMAGE_MIME_BY_EXTENSION[extensionForName(attachment?.name)] || '';
}

export function isImageAttachment(attachment = {}) {
  return Boolean(inferAttachmentImageMimeType(attachment));
}

export function resolveResultFileRecordPath(record = {}, storagePath = '') {
  const directPath = cleanText(record?.path);
  if (directPath) {
    return directPath;
  }
  const relativePath = cleanText(record?.relativePath);
  return relativePath ? joinStoragePath(storagePath, relativePath) : '';
}

export function buildAttachmentDisplayItems(entry = null, pendingFiles = []) {
  const records = Array.isArray(entry?.resultFileRecords)
    ? entry.resultFileRecords.filter((record) => record && typeof record === 'object')
    : [];
  const recordedNames = new Set(records.map((record) => cleanText(record?.name)).filter(Boolean));
  const legacyNames = (Array.isArray(entry?.resultFiles) ? entry.resultFiles : [])
    .map((name) => cleanText(name))
    .filter((name) => name && !recordedNames.has(name));

  return [
    ...records.map((record) => ({
      key: `saved:${cleanText(record.path || record.relativePath || record.name)}`,
      kind: 'saved',
      name: cleanText(record.name) || 'Attached file',
      source: record,
      imageMimeType: inferAttachmentImageMimeType(record),
      dataUrl: ''
    })),
    ...legacyNames.map((name) => ({
      key: `legacy:${name}`,
      kind: 'saved',
      name,
      source: null,
      imageMimeType: inferAttachmentImageMimeType({ name }),
      dataUrl: ''
    })),
    ...Array.from(pendingFiles || []).filter(Boolean).map((file, index) => ({
      key: `pending:${cleanText(file?.name)}:${Number(file?.size) || 0}:${Number(file?.lastModified) || index}`,
      kind: 'pending',
      name: cleanText(file?.name) || 'Dropped file',
      source: file,
      imageMimeType: inferAttachmentImageMimeType(file),
      dataUrl: ''
    }))
  ];
}

export function createResultFileAttachmentLoader({
  readFileBase64,
  getStoragePath = () => ''
} = {}) {
  const storedImageCache = new Map();

  async function resolveRecordImage(record = {}) {
    const mimeType = inferAttachmentImageMimeType(record);
    const path = resolveResultFileRecordPath(record, getStoragePath?.());
    if (!mimeType || !path || typeof readFileBase64 !== 'function') {
      return null;
    }
    if (storedImageCache.has(path)) {
      return storedImageCache.get(path);
    }
    const response = await readFileBase64(path);
    if (!response?.ok || !response.dataBase64) {
      return null;
    }
    const image = {
      name: cleanText(record?.name) || 'Attached image',
      dataUrl: `data:${mimeType};base64,${response.dataBase64}`,
      mimeType,
      path
    };
    storedImageCache.set(path, image);
    return image;
  }

  async function resolvePendingImage(file) {
    const mimeType = inferAttachmentImageMimeType(file);
    if (!mimeType || !file) {
      return null;
    }
    const dataUrl = await blobToDataUrl(file);
    const base64Payload = extractBase64Payload(dataUrl);
    if (!base64Payload) {
      return null;
    }
    return {
      name: cleanText(file?.name) || 'Dropped image',
      dataUrl: cleanText(dataUrl).startsWith('data:image/')
        ? dataUrl
        : `data:${mimeType};base64,${base64Payload}`,
      mimeType,
      path: ''
    };
  }

  async function resolveEntryImages(entry = null) {
    const records = Array.isArray(entry?.resultFileRecords) ? entry.resultFileRecords : [];
    const images = await Promise.all(records.map((record) => resolveRecordImage(record)));
    return images.filter(Boolean);
  }

  function clearCache() {
    storedImageCache.clear();
  }

  return {
    clearCache,
    resolveEntryImages,
    resolvePendingImage,
    resolveRecordImage
  };
}

function renderAttachmentItems(host, items = []) {
  if (!host) {
    return;
  }
  host.hidden = !items.length;
  if (!items.length) {
    i18nUi.setHtml(host, '');
    return;
  }

  const imageCount = items.filter((item) => item.imageMimeType).length;
  i18nUi.setHtml(host, `
    <div class="biology-notebook-attachment-head">
      <span>${i18nUi.html("Attachments")}</span>
      <span class="small-note">${items.length} ${i18nUi.html("file")}${items.length === 1 ? '' : 's'}${i18nUi.render((imageCount ? i18nUi.message((imageCount === 1 ? " · {p0} image" : " · {p0} images"), { p0: imageCount }) : ''))}</span>
    </div>
    <div class="biology-notebook-attachment-grid">
      ${items.map((item) => {
        const name = escapeHtml(item.name);
        const status = item.kind === 'pending' ? 'Ready to save' : 'Saved';
        // Saved files open in the app the OS picks for them; pending drops are not on disk yet.
        const openAttributes = item.path
          ? ` data-open-path="${escapeHtml(item.path)}" role="button" tabindex="0" ${notebookAttributes({ title: 'notice.attachmentOpen' }, { name: item.name })}`
          : '';
        if (item.imageMimeType && item.dataUrl) {
          return `
            <figure class="biology-notebook-attachment biology-notebook-attachment-image"${openAttributes}>
              <img src="${escapeHtml(item.dataUrl)}" ${i18nUi.attributeMessage("alt", i18nUi.message("Attached image: {p0}", { p0: name }))} loading="lazy" />
              <figcaption>
                <span class="biology-notebook-attachment-name">${name}</span>
                <span class="small-note">${status}</span>
              </figcaption>
            </figure>
          `;
        }
        return `
          <div class="biology-notebook-attachment biology-notebook-attachment-file${item.imageMimeType ? ' is-image-loading' : ''}"${openAttributes}>
            <span class="biology-notebook-attachment-file-icon" aria-hidden="true">${item.imageMimeType ? '▧' : '↳'}</span>
            <span class="biology-notebook-attachment-name">${name}</span>
            <span class="small-note">${i18nUi.render((item.imageMimeType && !item.previewResolved ? i18nUi.message("Loading preview") : status))}</span>
          </div>
        `;
      }).join('')}
    </div>
  `);
}

export function createResultFileAttachmentController({
  host,
  loader,
  getStoragePath = () => '',
  openFilePath = window.hikariApi?.openFilePath?.bind(window.hikariApi)
} = {}) {
  let renderToken = 0;

  async function openAttachment(target) {
    const path = target.dataset.openPath;
    const name = target.querySelector('.biology-notebook-attachment-name')?.textContent || path;
    const result = typeof openFilePath === 'function'
      ? await openFilePath(path).catch((error) => ({ ok: false, error: String(error?.message || error) }))
      : { ok: false, error: 'Opening files is unavailable.' };
    if (!result?.ok) {
      notebookNotice('notice.attachmentOpenError', { name, detail: result?.error || '' }, { type: 'error' });
    }
  }

  host?.addEventListener('click', (event) => {
    const target = event.target.closest?.('[data-open-path]');
    if (target) void openAttachment(target);
  });
  host?.addEventListener('keydown', (event) => {
    const target = event.target.closest?.('[data-open-path]');
    if (target && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      void openAttachment(target);
    }
  });

  async function render({ entry = null, pendingFiles = [] } = {}) {
    const token = renderToken += 1;
    const items = buildAttachmentDisplayItems(entry, pendingFiles).map((item) => (
      item.kind === 'saved' && item.source
        ? { ...item, path: resolveResultFileRecordPath(item.source, getStoragePath?.()) }
        : item
    ));
    renderAttachmentItems(host, items);
    if (!host || !items.some((item) => item.imageMimeType)) {
      return items;
    }

    const resolvedItems = await Promise.all(items.map(async (item) => {
      if (!item.imageMimeType || !item.source) {
        return { ...item, previewResolved: true };
      }
      try {
        const image = item.kind === 'pending'
          ? await loader?.resolvePendingImage?.(item.source)
          : await loader?.resolveRecordImage?.(item.source);
        return {
          ...item,
          dataUrl: cleanText(image?.dataUrl),
          previewResolved: true
        };
      } catch {
        return { ...item, previewResolved: true };
      }
    }));

    if (token === renderToken) {
      renderAttachmentItems(host, resolvedItems);
    }
    return resolvedItems;
  }

  function clear() {
    renderToken += 1;
    renderAttachmentItems(host, []);
  }

  return { clear, render };
}
