import "./localization.js";
import { createPresentation } from "../../lib/i18n/presentation.js";
const i18nUi = createPresentation("settings");
import {
  DEFAULT_AGENT_LLM_PROVIDER as DEFAULT_LLM_PROVIDER
} from '../codex-model-catalog.generated.js';
import { createExternalSkillsController } from './external-skills-controller.js';
import { createPluginsController } from './plugins-controller.js';
import { createLlmModelCatalog } from './llm-model-catalog.js';
import { createMcpToolsController } from './mcp-tools-controller.js';
import { createFileAccessSettings } from './file-access-controller.js';
import { createUpdateSettings } from './update-controller.js';
import { createTutorialSettings } from './tutorial-controller.js';
import { getSettingsElements } from './dom.js';
import { escapeHtml } from '../../lib/html.js';
import { showTransientNotice } from '../../lib/notify.js';
import { createSampleInventorySettingsController } from './sample-inventory-controller.js';
import {
  normalizeAppearanceMode
} from '../app-state/appearance.js';
import { applyAppearanceToDocument } from '../../app/appearance.js';
import { i18n, normalizeLocale } from '../../lib/i18n/index.js';
import { createCodexAccountSettings } from './codex-account.js';
import { createPreferredJournalSettings } from './preferred-journals.js';
import { createNotebookPdfSettingsController } from './notebook-pdf-controller.js';
import { createSettingsFormPresentation } from './form-presentation.js';
import { translateTree } from '../../lib/i18n/dom.js';
import './localization.js';

export function initSettings({
  state,
  persist,
  onStoragePathSaved,
  onReloadRequested,
  onSampleInventorySettingsChanged,
  document: rootDocument = globalThis?.document || null,
  windowObject = globalThis?.window || null
}) {
  const document = rootDocument;
  const window = windowObject;
  const {
    settingsNavItems,
    settingsPanels,
    appearanceForm,
    settingLanguage,
    settingFontSize,
    settingMode,
    storageForm,
    settingStoragePath,
    selectStoragePathBtn,
    startupForm,
    openLogsFolderBtn,
    openThirdPartyNoticesBtn,
    openTutorialBtn,
    settingTutorialStatus,
    checkTutorialUpdateBtn,
    installTutorialUpdateBtn,
    settingUpdateStatus,
    checkUpdatesBtn,
    installUpdateBtn,
    settingStartupDefaultView,
    settingStartupRememberLastView,
    notebookPdfForm,
    settingNotebookPdfPageSize,
    settingNotebookPdfStapleEdge,
    llmForm,
    settingModel,
    settingReasoningEffort,
    settingCodexAuthControls,
    settingCodexStatus,
    settingCodexUsage,
    settingCodexUsageStatus,
    refreshCodexUsageBtn,
    settingCodexInstall,
    settingCodexInstallCommand,
    settingCodexInstallHelp,
    copyCodexInstallCommandBtn,
    checkCodexCliBtn,
    startCodexLoginBtn,
    clearCodexLoginBtn,
    copyCodexDesktopMcpPromptBtn,
    settingCodexDesktopPreview,
    settingCodexDesktopPrompt,
    codexSettingsTabs,
    codexSettingsPanels,
    settingCodexDesktopMcpStatus,
    settingMcpToolsList,
    settingAgentExternalSkillsEnabled,
    settingExternalSkillsRefreshBtn,
    settingExternalSkillsList,
    pluginsAddBtn,
    pluginsGitHubForm,
    pluginsGitHubUrl,
    pluginsGitHubInstallBtn,
    pluginsReloadBtn,
    pluginsStatus,
    pluginsList,
    locationInput,
    locationAddBtn,
    locationList,
    sampleInventoryLocationInput,
    sampleInventoryLocationAddBtn,
    sampleInventoryLocationList,
    sampleTypeLabelsForm,
    sampleTypeAddInput,
    sampleTypeAddBtn,
    sampleTypeLabelList,
    preferredJournalForm,
    settingPreferredJournal,
    preferredJournalList,
    clearPreferredJournalBtn
  } = getSettingsElements(document);
  const llmModelCatalog = createLlmModelCatalog();
  const formPresentation = createSettingsFormPresentation({
    document,
    onRestoreModel: (reasoning) => renderReasoningEffortOptions(
      DEFAULT_LLM_PROVIDER, settingModel?.value || '', reasoning
    )
  });
  let activeSettingsPanel = settingsNavItems[0]?.dataset.settingsTarget || 'appearance';
  const notebookPdfController = createNotebookPdfSettingsController({
    state,
    persist,
    pageSizeInput: settingNotebookPdfPageSize,
    stapleEdgeInput: settingNotebookPdfStapleEdge
  });
  const mcpToolsController = createMcpToolsController({
    state,
    persist,
    listElement: settingMcpToolsList,
    escapeHtml
  });
  const fileAccessSettings = createFileAccessSettings({
    api: window?.hikariApi,
    element: document?.getElementById?.('setting-agent-file-access'),
    escapeHtml
  });
  const updateSettings = createUpdateSettings({
    api: window?.hikariApi,
    statusElement: settingUpdateStatus,
    checkButton: checkUpdatesBtn,
    installButton: installUpdateBtn
  });
  const tutorialSettings = createTutorialSettings({
    api: window?.hikariApi,
    statusElement: settingTutorialStatus,
    openButton: openTutorialBtn,
    checkButton: checkTutorialUpdateBtn,
    updateButton: installTutorialUpdateBtn,
    onOpenError: (error) => showTransientNotice(error || i18nUi.message("Could not open the tutorial."), { type: 'error' })
  });
  const externalSkillsController = createExternalSkillsController({
    state,
    persist,
    api: window.hikariApi || null,
    enabledInput: settingAgentExternalSkillsEnabled,
    listElement: settingExternalSkillsList,
    escapeHtml
  });
  const pluginsController = createPluginsController({
    state,
    persist,
    api: window.hikariApi || null,
    statusElement: pluginsStatus,
    listElement: pluginsList,
    githubUrlInput: pluginsGitHubUrl,
    githubInstallButton: pluginsGitHubInstallBtn,
    addButton: pluginsAddBtn,
    reloadButton: pluginsReloadBtn,
    windowObject: window,
    escapeHtml
  });
  const sampleInventoryController = createSampleInventorySettingsController({
    state,
    persist,
    elements: {
      locationInput,
      locationList,
      sampleInventoryLocationInput,
      sampleInventoryLocationList,
      sampleTypeAddInput,
      sampleTypeLabelList
    },
    escapeHtml,
    renderSettings: renderForms,
    onSettingsChanged: onSampleInventorySettingsChanged
  });
  const {
    renderCodexStatus,
    refreshCodexLoginStatus,
    refreshCodexUsage,
    onStartCodexLogin,
    onClearCodexLogin,
    onCopyCodexDesktopMcpPrompt,
    onCopyCodexInstallCommand,
    onSaveLlmSettings,
    onModelChanged,
    refreshCodexCatalog
  } = createCodexAccountSettings({
    state,
    persist,
    llmModelCatalog,
    renderForms: () => renderForms(),
    renderReasoningEffortOptions: (...args) => renderReasoningEffortOptions(...args),
    settingCodexStatus,
    settingCodexUsage,
    settingCodexUsageStatus,
    refreshCodexUsageBtn,
    settingCodexInstall,
    settingCodexInstallCommand,
    settingCodexInstallHelp,
    copyCodexInstallCommandBtn,
    checkCodexCliBtn,
    settingCodexAuthControls,
    settingCodexDesktopMcpStatus,
    settingModel,
    settingReasoningEffort,
    startCodexLoginBtn,
    clearCodexLoginBtn,
    copyCodexDesktopMcpPromptBtn,
    settingCodexDesktopPreview,
    settingCodexDesktopPrompt
  });
  const {
    renderPreferredJournal,
    onSavePreferredJournal,
    onClearPreferredJournal,
    onPreferredJournalListClick,
    onPreferredJournalListKeydown
  } = createPreferredJournalSettings({
    state,
    persist,
    settingPreferredJournal,
    preferredJournalList
  });

  function activateCodexTab(tab) {
    codexSettingsTabs.forEach((item) => {
      const selected = item === tab;
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
    });
    codexSettingsPanels.forEach((panel) => {
      panel.hidden = panel.id !== tab.getAttribute('aria-controls');
    });
  }
  codexSettingsTabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activateCodexTab(tab));
    tab.addEventListener('keydown', (event) => {
      const offsets = { ArrowRight: 1, ArrowLeft: -1, Home: -index, End: codexSettingsTabs.length - 1 - index };
      if (!(event.key in offsets)) return;
      event.preventDefault();
      const next = codexSettingsTabs[(index + offsets[event.key] + codexSettingsTabs.length) % codexSettingsTabs.length];
      activateCodexTab(next);
      next.focus();
    });
  });

  settingsNavItems.forEach((item) => {
    item.addEventListener('click', () => {
      activateSettingsPanel(item.dataset.settingsTarget);
    });
  });
  formPresentation.bind(appearanceForm, onSaveAppearance);
  storageForm.addEventListener('submit', onSaveStoragePath);
  selectStoragePathBtn?.addEventListener('click', onSelectStoragePath);
  formPresentation.bind(startupForm, onSaveStartupSettings);
  openLogsFolderBtn?.addEventListener('click', async () => {
    const result = await window.hikariApi?.openLogsFolder?.();
    if (result && result.ok === false) {
      showTransientNotice((((((result.error || i18nUi.message("Could not open the logs folder.")))))), { type: 'error' });
    }
  });
  openThirdPartyNoticesBtn?.addEventListener('click', async () => {
    const result = await window.hikariApi?.openThirdPartyNotices?.();
    if (result && result.ok === false) {
      showTransientNotice((((((result.error || i18nUi.message("Could not open the third-party notices.")))))), { type: 'error' });
    }
  });
  formPresentation.bind(notebookPdfForm, notebookPdfController.save);
  formPresentation.bind(llmForm, onSaveLlmSettings);
  settingModel?.addEventListener('input', onModelChanged);
  settingModel?.addEventListener('change', onModelChanged);
  startCodexLoginBtn?.addEventListener('click', onStartCodexLogin);
  copyCodexInstallCommandBtn?.addEventListener('click', onCopyCodexInstallCommand);
  checkCodexCliBtn?.addEventListener('click', () => { void refreshCodexLoginStatus(); });
  refreshCodexUsageBtn?.addEventListener('click', () => { void refreshCodexUsage(); });
  clearCodexLoginBtn?.addEventListener('click', onClearCodexLogin);
  copyCodexDesktopMcpPromptBtn?.addEventListener('click', () => {
    void onCopyCodexDesktopMcpPrompt();
  });
  settingAgentExternalSkillsEnabled?.addEventListener('change', externalSkillsController.onGlobalEnabledChanged);
  settingExternalSkillsRefreshBtn?.addEventListener('click', () => {
    void externalSkillsController.refresh();
  });
  pluginsAddBtn?.addEventListener('click', () => {
    void pluginsController.onAddPlugin();
  });
  pluginsGitHubForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    void pluginsController.onInstallFromGitHub();
  });
  pluginsReloadBtn?.addEventListener('click', () => {
    onReloadRequested?.();
  });
  function bindAddControl(input, button, add) {
    button?.addEventListener('click', add);
    input?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        add();
      }
    });
  }
  bindAddControl(locationInput, locationAddBtn, sampleInventoryController.onAddLocation);
  bindAddControl(sampleInventoryLocationInput, sampleInventoryLocationAddBtn, sampleInventoryController.onAddSampleInventoryLocation);
  bindAddControl(sampleTypeAddInput, sampleTypeAddBtn, sampleInventoryController.onAddSampleType);
  sampleTypeLabelsForm?.addEventListener('submit', sampleInventoryController.onSaveSampleTypeLabels);
  preferredJournalForm?.addEventListener('submit', onSavePreferredJournal);
  preferredJournalList?.addEventListener('click', onPreferredJournalListClick);
  preferredJournalList?.addEventListener('keydown', onPreferredJournalListKeydown);
  clearPreferredJournalBtn?.addEventListener('click', onClearPreferredJournal);
  window.addEventListener('focus', () => {
    void refreshCodexLoginStatus();
  });
  void externalSkillsController.refresh();
  window.hikariApi?.onCodexCliUpdated?.(() => { void refreshCodexLoginStatus(); });
  void refreshCodexCatalog();
  void refreshCodexLoginStatus();
  activateSettingsPanel(activeSettingsPanel);

  function activateSettingsPanel(panelId) {
    // Preserve callers using the former sample inventory section.
    panelId = { 'sample-inventory': 'locations' }[panelId] || panelId;
    activeSettingsPanel = settingsPanels.some((panel) => panel.dataset.settingsPanel === panelId)
      ? panelId
      : activeSettingsPanel;
    // Codex writes its model list on its first run; pick it up without a restart.
    if (activeSettingsPanel === 'llm') void refreshCodexCatalog();

    settingsNavItems.forEach((item) => {
      const isActive = item.dataset.settingsTarget === activeSettingsPanel;
      item.classList.toggle('is-active', isActive);
      item.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      if (isActive) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });

    settingsPanels.forEach((panel) => {
      panel.hidden = panel.dataset.settingsPanel !== activeSettingsPanel;
    });

    if (activeSettingsPanel === 'llm') {
      void refreshCodexLoginStatus();
    }
    if (activeSettingsPanel === 'updates') void updateSettings.refresh();
    if (activeSettingsPanel === 'tutorial') void tutorialSettings.refresh();
    if (
      activeSettingsPanel === 'skills'
      && !externalSkillsController.hasDiscoveredSkills()
      && !externalSkillsController.isLoading()
    ) {
      void externalSkillsController.refresh();
    }
  }

  function syncCodexSettingsFromCatalog() {
    if (!llmModelCatalog.hasCodexModels()) {
      return false;
    }
    const llm = state.settings?.llm && typeof state.settings.llm === 'object'
      ? state.settings.llm
      : {};
    const provider = DEFAULT_LLM_PROVIDER;

    const currentModel = String(llm.model || '').trim();
    const nextModel = currentModel
      ? llmModelCatalog.normalizeModel(provider, currentModel)
      : currentModel;
    const nextReasoningEffort = llmModelCatalog.normalizeReasoning(
      provider,
      nextModel,
      llm.reasoningEffort
    );
    if (nextModel === currentModel && nextReasoningEffort === String(llm.reasoningEffort || '').trim().toLowerCase()) {
      return false;
    }

    state.settings.llm = {
      ...state.settings.llm,
      provider,
      model: nextModel,
      reasoningEffort: nextReasoningEffort
    };
    return true;
  }

  function renderModelOptions(provider, selectedModel = '') {
    if (!settingModel) {
      return;
    }
    const modelOptions = llmModelCatalog.getModelOptions(provider);
    const selected = String(selectedModel || '').trim();
    // Keep a saved choice visible even when Codex has not listed it (yet).
    if (selected && !modelOptions.some((entry) => entry.value === selected)) {
      modelOptions.push({ value: selected, label: selected });
    }
    i18nUi.setText(settingModel, '');

    const defaultOption = document.createElement('option');
    defaultOption.value = '';
    i18nUi.setText(defaultOption, i18nUi.message("Use the default model"));
    settingModel.append(defaultOption);

    modelOptions.forEach((entry) => {
      const option = document.createElement('option');
      option.value = entry.value;
      i18nUi.setText(option, (entry.label || entry.value));
      settingModel.append(option);
    });
    settingModel.value = String(selectedModel || '').trim();
  }

  function renderReasoningEffortOptions(provider, model, selectedReasoningEffort = '') {
    if (!settingReasoningEffort) {
      return;
    }

    const modelConfig = llmModelCatalog.getModelConfig(provider, model);
    const supported = Array.isArray(modelConfig?.reasoningEfforts) ? modelConfig.reasoningEfforts : [];
    const normalizedSelected = llmModelCatalog.normalizeReasoning(provider, model, selectedReasoningEffort);
    i18nUi.setText(settingReasoningEffort, '');

    const defaultOption = document.createElement('option');
    defaultOption.value = '';
    if (supported.length) {
      const fallbackLabel = String(modelConfig?.defaultReasoningEffort || supported[0] || '').trim();
      i18nUi.setText(defaultOption, (fallbackLabel ? i18nUi.message("Default ({p0})", { p0: fallbackLabel }) : i18nUi.message("Default")));
    } else {
      i18nUi.setText(defaultOption, i18nUi.message("Not configurable for this model"));
    }
    settingReasoningEffort.append(defaultOption);

    supported.forEach((effort) => {
      const option = document.createElement('option');
      option.value = effort;
      i18nUi.setText(option, effort);
      settingReasoningEffort.append(option);
    });

    settingReasoningEffort.disabled = supported.length === 0;
    settingReasoningEffort.value = normalizedSelected;
  }

  function refreshLlmModelAndReasoningFields(provider, selectedReasoningEffort = '') {
    renderModelOptions(provider, settingModel?.value || '');
    renderReasoningEffortOptions(provider, settingModel?.value || '', selectedReasoningEffort);
  }

  function renderForms() {
    translateTree(document.getElementById('setting-view'));
    const drafts = formPresentation.captureDrafts();
    const didSyncCodexSettings = syncCodexSettingsFromCatalog();
    const appearance = state.settings.appearance;
    const llm = state.settings.llm;

    settingFontSize.value = String(appearance.fontSize || 16);
    settingMode.value = appearance.mode || 'day';
    if (settingLanguage) settingLanguage.value = normalizeLocale(state.settings.locale);

    settingStoragePath.value = state.settings.storagePath || '';
    if (settingStartupDefaultView) {
      const startupDefaultViewId = String(state.settings.startup?.defaultViewId || 'home-view');
      const hasOption = [...settingStartupDefaultView.options].some((option) => option.value === startupDefaultViewId);
      settingStartupDefaultView.value = hasOption ? startupDefaultViewId : 'home-view';
    }
    if (settingStartupRememberLastView) {
      settingStartupRememberLastView.checked = state.settings.startup?.rememberLastView === true;
    }
    notebookPdfController.render();
    const llmProvider = DEFAULT_LLM_PROVIDER;
    settingModel.value = llm.model || '';
    refreshLlmModelAndReasoningFields(llmProvider, llm.reasoningEffort);
    if (settingAgentExternalSkillsEnabled) {
      settingAgentExternalSkillsEnabled.checked = state.settings?.agent?.externalSkillsEnabled !== false;
    }
    renderCodexStatus();
    mcpToolsController.render();
    void fileAccessSettings.render();
    externalSkillsController.render();
    pluginsController.render();
    sampleInventoryController.renderLocationList();
    sampleInventoryController.renderSampleInventoryLocationList();
    sampleInventoryController.renderSampleTypeLabelList();
    renderPreferredJournal();
    formPresentation.rendered(drafts);
    if (didSyncCodexSettings) {
      persist();
    }
  }

  function applyAppearance() {
    const appearance = state.settings.appearance;
    applyAppearanceToDocument(appearance, document, 16);
    window.dispatchEvent(new CustomEvent('hikari:appearance-changed'));
  }

  function onSaveAppearance(event) {
    event.preventDefault();

    state.settings.locale = normalizeLocale(settingLanguage?.value || state.settings.locale);
    state.settings.appearance = {
      ...state.settings.appearance,
      fontSize: Number(settingFontSize.value) || 16,
      mode: normalizeAppearanceMode(settingMode.value)
    };

    persist();
    i18n.setLocale(state.settings.locale);
    applyAppearance();
  }

  async function onSaveStoragePath(event) {
    event.preventDefault();
    await saveStoragePath(settingStoragePath.value);
  }

  async function onSelectStoragePath() {
    if (!window.hikariApi?.pickStorageDirectory) {
      return;
    }

    const result = await window.hikariApi.pickStorageDirectory(settingStoragePath.value);
    if (!result?.ok || !result.path) {
      return;
    }

    settingStoragePath.value = result.path;
    await saveStoragePath(result.path);
  }

  // Switching to a different storage folder is a workspace switch: the core
  // (onStoragePathSaved) imports that folder and resets in-memory data to it.
  // If the switch fails, the field reverts to the old path. Every outcome
  // announces hikari:storage-changed so plugins re-read their context.
  async function saveStoragePath(path) {
    const nextPath = String(path || '').trim();
    const previousPath = String(state.settings?.storagePath || '').trim();
    const rootChanged = nextPath !== previousPath;
    if (!nextPath) {
      state.settings.storagePath = '';
      persist();
      window.dispatchEvent(new CustomEvent('hikari:storage-changed'));
      return;
    }
    if (typeof onStoragePathSaved !== 'function') {
      state.settings.storagePath = nextPath;
      persist();
      window.dispatchEvent(new CustomEvent('hikari:storage-changed'));
      return;
    }
    const result = await onStoragePathSaved(nextPath, {
      resetWorkspace: rootChanged,
      previousStoragePath: previousPath
    });
    if (!result?.ok && rootChanged && result?.refreshed !== true && settingStoragePath) {
      settingStoragePath.value = previousPath;
    }
    window.dispatchEvent(new CustomEvent('hikari:storage-changed'));
  }

  function onSaveStartupSettings(event) {
    event.preventDefault();
    state.settings.startup = {
      defaultViewId: String(settingStartupDefaultView?.value || 'home-view').trim() || 'home-view',
      rememberLastView: settingStartupRememberLastView?.checked === true
    };
    persist();
  }

  return { renderForms, applyAppearance, activateSettingsPanel };
}
