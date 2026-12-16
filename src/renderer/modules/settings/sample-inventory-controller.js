import { createPresentation } from "../../lib/i18n/presentation.js";
import "./localization.js";
const i18nUi = createPresentation("settings");
import { settingsMessage, settingsAttributes } from './localization.js';
import {
  createCustomSampleTypeId,
  getEditableSampleTypeEntries,
  getSampleInventoryLocationNames,
  normalizeSampleInventoryLocations,
  normalizeSampleType,
  normalizeSampleTypeLabels
} from '../../lib/inventory-settings.js';

export function createSampleInventorySettingsController({
  state,
  persist,
  elements,
  escapeHtml,
  renderSettings,
  onSettingsChanged
}) {
  const {
    locationInput,
    locationList,
    sampleInventoryLocationInput,
    sampleInventoryLocationList,
    sampleTypeAddInput,
    sampleTypeLabelList
  } = elements;

  function notifyChanged() {
    onSettingsChanged?.();
  }

  function getLocations() {
    state.settings.sampleInventoryLocations = getSampleInventoryLocationNames(state.settings, state.inventory);
    return state.settings.sampleInventoryLocations;
  }

  function containerCount(locationName) {
    const section = String(locationName || '').trim();
    return Array.isArray(state.inventory?.[section]) ? state.inventory[section].length : 0;
  }

  // Renaming a location moves its containers/folders to the new key and
  // repoints samples. Same job as renameInventoryLocation in
  // personal-inventory/container-context-menu.js; change both together.
  function migrateLocation(oldLocation, nextLocation) {
    const source = String(oldLocation || '').trim();
    const target = String(nextLocation || '').trim();
    if (!source || !target || source === target) {
      return;
    }
    state.inventory = state.inventory && typeof state.inventory === 'object' ? state.inventory : {};
    state.inventoryFolders = state.inventoryFolders && typeof state.inventoryFolders === 'object'
      ? state.inventoryFolders
      : {};
    const sourceContainers = Array.isArray(state.inventory[source]) ? state.inventory[source] : [];
    if (sourceContainers.length) {
      const targetContainers = Array.isArray(state.inventory[target]) ? state.inventory[target] : [];
      state.inventory[target] = targetContainers.concat(sourceContainers);
      delete state.inventory[source];
    }
    const sourceFolders = Array.isArray(state.inventoryFolders[source]) ? state.inventoryFolders[source] : [];
    if (sourceFolders.length) {
      const targetFolders = Array.isArray(state.inventoryFolders[target]) ? state.inventoryFolders[target] : [];
      state.inventoryFolders[target] = targetFolders.concat(sourceFolders);
      delete state.inventoryFolders[source];
    }
    (state.samples || []).forEach((sample) => {
      if (sample?.inventoryLink?.section === source) {
        sample.inventoryLink = { ...sample.inventoryLink, section: target };
      }
    });
  }

  const trashIcon = `<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/>
  </svg>`;
  const lockIcon = `<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>
  </svg>`;

  function renderLocationList() {
    const locations = state.settings.inventoryLocations || [];
    if (!locations.length) {
      i18nUi.setHtml(locationList, `<p class="small-note">${settingsMessage('locations.empty')}</p>`);
      return;
    }
    i18nUi.setHtml(locationList, locations.map((location, index) => `
      <div class="settings-location-row">
        <span>${escapeHtml(location)}</span>
        <button type="button" class="ghost-btn settings-inline-icon" data-location-delete="${index}"
          ${settingsAttributes({ 'aria-label': 'locations.deleteLabel', title: 'locations.deleteLocation' }, { name: location })}>${trashIcon}</button>
      </div>
    `).join(''));
    locationList.querySelectorAll('[data-location-delete]').forEach((button) => {
      button.addEventListener('click', () => {
        state.settings.inventoryLocations.splice(Number(button.dataset.locationDelete), 1);
        persist();
        renderSettings();
      });
    });
  }

  function saveLocation(index, rawValue) {
    const locations = getLocations();
    const nextValue = String(rawValue || '').trim().replace(/\s+/g, ' ');
    if (!Number.isInteger(index) || index < 0 || index >= locations.length) {
      return;
    }
    if (!nextValue || nextValue === locations[index]) {
      renderSampleInventoryLocationList();
      return;
    }
    const duplicate = locations.some((location, locationIndex) => (
      locationIndex !== index && String(location || '').trim().toLowerCase() === nextValue.toLowerCase()
    ));
    if (duplicate) {
      renderSampleInventoryLocationList();
      return;
    }
    const oldValue = locations[index];
    locations[index] = nextValue;
    state.settings.sampleInventoryLocations = normalizeSampleInventoryLocations(locations);
    migrateLocation(oldValue, nextValue);
    persist();
    renderSettings();
    notifyChanged();
  }

  function deleteLocation(index) {
    const locations = getLocations();
    if (!Number.isInteger(index) || index < 0 || index >= locations.length) {
      return;
    }
    if (containerCount(locations[index]) > 0 || locations.length <= 1) {
      renderSampleInventoryLocationList();
      return;
    }
    locations.splice(index, 1);
    state.settings.sampleInventoryLocations = normalizeSampleInventoryLocations(locations);
    persist();
    renderSettings();
    notifyChanged();
  }

  function renderSampleInventoryLocationList() {
    if (!sampleInventoryLocationList) {
      return;
    }
    const locations = getLocations();
    if (!locations.length) {
      i18nUi.setHtml(sampleInventoryLocationList, `<p class="small-note">${settingsMessage('locations.emptyStorage')}</p>`);
      return;
    }
    i18nUi.setHtml(sampleInventoryLocationList, locations.map((location, index) => {
      const count = containerCount(location);
      const protectedLocation = count > 0 || locations.length === 1;
      const title = count > 0 ? 'locations.protected' : 'locations.deleteLocation';
      return `
        <div class="settings-location-row settings-storage-row">
          <input value="${escapeHtml(location)}" data-sample-inventory-location-input="${index}" ${settingsAttributes({ 'aria-label': 'locations.rowLabel' }, { index: index + 1 })} />
          <span class="small-note">${settingsMessage('locations.containers', { count })}</span>
          <button type="button" class="ghost-btn settings-inline-icon" data-sample-inventory-location-delete="${index}"
            ${settingsAttributes({ 'aria-label': 'locations.deleteLabel', title }, { name: location })}
            ${protectedLocation ? 'disabled' : ''}>${protectedLocation ? lockIcon : trashIcon}</button>
        </div>
      `;
    }).join(''));
    // ponytail: rename commits on change (blur/Enter) instead of a per-row save button
    sampleInventoryLocationList.querySelectorAll('[data-sample-inventory-location-input]').forEach((input) => {
      input.addEventListener('change', () => {
        saveLocation(Number(input.dataset.sampleInventoryLocationInput), input.value);
      });
    });
    sampleInventoryLocationList.querySelectorAll('[data-sample-inventory-location-delete]').forEach((button) => {
      button.addEventListener('click', () => deleteLocation(Number(button.dataset.sampleInventoryLocationDelete)));
    });
  }

  function renderSampleTypeLabelList() {
    if (!sampleTypeLabelList) {
      return;
    }
    const entries = getEditableSampleTypeEntries(state.settings);
    i18nUi.setHtml(sampleTypeLabelList, entries.map((entry) => {
      const sampleCount = (state.samples || []).filter((sample) => normalizeSampleType(sample?.type) === entry.type).length;
      const deleteTitle = sampleCount > 0 ? 'locations.protectedType' : 'locations.removeType';
      const removeButton = entry.isCustom
        ? `<button type="button" class="ghost-btn settings-inline-icon" data-sample-type-delete="${escapeHtml(entry.type)}" ${settingsAttributes({ 'aria-label': 'locations.removeTypeLabel', title: deleteTitle }, { name: entry.label })}${sampleCount > 0 ? ' disabled' : ''}>${sampleCount > 0 ? lockIcon : trashIcon}</button>`
        : '';
      return `
      <li class="settings-location-row">
        <input data-sample-type-label="${escapeHtml(entry.type)}" value="${escapeHtml(entry.label)}" placeholder="${escapeHtml(entry.defaultLabel)}" ${settingsAttributes({ 'aria-label': 'locations.typeLabel' }, { name: entry.defaultLabel })} />
        ${removeButton}
      </li>
    `;
    }).join(''));
    sampleTypeLabelList.querySelectorAll('[data-sample-type-delete]').forEach((button) => {
      button.addEventListener('click', () => deleteSampleType(button.dataset.sampleTypeDelete));
    });
    // ponytail: labels commit on change (blur/Enter), same as location rows
    sampleTypeLabelList.querySelectorAll('[data-sample-type-label]').forEach((input) => {
      input.addEventListener('change', onSaveSampleTypeLabels);
    });
  }

  function onSaveSampleTypeLabels(event) {
    event?.preventDefault();
    const nextLabels = normalizeSampleTypeLabels(state.settings.sampleTypeLabels);
    sampleTypeLabelList?.querySelectorAll('[data-sample-type-label]').forEach((input) => {
      const type = String(input.dataset.sampleTypeLabel || '').trim();
      if (type) {
        nextLabels[type] = String(input.value || '').trim().replace(/\s+/g, ' ') || nextLabels[type];
      }
    });
    state.settings.sampleTypeLabels = normalizeSampleTypeLabels(nextLabels);
    persist();
    renderSettings();
    notifyChanged();
  }

  // Only custom types with no samples can be deleted; built-ins are permanent.
  function deleteSampleType(rawType) {
    const type = String(rawType || '').trim().toLowerCase();
    const entries = getEditableSampleTypeEntries(state.settings);
    const sampleCount = (state.samples || []).filter((sample) => normalizeSampleType(sample?.type) === type).length;
    if (!entries.some((entry) => entry.type === type && entry.isCustom) || sampleCount > 0) {
      renderSampleTypeLabelList();
      return;
    }
    const labels = { ...normalizeSampleTypeLabels(state.settings.sampleTypeLabels) };
    delete labels[type];
    state.settings.sampleTypeLabels = normalizeSampleTypeLabels(labels);
    persist();
    renderSettings();
    notifyChanged();
  }

  function onAddSampleType() {
    const label = String(sampleTypeAddInput?.value || '').trim().replace(/\s+/g, ' ');
    if (!label) {
      return;
    }
    const labels = normalizeSampleTypeLabels(state.settings.sampleTypeLabels);
    if (Object.values(labels).some((existing) => existing.toLowerCase() === label.toLowerCase())) {
      sampleTypeAddInput?.setCustomValidity('A sample type with this name already exists.');
      sampleTypeAddInput?.reportValidity();
      return;
    }
    const type = createCustomSampleTypeId(label, Object.keys(labels));
    state.settings.sampleTypeLabels = normalizeSampleTypeLabels({ ...labels, [type]: label });
    if (sampleTypeAddInput) {
      sampleTypeAddInput.value = '';
      sampleTypeAddInput.setCustomValidity('');
    }
    persist();
    renderSettings();
    notifyChanged();
  }

  function onAddLocation() {
    const value = locationInput.value.trim();
    if (!value) {
      return;
    }
    state.settings.inventoryLocations = Array.isArray(state.settings.inventoryLocations)
      ? state.settings.inventoryLocations
      : [];
    const normalized = value.toLowerCase();
    if (!state.settings.inventoryLocations.some((item) => String(item).trim().toLowerCase() === normalized)) {
      state.settings.inventoryLocations.push(value);
      persist();
      renderSettings();
    }
    locationInput.value = '';
  }

  function onAddSampleInventoryLocation() {
    const value = String(sampleInventoryLocationInput?.value || '').trim().replace(/\s+/g, ' ');
    if (!value) {
      return;
    }
    const locations = getLocations();
    if (!locations.some((location) => String(location || '').trim().toLowerCase() === value.toLowerCase())) {
      locations.push(value);
      state.settings.sampleInventoryLocations = normalizeSampleInventoryLocations(locations);
      persist();
      renderSettings();
      notifyChanged();
    }
    if (sampleInventoryLocationInput) {
      sampleInventoryLocationInput.value = '';
    }
  }

  return {
    onAddLocation,
    onAddSampleInventoryLocation,
    onAddSampleType,
    onSaveSampleTypeLabels,
    renderLocationList,
    renderSampleInventoryLocationList,
    renderSampleTypeLabelList
  };
}
