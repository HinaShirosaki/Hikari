import { sampleUi } from './localization.js';
import { makeCopySampleCode } from '../../lib/sample-records.js';
import { containerToCsv, mergeContainerCsv, parseContainerCsv } from './csv-io.js';
import { readTypeFieldsFrom } from './type-fields.js';
import { bindFileDropTarget } from '../../lib/file-drop.js';
import { notifyUnsupportedDrop } from '../../lib/notify.js';
import { shellText } from '../../lib/i18n/shell.js';
import { getWellDisplayText, saveWellDisplayPreferences, wellDisplayKey } from './well-display.js';
import { bindWellFieldPicker } from './well-field-picker.js';

function importContainerCsv(ctx, section, container, csvText) {
  try {
    const { created, updated, skipped, recoded } = mergeContainerCsv(ctx.state, section, container, parseContainerCsv(csvText));
    const notes = [
      skipped ? sampleUi('csv.skipped', { count: skipped }) : '',
      recoded.length ? sampleUi('csv.recoded', { codes: recoded.map(({ from, to }) => `${from} → ${to}`).join(', ') }) : ''
    ];
    ctx.uiState.wellEditorStatus = [sampleUi('csv.imported', { count: created + updated, created, updated }), ...notes];
    if (created || updated) {
      ctx.persist();
    }
  } catch (error) {
    ctx.uiState.wellEditorStatus = error?.message ? sampleUi('csv.failed', { error: error.message }) : sampleUi('csv.readFailed');
  }
}

function safeFilePart(text, fallback) {
  const cleaned = String(text || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

function exportContainerCsv(ctx, section, container) {
  const blob = new Blob([`\uFEFF${containerToCsv(ctx.state.samples, section, container)}`], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${safeFilePart(section, 'inventory')}-${safeFilePart(container.name, 'container')}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
  ctx.uiState.wellEditorStatus = sampleUi(container.name ? 'csv.exported' : 'csv.exportedUnnamed', container.name ? { name: container.name } : {});
}

export function bindWellSampleEvents(ctx) {
  const { helpers, persist, state, uiState } = ctx;
  const { inventorySections } = ctx.elements;
  const pendingStructureDrafts = ctx.pendingStructureDrafts;
  const renderSections = () => ctx.renderSections();
  const isChemicalSampleType = (...args) => ctx.isChemicalSampleType(...args);
  const normalizeStructureData = (...args) => ctx.normalizeStructureData(...args);
  const getPendingStructureKey = (...args) => ctx.getPendingStructureKey(...args);

  function refreshWellDisplay(well) {
    const { section, containerId, wellIndex } = well.dataset;
    const index = Number(wellIndex);
    const samples = helpers.getLinkedSamples(section, containerId, index);
    const { name, details } = getWellDisplayText(uiState.wellDisplay, section, containerId, index, samples, helpers.getSampleTypeLabel);
    const label = well.querySelector('.well-sample-label');
    const values = well.querySelector('.well-sample-values');
    label.textContent = name;
    values.replaceChildren(...details.map(value => {
      const line = well.ownerDocument.createElement('span');
      line.textContent = value;
      return line;
    }));
    values.hidden = !details.length;
  }

  bindWellFieldPicker(inventorySections, uiState, () => {
    inventorySections.querySelectorAll('.well:has(.well-sample-label)').forEach(refreshWellDisplay);
  });

  const displaySample = inventorySections.querySelector('[data-well-display-sample]');
  displaySample?.addEventListener('change', () => {
    const { section, containerId } = uiState.selectedContainer;
    const index = Number(displaySample.dataset.wellDisplaySample);
    const samples = helpers.getLinkedSamples(section, containerId, index);
    if (!samples.some(sample => sample.id === displaySample.value)) return;
    const key = wellDisplayKey(section, containerId, index);
    if (displaySample.value === samples[0].id) {
      uiState.wellDisplay.samples.delete(key);
    } else {
      uiState.wellDisplay.samples.set(key, displaySample.value);
    }
    saveWellDisplayPreferences(uiState.wellDisplay);
    const well = inventorySections.querySelector(`[data-well-index="${index}"]:has(.well-sample-label)`);
    if (well) refreshWellDisplay(well);
  });

  // Persisted across renders on ctx so the drag-to-clone gesture survives the re-bind that happens after every renderSections().
  const dragClone = ctx._dragClone || (ctx._dragClone = { active: false, visited: new Set(), count: 0, suppressClick: false });

  // Drag-to-clone: with a sample in clone mode, press on a well and drag across
  // others; each well entered gets a copy (once per gesture). All copies are
  // persisted together on mouseup.
  function applyDragClone(button) {
    const index = Number(button.dataset.wellIndex);
    if (dragClone.visited.has(index)) {
      return;
    }
    dragClone.visited.add(index);
    const section = uiState.selectedContainer?.section;
    const containerId = uiState.selectedContainer?.containerId;
    const container = section && containerId ? helpers.getContainer(section, containerId) : null;
    const sample = helpers.getSampleById(uiState.cloningSampleId);
    if (!container || !sample || Number(sample.inventoryLink?.wellIndex) === index) {
      return;
    }
    const clone = {
      ...sample,
      id: `sample-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      code: makeCopySampleCode(sample.code, state.samples),
      inventoryLink: { section, containerId, wellIndex: index },
      location: helpers.buildAutoLocationFromLink(section, container, index),
      updatedAt: new Date().toISOString()
    };
    state.samples.push(clone);
    dragClone.count += 1;
  }

  if (!ctx._dragCloneMouseupBound) {
    ctx._dragCloneMouseupBound = true;
    document?.addEventListener?.('mouseup', () => {
      if (!dragClone.active) {
        return;
      }
      dragClone.active = false;
      dragClone.suppressClick = true;
      setTimeout(() => { dragClone.suppressClick = false; }, 0);
      const sample = helpers.getSampleById(uiState.cloningSampleId);
      uiState.cloningSampleId = null;
      if (dragClone.count > 0) {
        uiState.wellEditorStatus = sampleUi(sample ? 'status.cloned' : 'status.clonedUnnamed', { ...(sample ? { name: sample.code || sample.name } : {}), count: dragClone.count });
        persist();
      }
      renderSections();
    });
  }

  inventorySections.querySelectorAll('[data-well-index]').forEach((button) => {
    button.addEventListener('mousedown', (event) => {
      ctx.hideWellHoverPreview?.();
      if (!uiState.cloningSampleId) {
        return;
      }
      const section = button.dataset.section;
      const containerId = button.dataset.containerId;
      if (!uiState.selectedContainer || uiState.selectedContainer.section !== section || uiState.selectedContainer.containerId !== containerId) {
        return;
      }
      event.preventDefault();
      dragClone.active = true;
      dragClone.visited = new Set();
      dragClone.count = 0;
      applyDragClone(button);
    });

    button.addEventListener('mouseenter', () => {
      if (dragClone.active) {
        applyDragClone(button);
      }
    });

    button.addEventListener('click', () => {
      ctx.hideWellHoverPreview?.();
      if (dragClone.suppressClick) {
        return;
      }
      const section = button.dataset.section;
      const containerId = button.dataset.containerId;
      if (!uiState.selectedContainer || uiState.selectedContainer.section !== section || uiState.selectedContainer.containerId !== containerId) {
        return;
      }
      uiState.editingWellIndex = Number(button.dataset.wellIndex);
      const linkedSamples = helpers.getLinkedSamples(section, containerId, uiState.editingWellIndex);
      uiState.editingSampleId = linkedSamples[0]?.id || '';
      uiState.wellEditorStatus = '';
      renderSections();
    });

  });

  inventorySections.querySelectorAll('[data-well-sample-select]').forEach((select) => {
    select.addEventListener('change', () => {
      uiState.editingSampleId = String(select.value || '');
      uiState.wellEditorStatus = '';
      renderSections();
    });
  });

  inventorySections.querySelectorAll('[data-well-sample-save]').forEach((button) => {
    button.addEventListener('click', () => {
      helpers.ensureSamples();
      const section = uiState.selectedContainer?.section;
      const containerId = uiState.selectedContainer?.containerId;
      const index = uiState.editingWellIndex;
      if (!section || !containerId || !Number.isInteger(index) || index < 0) {
        return;
      }
      const container = helpers.getContainer(section, containerId);
      const sample = helpers.getSampleById(button.dataset.wellSampleSave);
      if (!container || !sample) {
        return;
      }
      const codeInput = inventorySections.querySelector('[data-well-sample-code]');
      const nameInput = inventorySections.querySelector('[data-well-sample-name]');
      const typeInput = inventorySections.querySelector('[data-well-sample-type]');
      const lotInput = inventorySections.querySelector('[data-well-sample-lot]');
      const concentrationInput = inventorySections.querySelector('[data-well-sample-concentration]');
      const notesInput = inventorySections.querySelector('[data-well-sample-notes]');
      const name = String(nameInput?.value || '').trim();
      if (!name) {
        uiState.wellEditorStatus = sampleUi('status.nameRequired');
        renderSections();
        return;
      }
      const code = helpers.normalizeSampleCode(codeInput?.value) || sample.code || helpers.makeDefaultSampleCode();
      const duplicate = (state.samples || []).find((item) => item.code === code && item.id !== sample.id);
      if (duplicate) {
        uiState.wellEditorStatus = sampleUi('status.duplicateCode', { code });
        renderSections();
        return;
      }
      sample.code = code;
      sample.name = name;
      sample.type = helpers.normalizeSampleType(typeInput?.value || sample.type || 'plasmid');
      if (!isChemicalSampleType(sample.type)) {
        sample.compoundStructure = null;
      }
      sample.lot = String(lotInput?.value || '').trim();
      sample.concentration = String(concentrationInput?.value || '').trim();
      sample.notes = String(notesInput?.value || '').trim();
      sample.details = readTypeFieldsFrom(inventorySections.querySelector('[data-sample-type-fields]'), sample.type);
      sample.inventoryLink = { section, containerId, wellIndex: index };
      sample.location = helpers.isLocationEmpty(sample.location) ? helpers.buildAutoLocationFromLink(section, container, index) : sample.location;
      sample.updatedAt = new Date().toISOString();
      uiState.editingSampleId = sample.id;
      uiState.wellEditorStatus = sampleUi('status.saved', { name: sample.code || sample.name });
      persist();
      renderSections();
    });
  });

  // A sample only exists inside a container, so removing it from its slot deletes it.
  inventorySections.querySelectorAll('[data-well-sample-delete]').forEach((button) => {
    button.addEventListener('click', () => {
      helpers.ensureSamples();
      const sample = helpers.getSampleById(button.dataset.wellSampleDelete);
      if (!sample) {
        return;
      }
      state.samples = state.samples.filter((item) => item !== sample);
      uiState.editingSampleId = '';
      uiState.wellEditorStatus = sampleUi('status.deleted', { name: sample.code || sample.name || sample.id });
      persist();
      renderSections();
    });
  });

  inventorySections.querySelectorAll('[data-well-sample-clone]').forEach((button) => {
    button.addEventListener('click', () => {
      const sample = helpers.getSampleById(button.dataset.wellSampleClone);
      if (!sample) {
        return;
      }
      if (uiState.cloningSampleId === sample.id) {
        uiState.cloningSampleId = null;
        uiState.wellEditorStatus = sampleUi('status.fillCancelled');
      } else {
        helpers.ensureSamples();
        uiState.cloningSampleId = sample.id;
        uiState.wellEditorStatus = sampleUi('status.fillReady', { name: sample.code || sample.name });
      }
      renderSections();
    });
  });

  inventorySections.querySelectorAll('[data-container-import-csv]').forEach((button) => {
    button.addEventListener('click', () => {
      inventorySections.querySelector(`[data-container-import-input="${button.dataset.containerImportCsv}"]`)?.click();
    });
  });

  inventorySections.querySelectorAll('[data-container-import-input]').forEach((input) => {
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file) {
        return;
      }
      const section = uiState.selectedContainer?.section;
      const containerId = input.dataset.containerImportInput;
      const container = section && containerId ? helpers.getContainer(section, containerId) : null;
      if (!container) {
        return;
      }
      file.text().then((text) => importContainerCsv(ctx, section, container, text)).then(() => {
        renderSections();
      });
    });
  });

  // Markup is rebuilt on every render, so each fresh container gets its own binding.
  inventorySections.querySelectorAll('.container-inline-detail').forEach((detail) => {
    bindFileDropTarget({ target: detail, input: detail.querySelector('[data-container-import-input]'), onRejected: notifyUnsupportedDrop, caption: () => shellText('fileDrop.caption.container') });
  });

  inventorySections.querySelectorAll('[data-container-export-csv]').forEach((button) => {
    button.addEventListener('click', () => {
      const section = button.dataset.section || uiState.selectedContainer?.section;
      const containerId = button.dataset.containerExportCsv;
      const container = section && containerId ? helpers.getContainer(section, containerId) : null;
      if (!container) {
        return;
      }
      exportContainerCsv(ctx, section, container);
      renderSections();
    });
  });

  inventorySections.querySelectorAll('[data-well-sample-create]').forEach((button) => {
    button.addEventListener('click', () => {
      helpers.ensureSamples();
      const section = uiState.selectedContainer?.section;
      const containerId = uiState.selectedContainer?.containerId;
      const index = Number(button.dataset.wellSampleCreate);
      if (!section || !containerId || !Number.isInteger(index) || index < 0) {
        return;
      }
      const container = helpers.getContainer(section, containerId);
      if (!container) {
        return;
      }
      const codeInput = inventorySections.querySelector('[data-well-sample-new-code]');
      const nameInput = inventorySections.querySelector('[data-well-sample-new-name]');
      const typeInput = inventorySections.querySelector('[data-well-sample-new-type]');
      const lotInput = inventorySections.querySelector('[data-well-sample-new-lot]');
      const concentrationInput = inventorySections.querySelector('[data-well-sample-new-concentration]');
      const notesInput = inventorySections.querySelector('[data-well-sample-new-notes]');
      const name = String(nameInput?.value || '').trim();
      if (!name) {
        uiState.wellEditorStatus = sampleUi('status.nameRequired');
        renderSections();
        return;
      }
      const code = helpers.normalizeSampleCode(codeInput?.value) || helpers.makeDefaultSampleCode();
      const duplicate = (state.samples || []).find((item) => item.code === code);
      if (duplicate) {
        uiState.wellEditorStatus = sampleUi('status.duplicateCode', { code });
        renderSections();
        return;
      }
      const sample = {
        id: `sample-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        code,
        name,
        type: helpers.normalizeSampleType(typeInput?.value || 'plasmid'),
        lot: String(lotInput?.value || '').trim(),
        concentration: String(concentrationInput?.value || '').trim(),
        notes: String(notesInput?.value || '').trim(),
        details: readTypeFieldsFrom(inventorySections.querySelector('[data-sample-type-fields]'), typeInput?.value),
        location: helpers.buildAutoLocationFromLink(section, container, index),
        inventoryLink: { section, containerId, wellIndex: index },
        chemicalLinks: [],
        compoundStructure: isChemicalSampleType(typeInput?.value)
          ? normalizeStructureData(pendingStructureDrafts.get(getPendingStructureKey('well-new')))
          : null,
        updatedAt: new Date().toISOString()
      };
      pendingStructureDrafts.delete(getPendingStructureKey('well-new'));
      state.samples.push(sample);
      uiState.editingSampleId = sample.id;
      uiState.wellEditorStatus = sampleUi('status.created', { code: sample.code });
      persist();
      renderSections();
    });
  });
}
