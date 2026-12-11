// Register only main-process validated sources. Host access follows the same
// opt-in policy as GitHub plugins. Reload is left to the user so the active
// agent turn and unsaved work are not interrupted.
export function installPluginCreation({ api, state, persist, onChanged = () => {} } = {}) {
  return api?.onPluginCreationRequest?.(async request => {
    let result;
    try {
      if (!request?.id || !Number.isFinite(request.deadline) || Date.now() > request.deadline) {
        throw new Error('Plugin installation request expired. Retry the same request_id.');
      }
      const { ok, ...plugin } = request.plugin || {};
      if (!ok || !plugin.id || !plugin.path || !plugin.entryUrl || plugin.embedUrl || plugin.service) {
        throw new Error('Expected a validated local plugin.');
      }
      const plugins = Array.isArray(state.settings?.plugins) ? state.settings.plugins : [];
      const existing = plugins.find(item => item.id === plugin.id);
      if (existing && existing.path !== plugin.path) throw new Error('A plugin with this id is already installed. Choose a different id.');
      const enabled = existing ? existing.enabled !== false : !plugin.permissions?.length;
      if (!existing) {
        const previous = state.settings.plugins;
        state.settings.plugins = [...plugins, { ...plugin, enabled }];
        try {
          const saved = await persist();
          if (saved?.ok === false) throw new Error(saved.error || 'Could not save plugin settings.');
        } catch (error) {
          state.settings.plugins = previous;
          // Restore the local cache too if a subsequent durable save failed.
          try { await persist(); } catch { /* Keep the original save failure. */ }
          throw error;
        }
      }
      result = { ok: true, status: 'installed', installed: true, enabled, reload_required: true,
        host_access_review_required: !enabled && Boolean(plugin.permissions?.length),
        next_step: enabled ? 'Reload App in Settings → Plugins, then open the plugin.'
          : 'Review host access in Settings → Plugins, switch the plugin on, then Reload App.' };
      try { onChanged(); } catch { /* A Settings refresh must not undo a saved installation. */ }
    } catch (error) {
      result = { ok: false, status: 'installation_failed', installed: false, error: error.message };
    }
    api?.respondToPluginCreationRequest?.({ id: request?.id, result });
  });
}
