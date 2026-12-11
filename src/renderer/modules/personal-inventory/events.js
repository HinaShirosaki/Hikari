import { getBoxCategory, isGridBoxContainer } from '../../lib/inventory-containers.js';
import { setSampleText } from './localization.js';
import { bindPlasmidNameSuggestions } from './name-suggestions.js';

function bindBoxCategoryEditor(ctx) {
  const { editBoxCategoryDialog: dialog, inventorySections } = ctx.elements;
  const form = dialog?.querySelector('form');
  if (!form) {
    return;
  }
  const input = form.elements.category;
  let target;

  inventorySections.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-edit-box-category]');
    if (!trigger || dialog.open) {
      return;
    }
    const { section, editBoxCategory: containerId } = trigger.dataset;
    target = { section, containerId };
    input.value = getBoxCategory(ctx.helpers.getContainer(section, containerId));
    dialog.showModal();
  });
  form.querySelector('[data-cancel-box-category]').addEventListener('click', () => dialog.close());
  form.addEventListener('submit', () => {
    const container = target && ctx.helpers.getContainer(target.section, target.containerId);
    const category = input.value.trim();
    if (!container || !isGridBoxContainer(container) || category === getBoxCategory(container)) {
      return;
    }

    if (category) {
      container.category = category;
    } else {
      delete container.category;
    }
    ctx.persist();
    ctx.notifyInventoryChanged();
    ctx.renderSectionNavigation(ctx.uiState.selectedSectionName);

    // Update only the label so the current well editor keeps any unsaved input.
    const trigger = inventorySections.querySelector('[data-edit-box-category]');
    if (trigger?.dataset.section === target.section && trigger.dataset.editBoxCategory === target.containerId) {
      setSampleText(trigger.querySelector('span'), category ? 'container.category' : 'action.setBoxCategory', { category });
    }
  });
}

export function bindPersonalInventoryEvents(ctx) {
  bindPlasmidNameSuggestions(ctx.elements.inventorySections, ctx.state);
  bindBoxCategoryEditor(ctx);
  const {
    addContainerOverlay,
    addContainerTypeSelect,
    addContainerForm,
    addContainerCloseBtn,
    addContainerCancelBtn
  } = ctx.elements;
  const rootDocument = addContainerForm?.ownerDocument || globalThis.document || null;

  function closeAddContainerDialog() {
    ctx.resetAddContainerForm();
    ctx.setAddContainerFormOpen(false);
  }
  addContainerOverlay?.addEventListener('click', (event) => {
    if (event.target === addContainerOverlay) {
      closeAddContainerDialog();
    }
  });
  addContainerTypeSelect?.addEventListener('change', ctx.renderAddContainerTypeFields);
  addContainerForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    ctx.addContainerFromForm();
  });
  [addContainerCloseBtn, addContainerCancelBtn].forEach((button) => {
    button?.addEventListener('click', closeAddContainerDialog);
  });
  rootDocument?.addEventListener?.('keydown', (event) => {
    if (event.key === 'Escape' && ctx.uiState.isAddContainerFormOpen) {
      closeAddContainerDialog();
    }
  });
}
