import "./localization.js";
import { createPresentation } from "../../lib/i18n/presentation.js";
const i18nUi = createPresentation("settings");
import { HIKARI_MCP_TOOL_CATALOG } from '../../../shared/hikari-mcp-tool-catalog.mjs';
export { HIKARI_MCP_TOOL_CATALOG };

const HIKARI_MCP_TOOL_NAMES = new Set(HIKARI_MCP_TOOL_CATALOG.map((tool) => tool.name));

function normalizeDisabledNames(value = []) {
  if (!Array.isArray(value)) {
    return [];
  }
  const disabled = new Set(
    value
      .map((item) => String(item || '').trim())
      .filter((name) => HIKARI_MCP_TOOL_NAMES.has(name))
  );
  return HIKARI_MCP_TOOL_CATALOG.map((tool) => tool.name).filter((name) => disabled.has(name));
}

export function createMcpToolsController({
  state,
  persist,
  listElement,
  escapeHtml
}) {
  function getAgentSettings() {
    const current = state.settings?.agent && typeof state.settings.agent === 'object'
      ? state.settings.agent
      : {};
    state.settings.agent = {
      ...current,
      disabledMcpToolNames: normalizeDisabledNames(
        current.disabledMcpToolNames || current.disabled_mcp_tool_names
      )
    };
    delete state.settings.agent.disabled_mcp_tool_names;
    return state.settings.agent;
  }

  function setToolEnabled(toolName = '', enabled = true) {
    const cleanName = String(toolName || '').trim();
    if (!HIKARI_MCP_TOOL_NAMES.has(cleanName)) {
      return;
    }
    const settings = getAgentSettings();
    const disabled = new Set(settings.disabledMcpToolNames);
    if (enabled) {
      disabled.delete(cleanName);
    } else {
      disabled.add(cleanName);
    }
    state.settings.agent = {
      ...settings,
      disabledMcpToolNames: HIKARI_MCP_TOOL_CATALOG
        .map((tool) => tool.name)
        .filter((name) => disabled.has(name))
    };
    persist();
    render();
  }

  function render() {
    if (!listElement) {
      return;
    }
    const disabled = new Set(getAgentSettings().disabledMcpToolNames);
    i18nUi.setHtml(listElement, HIKARI_MCP_TOOL_CATALOG.map((tool) => {
      const enabled = !disabled.has(tool.name);
      const relatedSkillNote = tool.relatedSkillName
        ? `<p class="small-note">${i18nUi.html("Also controls official skill:")} ${escapeHtml(tool.relatedSkillName)}.</p>`
        : '';
      return `
        <div class="settings-skill-row settings-mcp-tool-row">
          <div class="settings-skill-main">
            <div class="settings-skill-title">
              <span>${escapeHtml(tool.label)}</span>
              <span class="settings-skill-command">${escapeHtml(tool.name)}</span>
            </div>
            <p class="small-note settings-skill-description">${escapeHtml(tool.description)}</p>
            ${relatedSkillNote}
          </div>
          <label class="settings-skill-toggle">
            <input type="checkbox" data-mcp-tool-toggle data-tool-name="${escapeHtml(tool.name)}" ${i18nUi.attributeMessage("aria-label", i18nUi.message("{p0} enabled", { p0: tool.label }))} ${enabled ? 'checked' : ''} />
            <span>${i18nUi.render((enabled ? 'On' : i18nUi.message("Off")))}</span>
          </label>
        </div>
      `;
    }).join(''));

    listElement.querySelectorAll('[data-mcp-tool-toggle]').forEach((input) => {
      input.addEventListener('change', () => {
        setToolEnabled(input.dataset.toolName, input.checked === true);
      });
    });
  }

  return {
    render,
    setToolEnabled
  };
}
