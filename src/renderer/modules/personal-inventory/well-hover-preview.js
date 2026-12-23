import { attachRailHoverCard } from '../../lib/rail-hover-card.js';
import { normalizeSampleType } from '../../lib/inventory-settings.js';
import { sampleText } from './localization.js';
import { getTypeFields } from './type-fields.js';

export function bindWellHoverPreview(ctx) {
  const { inventorySections } = ctx.elements;
  const { helpers, uiState } = ctx;
  ctx.hideWellHoverPreview = attachRailHoverCard(inventorySections, {
    rowSelector: '[data-well-index]',
    getText(button) {
      if (uiState.cloningSampleId || ctx._dragClone?.active) return '';
      const { section, containerId, wellIndex } = button.dataset;
      const index = Number(wellIndex);
      const container = helpers.getContainer(section, containerId);
      if (!container) return '';
      const samples = helpers.getLinkedSamples(section, containerId, index);
      if (!samples.length) return '';
      const well = helpers.getWellDataForType(container, container.wells?.[index], index);
      const heading = [section, container.name, well.name].filter(Boolean).join(' / ');
      const records = samples.map(sample => {
        const lines = [];
        const add = (key, value) => {
          const text = String(value ?? '').trim();
          if (text) lines.push(`${sampleText(key)}: ${text}`);
        };
        for (const key of ['code', 'name']) add(`editor.${key}`, sample[key]);
        add('editor.type', helpers.getSampleTypeLabel(sample.type));
        for (const key of ['lot', 'concentration']) add(`editor.${key}`, sample[key]);
        const type = normalizeSampleType(sample.type);
        getTypeFields(type).forEach(({ key, options }) => {
          const value = sample.details?.[key];
          add(`field.${type}.${key}`, options?.includes(value) ? sampleText(`option.${value}`) : value);
        });
        add('editor.notes', sample.notes);
        return lines.join('\n');
      });
      return [heading, well.content, ...records].filter(Boolean).join('\n\n');
    }
  });
}
