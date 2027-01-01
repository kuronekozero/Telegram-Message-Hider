/**
 * Telegram Local Message Hider — Popup Controller
 */
(function () {
  'use strict';

  const { Constants, Timer, Filtering, Storage } = globalThis.TLMH;
  const storageClient = Storage.createStorageClient();

  const els = {
    masterToggle: document.getElementById('master-toggle'),
    statusBanner: document.getElementById('status-banner'),
    clientLabel: document.getElementById('client-label'),
    chatTitle: document.getElementById('chat-title'),
    chatId: document.getElementById('chat-id'),
    quickAddBtn: document.getElementById('quick-add-btn'),
    quickAddReason: document.getElementById('quick-add-reason'),
    delayValue: document.getElementById('delay-value'),
    delayUnit: document.getElementById('delay-unit'),
    delayApply: document.getElementById('delay-apply'),
    delayCurrent: document.getElementById('delay-current'),
    delayError: document.getElementById('delay-error'),
    delayPresets: document.getElementById('delay-presets'),
    filterMode: document.getElementById('filter-mode'),
    hidingScope: document.getElementById('hiding-scope'),
    messageMode: document.getElementById('message-mode'),
    pauseStatus: document.getElementById('pause-status'),
    resumeBtn: document.getElementById('resume-btn'),
    peekBtn: document.getElementById('peek-btn'),
    manualHideBtn: document.getElementById('manual-hide-btn'),
    viewingOnlyToggle: document.getElementById('viewing-only-toggle'),
    countdownToggle: document.getElementById('countdown-toggle'),
    previewToggle: document.getElementById('preview-toggle'),
    storageCount: document.getElementById('storage-count'),
    openOptionsBtn: document.getElementById('open-options-btn'),
  };

  let settings = Storage.normalizeSettings(Constants.DEFAULT_SETTINGS);
  let records = {};
  let pauseUntil = 0;
  let activeTabState = null;
  let pauseTickId = null;

  function showBanner(msg, isError) {
    if (!msg) {
      els.statusBanner.classList.add('hidden');
      els.statusBanner.textContent = '';
      return;
    }
    els.statusBanner.textContent = msg;
    els.statusBanner.classList.toggle('error', Boolean(isError));
    els.statusBanner.classList.remove('hidden');
  }

  function renderDelayControls() {
    const parts = Timer.splitDuration(settings.delayMs);
    els.delayValue.value = String(parts.value);
    els.delayUnit.value = parts.unit;
    els.delayCurrent.textContent = Timer.formatDuration(settings.delayMs);
    for (const btn of els.delayPresets.querySelectorAll('.preset-btn')) {
      btn.classList.toggle('active', Number(btn.dataset.ms) === settings.delayMs);
    }
  }

  function renderPauseStatus() {
    const rem = Timer.getPauseRemainingMs(pauseUntil, Date.now());
    if (rem > 0) {
      const mins = Math.floor(rem / 60000);
      const secs = Math.ceil((rem % 60000) / 1000);
      els.pauseStatus.textContent = `Paused · ${mins}m ${String(secs).padStart(2, '0')}s`;
      els.resumeBtn.classList.remove('hidden');
    } else {
      els.pauseStatus.textContent = settings.enabled ? 'Active' : 'Disabled';
      els.resumeBtn.classList.add('hidden');
    }
  }

  function renderActiveChat() {
    if (!activeTabState || !activeTabState.ok) {
      els.clientLabel.textContent = 'No tab';
      els.chatTitle.textContent = 'No Telegram Web tab active';
      els.chatId.textContent = 'Open web.telegram.org/a/ or /k/';
      els.quickAddBtn.disabled = true;
      els.quickAddBtn.textContent = 'Quick add';
      els.quickAddReason.textContent =
        (activeTabState && activeTabState.error) || 'Switch to an open Telegram Web tab.';
      els.peekBtn.disabled = true;
      els.manualHideBtn.disabled = true;
      return;
    }

    if (!activeTabState.supported) {
      els.clientLabel.textContent = 'Unsupported';
      els.chatTitle.textContent = 'Unsupported client variant';
      els.chatId.textContent = activeTabState.unsupportedReason || 'Messages left visible.';
      els.quickAddBtn.disabled = true;
      els.quickAddReason.textContent = 'Only verified Web A and Web K clients are enabled.';
      els.peekBtn.disabled = true;
      els.manualHideBtn.disabled = true;
      return;
    }

    const chat = activeTabState.chat || {};
    els.clientLabel.textContent = activeTabState.clientLabel || activeTabState.clientVersion;
    els.chatTitle.textContent = chat.identifiable
      ? chat.title || `Chat ${chat.peerId}`
      : 'Chat cannot be identified';
    els.chatId.textContent = chat.identifiable
      ? `ID: ${chat.peerId}${chat.chatType && chat.chatType !== 'unknown' ? ` · ${chat.chatType}` : ''}`
      : 'Open a conversation with a verifiable peer ID';

    const quick = Filtering.getQuickAddAction(settings, chat);
    els.quickAddBtn.textContent = quick.label;
    els.quickAddBtn.disabled = quick.disabled;
    els.quickAddReason.textContent = quick.reason || '';

    els.peekBtn.disabled = false;
    els.peekBtn.classList.toggle('active', Boolean(activeTabState.peekMode));
    els.peekBtn.textContent = activeTabState.peekMode
      ? 'Exit Peek'
      : 'Peek Mode';
    els.manualHideBtn.disabled = !chat.identifiable;
  }

  function renderAll() {
    els.masterToggle.checked = settings.enabled;
    els.filterMode.value = settings.filterMode;
    els.hidingScope.value = settings.scope;
    els.messageMode.value = settings.messageMode;
    els.viewingOnlyToggle.checked = settings.onlyCountWhenViewingChat;
    els.countdownToggle.checked = settings.showCountdown;
    els.previewToggle.checked = settings.hideSidebarPreview;
    renderDelayControls();
    renderPauseStatus();
    renderActiveChat();

    const stats = Storage.getRecordStats(records);
    els.storageCount.textContent = `${stats.total.toLocaleString()} / ${stats.limit.toLocaleString()} stored`;
  }

  async function refreshTabState() {
    try {
      activeTabState = await chrome.runtime.sendMessage({
        type: Constants.MESSAGE_TYPES.GET_TAB_STATE,
      });
    } catch (_) {
      activeTabState = { ok: false, error: 'Could not reach the active Telegram tab.' };
    }
    renderActiveChat();
  }

  async function saveSettingsPatch(patch) {
    settings = await storageClient.saveSettings({ ...settings, ...patch });
    renderAll();
  }

  function bindEvents() {
    els.masterToggle.addEventListener('change', () => {
      saveSettingsPatch({ enabled: els.masterToggle.checked });
    });

    els.delayApply.addEventListener('click', () => {
      const parsed = Timer.parseDurationParts(els.delayValue.value, els.delayUnit.value);
      if (!parsed.ok) {
        els.delayError.textContent = parsed.error;
        els.delayError.classList.remove('hidden');
        return;
      }
      els.delayError.classList.add('hidden');
      saveSettingsPatch({ delayMs: parsed.ms });
    });

    els.delayValue.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') els.delayApply.click();
    });

    els.delayPresets.addEventListener('click', (e) => {
      const btn = e.target.closest('.preset-btn');
      if (!btn) return;
      els.delayError.classList.add('hidden');
      saveSettingsPatch({ delayMs: Number(btn.dataset.ms) });
    });

    els.filterMode.addEventListener('change', () => {
      saveSettingsPatch({ filterMode: els.filterMode.value });
    });

    els.hidingScope.addEventListener('change', () => {
      const scope = els.hidingScope.value;
      if (scope === Constants.HIDING_SCOPES.ALL_MESSAGES) {
        showBanner('Both your messages and partner messages will hide after the timer.', false);
      } else if (scope === Constants.HIDING_SCOPES.INCOMING_ONLY) {
        showBanner("Only partner's messages will hide after the timer.", false);
      } else {
        showBanner('Only your outgoing messages will hide after the timer.', false);
      }
      saveSettingsPatch({ scope });
    });

    els.messageMode.addEventListener('change', () => {
      const messageMode = els.messageMode.value;
      if (messageMode === Constants.MESSAGE_MODES.EXISTING_AND_NEW) {
        showBanner('Old visible messages and new messages will start counting down with your timer.', false);
      } else {
        showBanner('Only newly appearing messages will start counting down.', false);
      }
      saveSettingsPatch({ messageMode });
    });

    els.viewingOnlyToggle.addEventListener('change', () => {
      saveSettingsPatch({ onlyCountWhenViewingChat: els.viewingOnlyToggle.checked });
    });

    els.countdownToggle.addEventListener('change', () => {
      saveSettingsPatch({ showCountdown: els.countdownToggle.checked });
    });

    els.previewToggle.addEventListener('change', () => {
      saveSettingsPatch({ hideSidebarPreview: els.previewToggle.checked });
    });

    els.quickAddBtn.addEventListener('click', async () => {
      if (!activeTabState || !activeTabState.chat || !activeTabState.chat.identifiable) return;
      const chat = activeTabState.chat;
      const quick = Filtering.getQuickAddAction(settings, chat);
      if (quick.disabled) return;

      if (quick.action === 'add-exclude') {
        const res = Filtering.addChatToList(settings.excludeList, {
          peerId: chat.peerId,
          label: chat.title,
          chatType: chat.chatType,
          clientVersion: chat.clientVersion,
        });
        await saveSettingsPatch({ excludeList: res.list });
      } else if (quick.action === 'remove-exclude') {
        await saveSettingsPatch({
          excludeList: Filtering.removeChatFromList(settings.excludeList, chat.peerId),
        });
      } else if (quick.action === 'add-include') {
        const res = Filtering.addChatToList(settings.includeList, {
          peerId: chat.peerId,
          label: chat.title,
          chatType: chat.chatType,
          clientVersion: chat.clientVersion,
        });
        await saveSettingsPatch({ includeList: res.list });
      } else if (quick.action === 'remove-include') {
        await saveSettingsPatch({
          includeList: Filtering.removeChatFromList(settings.includeList, chat.peerId),
        });
      }
    });

    for (const btn of document.querySelectorAll('[data-pause-min]')) {
      btn.addEventListener('click', async () => {
        const minutes = Number(btn.dataset.pauseMin);
        const res = Timer.computePauseUntil(minutes, Date.now());
        if (!res.ok) return;
        pauseUntil = await storageClient.savePauseUntil(res.pauseUntil);
        renderPauseStatus();
      });
    }

    els.resumeBtn.addEventListener('click', async () => {
      pauseUntil = await storageClient.savePauseUntil(0);
      renderPauseStatus();
    });

    els.peekBtn.addEventListener('click', async () => {
      const res = await chrome.runtime.sendMessage({
        type: Constants.MESSAGE_TYPES.TOGGLE_PEEK,
        tabId: activeTabState && activeTabState.tabId,
      });
      if (res && res.ok) {
        if (activeTabState) activeTabState.peekMode = res.peekMode;
        renderActiveChat();
      } else {
        showBanner((res && res.error) || 'Could not toggle Peek Mode.', true);
      }
    });

    els.manualHideBtn.addEventListener('click', async () => {
      const res = await chrome.runtime.sendMessage({
        type: Constants.MESSAGE_TYPES.MANUAL_HIDE_OUTGOING,
        tabId: activeTabState && activeTabState.tabId,
      });
      if (res && res.ok) {
        showBanner(`Concealed ${res.count} matching message${res.count === 1 ? '' : 's'} locally.`, false);
        const loaded = await storageClient.loadAll();
        records = loaded.records;
        renderAll();
      } else {
        showBanner((res && res.error) || 'Could not conceal messages in this chat.', true);
      }
    });

    els.openOptionsBtn.addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
  }

  async function init() {
    const loaded = await storageClient.loadAll();
    settings = loaded.settings;
    records = loaded.records;
    pauseUntil = loaded.pauseUntil;

    renderAll();
    bindEvents();
    await refreshTabState();

    pauseTickId = setInterval(renderPauseStatus, 1000);
    window.addEventListener('unload', () => {
      if (pauseTickId) clearInterval(pauseTickId);
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes[Constants.STORAGE_KEYS.SETTINGS]) {
        settings = Storage.normalizeSettings(changes[Constants.STORAGE_KEYS.SETTINGS].newValue);
      }
      if (changes[Constants.STORAGE_KEYS.RECORDS]) {
        records = changes[Constants.STORAGE_KEYS.RECORDS].newValue || {};
      }
      if (changes[Constants.STORAGE_KEYS.PAUSE_UNTIL]) {
        const val = changes[Constants.STORAGE_KEYS.PAUSE_UNTIL].newValue;
        pauseUntil = typeof val === 'number' ? val : 0;
      }
      renderAll();
    });
  }

  init();
})();
