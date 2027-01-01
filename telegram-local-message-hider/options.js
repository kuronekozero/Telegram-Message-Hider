/**
 * Telegram Message Hider — Options Page Controller
 */
(function () {
  'use strict';

  const { Constants, Timer, Filtering, Storage } = globalThis.TLMH;
  const storageClient = Storage.createStorageClient();

  const els = {
    globalToast: document.getElementById('global-toast'),
    enabled: document.getElementById('opt-enabled'),
    delayValue: document.getElementById('opt-delay-value'),
    delayUnit: document.getElementById('opt-delay-unit'),
    delaySave: document.getElementById('opt-delay-save'),
    delayError: document.getElementById('opt-delay-error'),
    filterMode: document.getElementById('opt-filter-mode'),
    scope: document.getElementById('opt-scope'),
    messageMode: document.getElementById('opt-message-mode'),
    viewingOnly: document.getElementById('opt-viewing-only'),
    countdown: document.getElementById('opt-countdown'),
    countdownOpacity: document.getElementById('opt-countdown-opacity'),
    countdownOpacityValue: document.getElementById('opt-countdown-opacity-value'),
    countdownPreview: document.getElementById('opt-countdown-preview'),
    preview: document.getElementById('opt-preview'),
    excludeCount: document.getElementById('exclude-count'),
    excludePeerInput: document.getElementById('exclude-peer-input'),
    excludeLabelInput: document.getElementById('exclude-label-input'),
    excludeAddBtn: document.getElementById('exclude-add-btn'),
    excludeModeHint: document.getElementById('exclude-mode-hint'),
    excludeError: document.getElementById('exclude-error'),
    excludeList: document.getElementById('exclude-list'),
    includeCount: document.getElementById('include-count'),
    includePeerInput: document.getElementById('include-peer-input'),
    includeLabelInput: document.getElementById('include-label-input'),
    includeAddBtn: document.getElementById('include-add-btn'),
    includeModeHint: document.getElementById('include-mode-hint'),
    includeError: document.getElementById('include-error'),
    includeList: document.getElementById('include-list'),
    historySummary: document.getElementById('history-summary'),
    historyBar: document.getElementById('history-bar'),
    historyByChat: document.getElementById('history-by-chat'),
    clearHistoryBtn: document.getElementById('clear-history-btn'),
    exportBtn: document.getElementById('export-btn'),
    importMode: document.getElementById('import-mode'),
    importFile: document.getElementById('import-file'),
    ioFeedback: document.getElementById('io-feedback'),
  };

  let settings = Storage.normalizeSettings(Constants.DEFAULT_SETTINGS);
  let records = {};
  let recordOrder = [];
  let toastTimer = null;

  function notify(text) {
    els.globalToast.textContent = text;
    els.globalToast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.globalToast.classList.add('hidden'), 3000);
  }

  async function savePatch(patch) {
    settings = await storageClient.saveSettings({ ...settings, ...patch });
    renderAll();
  }

  function renderChatList(container, list, listKey) {
    container.innerHTML = '';
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No chats added yet.';
      container.appendChild(empty);
      return;
    }

    for (const item of list) {
      const row = document.createElement('div');
      row.className = 'chat-row';

      const main = document.createElement('div');
      main.className = 'chat-row-main';

      const title = document.createElement('div');
      title.className = 'chat-row-title';
      title.textContent = item.label;

      const sub = document.createElement('div');
      sub.className = 'chat-row-sub mono';
      sub.textContent = `Peer ID: ${item.peerId} · ${item.chatType || 'unknown'}`;

      main.appendChild(title);
      main.appendChild(sub);

      const actions = document.createElement('div');
      actions.className = 'chat-row-actions';

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'btn btn-secondary btn-sm';
      renameBtn.textContent = 'Rename';
      renameBtn.addEventListener('click', async () => {
        const nextName = window.prompt('Enter local label for this chat:', item.label);
        if (nextName === null) return;
        const res = Filtering.renameChatInList(settings[listKey], item.peerId, nextName);
        if (!res.ok) {
          notify(res.error);
          return;
        }
        await savePatch({ [listKey]: res.list });
        notify('Updated chat label.');
      });

      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.className = 'btn btn-secondary btn-sm';
      restoreBtn.textContent = 'Restore hidden';
      restoreBtn.addEventListener('click', async () => {
        const res = await chrome.runtime.sendMessage({
          type: Constants.MESSAGE_TYPES.RESTORE_CHAT,
          chatPeerId: item.peerId,
        });
        const loaded = await storageClient.loadAll();
        records = loaded.records;
        renderHistory();
        notify(`Restored ${(res && res.removedCount) || 0} records for ${item.label}.`);
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn-secondary btn-sm';
      removeBtn.textContent = 'Remove';
      removeBtn.addEventListener('click', async () => {
        await savePatch({
          [listKey]: Filtering.removeChatFromList(settings[listKey], item.peerId),
        });
        notify(`Removed ${item.label}. Existing hidden messages stay hidden.`);
      });

      actions.appendChild(renameBtn);
      actions.appendChild(restoreBtn);
      actions.appendChild(removeBtn);

      row.appendChild(main);
      row.appendChild(actions);
      container.appendChild(row);
    }
  }

  function renderHistory() {
    const stats = Storage.getRecordStats(records);
    els.historySummary.textContent = `${stats.total.toLocaleString()} / ${stats.limit.toLocaleString()} records · ${stats.hidden.toLocaleString()} hidden · ${stats.pending.toLocaleString()} pending`;
    const pct = Math.min(100, (stats.total / stats.limit) * 100);
    els.historyBar.style.width = `${pct}%`;

    els.historyByChat.innerHTML = '';
    if (!stats.byChat.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No locally hidden or pending message records stored.';
      els.historyByChat.appendChild(empty);
      return;
    }

    for (const chat of stats.byChat) {
      const row = document.createElement('div');
      row.className = 'chat-row';

      const main = document.createElement('div');
      main.className = 'chat-row-main';

      const title = document.createElement('div');
      title.className = 'chat-row-title';
      title.textContent = chat.chatTitle || `Chat ${chat.chatPeerId}`;

      const sub = document.createElement('div');
      sub.className = 'chat-row-sub tabular';
      sub.textContent = `Peer ID: ${chat.chatPeerId} · ${chat.hidden} hidden · ${chat.pending} pending`;

      main.appendChild(title);
      main.appendChild(sub);

      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.className = 'btn btn-secondary btn-sm';
      restoreBtn.textContent = 'Restore chat';
      restoreBtn.addEventListener('click', async () => {
        const res = await chrome.runtime.sendMessage({
          type: Constants.MESSAGE_TYPES.RESTORE_CHAT,
          chatPeerId: chat.chatPeerId,
        });
        const loaded = await storageClient.loadAll();
        records = loaded.records;
        renderHistory();
        notify(`Restored ${(res && res.removedCount) || 0} records.`);
      });

      row.appendChild(main);
      row.appendChild(restoreBtn);
      els.historyByChat.appendChild(row);
    }
  }

  function renderAll() {
    els.enabled.checked = settings.enabled;
    const parts = Timer.splitDuration(settings.delayMs);
    els.delayValue.value = String(parts.value);
    els.delayUnit.value = parts.unit;
    els.filterMode.value = settings.filterMode;
    els.scope.value = settings.scope;
    els.messageMode.value = settings.messageMode;
    els.viewingOnly.checked = settings.onlyCountWhenViewingChat;
    els.countdown.checked = settings.showCountdown;
    const opacity = Storage.normalizeCountdownOpacity(settings.countdownOpacity);
    const pct = Math.round(opacity * 100);
    els.countdownOpacity.value = String(pct);
    els.countdownOpacityValue.textContent = `${pct}%`;
    els.countdownPreview.style.opacity = String(opacity);
    els.countdownOpacity.disabled = !settings.showCountdown;
    els.preview.checked = settings.hideSidebarPreview;

    els.excludeCount.textContent = `${settings.excludeList.length} chat${settings.excludeList.length === 1 ? '' : 's'}`;
    els.includeCount.textContent = `${settings.includeList.length} chat${settings.includeList.length === 1 ? '' : 's'}`;

    const showExcludeHint =
      settings.excludeList.length > 0 && settings.filterMode !== Constants.FILTER_MODES.EXCLUDE_LIST;
    els.excludeModeHint.classList.toggle('hidden', !showExcludeHint);
    els.excludeModeHint.textContent = showExcludeHint
      ? 'Inactive right now. Set Filtering mode to All Chats Except Excluded for this list to apply.'
      : '';

    const showIncludeHint =
      settings.includeList.length > 0 && settings.filterMode !== Constants.FILTER_MODES.INCLUDE_LIST;
    els.includeModeHint.classList.toggle('hidden', !showIncludeHint);
    els.includeModeHint.textContent = showIncludeHint
      ? 'Inactive right now. Set Filtering mode to Only Included Chats for this list to apply.'
      : '';

    renderChatList(els.excludeList, settings.excludeList, 'excludeList');
    renderChatList(els.includeList, settings.includeList, 'includeList');
    renderHistory();
  }

  function bindEvents() {
    els.enabled.addEventListener('change', () => savePatch({ enabled: els.enabled.checked }));
    els.filterMode.addEventListener('change', () => savePatch({ filterMode: els.filterMode.value }));
    els.scope.addEventListener('change', () => savePatch({ scope: els.scope.value }));
    els.messageMode.addEventListener('change', () => savePatch({ messageMode: els.messageMode.value }));
    els.viewingOnly.addEventListener('change', () => savePatch({ onlyCountWhenViewingChat: els.viewingOnly.checked }));
    els.countdown.addEventListener('change', () => savePatch({ showCountdown: els.countdown.checked }));
    els.countdownOpacity.addEventListener('input', () => {
      const opacity = Number(els.countdownOpacity.value) / 100;
      els.countdownOpacityValue.textContent = `${els.countdownOpacity.value}%`;
      els.countdownPreview.style.opacity = String(opacity);
    });
    els.countdownOpacity.addEventListener('change', () => {
      savePatch({ countdownOpacity: Number(els.countdownOpacity.value) / 100 });
    });
    els.preview.addEventListener('change', () => savePatch({ hideSidebarPreview: els.preview.checked }));

    els.delaySave.addEventListener('click', async () => {
      const parsed = Timer.parseDurationParts(els.delayValue.value, els.delayUnit.value);
      if (!parsed.ok) {
        els.delayError.textContent = parsed.error;
        els.delayError.classList.remove('hidden');
        return;
      }
      els.delayError.classList.add('hidden');
      await savePatch({ delayMs: parsed.ms });
      notify(`Countdown updated to ${Timer.formatDuration(parsed.ms)}.`);
    });

    els.excludeAddBtn.addEventListener('click', async () => {
      const res = Filtering.addChatToList(settings.excludeList, {
        peerId: els.excludePeerInput.value,
        label: els.excludeLabelInput.value || undefined,
      });
      if (!res.ok) {
        els.excludeError.textContent = res.error;
        els.excludeError.classList.remove('hidden');
        return;
      }
      els.excludeError.classList.add('hidden');
      els.excludePeerInput.value = '';
      els.excludeLabelInput.value = '';
      const switchedMode = settings.filterMode === Constants.FILTER_MODES.INCLUDE_ALL;
      const patch = switchedMode
        ? { excludeList: res.list, filterMode: Constants.FILTER_MODES.EXCLUDE_LIST }
        : { excludeList: res.list };
      await savePatch(patch);
      notify(
        switchedMode
          ? `Added ${res.entry.label} and switched filtering mode to All Chats Except Excluded.`
          : `Added ${res.entry.label} to Exclude list.`
      );
    });

    els.includeAddBtn.addEventListener('click', async () => {
      const res = Filtering.addChatToList(settings.includeList, {
        peerId: els.includePeerInput.value,
        label: els.includeLabelInput.value || undefined,
      });
      if (!res.ok) {
        els.includeError.textContent = res.error;
        els.includeError.classList.remove('hidden');
        return;
      }
      els.includeError.classList.add('hidden');
      els.includePeerInput.value = '';
      els.includeLabelInput.value = '';
      const switchedMode = settings.filterMode === Constants.FILTER_MODES.INCLUDE_ALL;
      const patch = switchedMode
        ? { includeList: res.list, filterMode: Constants.FILTER_MODES.INCLUDE_LIST }
        : { includeList: res.list };
      await savePatch(patch);
      notify(
        switchedMode
          ? `Added ${res.entry.label} and switched filtering mode to Only Included Chats.`
          : `Added ${res.entry.label} to Include list.`
      );
    });

    els.clearHistoryBtn.addEventListener('click', async () => {
      const confirmed = window.confirm(
        'Clear all hidden and pending message records? Every locally hidden message will be restored in open Telegram tabs.'
      );
      if (!confirmed) return;
      await chrome.runtime.sendMessage({ type: Constants.MESSAGE_TYPES.CLEAR_HISTORY });
      records = {};
      recordOrder = [];
      renderHistory();
      notify('Cleared hidden history and restored messages across open tabs.');
    });

    els.exportBtn.addEventListener('click', () => {
      const payload = Storage.buildSettingsExport(settings, records, recordOrder);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `telegram-message-hider-backup-v${Constants.SCHEMA_VERSION}.json`;
      a.click();
      URL.revokeObjectURL(url);
      const count = Object.keys(payload.records || {}).length;
      els.ioFeedback.textContent = `Exported settings and ${count.toLocaleString()} history records.`;
      els.ioFeedback.className = 'hint';
    });

    els.importFile.addEventListener('change', async () => {
      const file = els.importFile.files && els.importFile.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const check = Storage.validateSettingsImport(text);
        if (!check.ok) {
          els.ioFeedback.textContent = check.error;
          els.ioFeedback.className = 'error';
          return;
        }
        const mode = els.importMode.value === 'replace' ? 'replace' : 'merge';
        const applied = Storage.applyImportedSettings(settings, check.settings, mode);
        settings = await storageClient.saveSettings(applied);

        let historyNote = '';
        if (check.hasHistory) {
          const nextHistory = Storage.applyImportedHistory(
            records,
            recordOrder,
            check.records,
            check.recordOrder,
            mode
          );
          const saved = await storageClient.saveRecords(nextHistory.records, nextHistory.order);
          records = saved.records;
          recordOrder = saved.order;
          historyNote = ` and ${Object.keys(records).length.toLocaleString()} history records`;
        }

        renderAll();
        els.ioFeedback.textContent = `Imported settings${historyNote} using ${mode} mode.`;
        els.ioFeedback.className = 'hint';
      } catch (_) {
        els.ioFeedback.textContent = 'Failed to read the selected file.';
        els.ioFeedback.className = 'error';
      } finally {
        els.importFile.value = '';
      }
    });
  }

  async function init() {
    const loaded = await storageClient.loadAll();
    settings = loaded.settings;
    records = loaded.records;
    recordOrder = loaded.order;
    renderAll();
    bindEvents();

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes[Constants.STORAGE_KEYS.SETTINGS]) {
        settings = Storage.normalizeSettings(changes[Constants.STORAGE_KEYS.SETTINGS].newValue);
      }
      if (changes[Constants.STORAGE_KEYS.RECORDS]) {
        records = changes[Constants.STORAGE_KEYS.RECORDS].newValue || {};
      }
      if (changes[Constants.STORAGE_KEYS.RECORD_ORDER]) {
        recordOrder = Array.isArray(changes[Constants.STORAGE_KEYS.RECORD_ORDER].newValue)
          ? changes[Constants.STORAGE_KEYS.RECORD_ORDER].newValue
          : [];
      }
      renderAll();
    });
  }

  init();
})();
