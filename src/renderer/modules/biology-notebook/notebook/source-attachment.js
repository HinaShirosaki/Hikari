import { loadPdfJsModule } from '../../papers/pdf-viewer/pdf-viewer-loader.js';

// An attachment stays in the current Notebook, including PDFs and plain text.
// HTML/SVG are displayed as text rather than executing remote markup.
export function createSourceAttachment({ host, read, text, documentObject = document }) {
  let generation = 0, pdf = null;
  function clear() { generation++; void pdf?.destroy(); pdf = null; host.replaceChildren(); host.hidden = true; }
  async function open(file) {
    clear(); const current = generation; host.hidden = false; host.textContent = text('stream.loading');
    try {
      const result = await read(file.path);
      if (current !== generation) return;
      const bytes = Uint8Array.from(atob(result.dataBase64), char => char.charCodeAt(0));
      const extension = file.path.split('.').at(-1).toLowerCase();
      host.replaceChildren();
      if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'].includes(extension)) {
        const image = documentObject.createElement('img'); image.alt = file.path.split('/').at(-1);
        image.src = `data:image/${extension === 'jpg' ? 'jpeg' : extension};base64,${result.dataBase64}`; host.append(image);
      } else if (extension === 'pdf') {
        const library = await loadPdfJsModule(new URL('../../../../../', import.meta.url).href);
        const loaded = await library.getDocument({ data: bytes, isEvalSupported: false, enableXfa: false }).promise;
        if (current !== generation) { await loaded.destroy(); return; }
        pdf = loaded; let pageNumber = 1;
        const controls = documentObject.createElement('div'); controls.className = 'module-content-row';
        const previous = documentObject.createElement('button'), next = documentObject.createElement('button'), count = documentObject.createElement('span');
        previous.textContent = text('stream.previous'); next.textContent = text('stream.next');
        previous.dataset.i18n = 'notebook.stream.previous'; next.dataset.i18n = 'notebook.stream.next';
        for (const button of [previous, next]) { button.type = 'button'; button.dataset.notebookSourceControl = ''; button.className = 'ghost-btn'; }
        const canvas = documentObject.createElement('canvas'); controls.append(previous, count, next); host.append(controls, canvas);
        let rendering = false;
        async function render() {
          if (rendering || current !== generation) return;
          rendering = true; previous.disabled = true; next.disabled = true;
          try {
            const page = await loaded.getPage(pageNumber), unit = page.getViewport({ scale: 1 });
            if (current !== generation) return;
            const viewport = page.getViewport({ scale: Math.min(2, Math.max(1, host.clientWidth - 16) / unit.width, 4096 / unit.height) });
            canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
            await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
            count.textContent = `${pageNumber} / ${loaded.numPages}`;
          } catch (error) {
            if (current === generation) { const notice = documentObject.createElement('p'); notice.textContent = error.message; host.append(notice); }
          } finally { rendering = false; previous.disabled = pageNumber <= 1; next.disabled = pageNumber >= loaded.numPages; }
        }
        previous.addEventListener('click', () => { if (!rendering && pageNumber > 1) { pageNumber--; void render(); } });
        next.addEventListener('click', () => { if (!rendering && pageNumber < loaded.numPages) { pageNumber++; void render(); } });
        await render();
      } else {
        const pre = documentObject.createElement('pre'); pre.textContent = bytes.length <= 2 * 1024 * 1024 && !bytes.slice(0, 2048).includes(0)
          ? new TextDecoder().decode(bytes) : text('stream.noPreview'); host.append(pre);
      }
    } catch (error) { if (current === generation) host.textContent = error.message; }
  }
  return { open, clear };
}
