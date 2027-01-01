/**
 * Telegram Local Message Hider — Content Script Engine
 *
 * Strictly client-side visual modification:
 * - Never deletes server messages, calls MTProto, or touches Telegram internal state.
 * - Fails safely: unidentifiable chats or historical outgoing messages loaded via
 *   scrolling/history pagination are left visible.
 * - Uses Date.now() deadlines so throttled/suspended tabs catch up accurately.
 */
(function () {
  'use strict';

  const { Constants, Timer, Filtering, Storage, DomAdapters } = globalThis.TLMH || {};
  if (!Constants || !Timer || !Filtering || !Storage || !DomAdapters) {
    return;
  }

  const storageClient = Storage.createStorageClient();

  const state = {
    initialized: false,
    clientVersion: Constants.CLIENT_VERSIONS.UNKNOWN,
    adapter: null,
    settings: { ...Constants.DEFAULT_SETTINGS },
    records: {},
    order: [],
    pauseUntil: 0,
    peekMode: false,
    activeChat: {
      clientVersion: Constants.CLIENT_VERSIONS.UNKNOWN,
      peerId: null,
      title: '',
      chatType: 'unknown',
      identifiable: false,
    },
    activeChatKey: null,
    baselineMessageIds: new Set(),
    sendIntents: [], // { chatPeerId, expiresAt, isMedia }
    awaitingServerId: new WeakMap(), // el -> { createdAt, chatPeerId, isMedia }
    nodeIdentity: new WeakMap(), // el -> compositeKey
    lastTrackedMessageByChat: new Map(), // peerId -> messageId
    observedListRoot: null,
    listObserver: null,
    rootObserver: null,
    sweepTimerId: null,
    rafPending: false,
    saveDebounceId: null,
    dirtyRecords: false,
    toastTimerId: null,
    unsupportedReason: null,
  };

  function showToast(text) {
    try {
      let el = document.querySelector(`.${Constants.CSS_CLASSES.TOAST}`);
      if (!el) {
        el = document.createElement('div');
        el.className = Constants.CSS_CLASSES.TOAST;
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        (document.body || document.documentElement).appendChild(el);
      }
      el.textContent = String(text);
      if (state.toastTimerId) clearTimeout(state.toastTimerId);
      state.toastTimerId = setTimeout(() => {
        if (el && el.parentNode) el.parentNode.removeChild(el);
      }, 3000);
    } catch (_) {
      // Ignore toast rendering errors on constrained documents.
    }
  }

  function toggleClass(el, cls, shouldHave) {
    if (!el || !el.classList) return;
    if (shouldHave && !el.classList.contains(cls)) el.classList.add(cls);
    else if (!shouldHave && el.classList.contains(cls)) el.classList.remove(cls);
  }

  function setAttrIfChanged(el, name, value) {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  }

  function removeAttrIfPresent(el, name) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  }

  function clearCountdownFromNode(node) {
    if (!node || !node.classList) return;
    toggleClass(node, Constants.CSS_CLASSES.COUNTING, false);
    removeAttrIfPresent(node, Constants.DATA_ATTRS.COUNTDOWN);
    removeAttrIfPresent(node, Constants.DATA_ATTRS.DIR);
  }

  function clearCountdownMarkers(el) {
    clearCountdownFromNode(el);
    if (el && typeof el.querySelectorAll === 'function') {
      for (const child of el.querySelectorAll(`.${Constants.CSS_CLASSES.COUNTING}`)) {
        clearCountdownFromNode(child);
      }
    }
  }

  function clearElementMarkers(el) {
    if (!el || !el.classList) return;
    toggleClass(el, Constants.CSS_CLASSES.HIDDEN, false);
    toggleClass(el, Constants.CSS_CLASSES.PEEK, false);
    clearCountdownMarkers(el);
    removeAttrIfPresent(el, Constants.DATA_ATTRS.STATE);
    removeAttrIfPresent(el, Constants.DATA_ATTRS.KEY);
    removeAttrIfPresent(el, Constants.DATA_ATTRS.CHAT_ID);
  }

  function applyHiddenVisual(el, compositeKey, chatPeerId) {
    if (!el || !el.classList) return;
    clearCountdownMarkers(el);
    setAttrIfChanged(el, Constants.DATA_ATTRS.KEY, compositeKey);
    if (chatPeerId) setAttrIfChanged(el, Constants.DATA_ATTRS.CHAT_ID, chatPeerId);

    if (state.peekMode) {
      toggleClass(el, Constants.CSS_CLASSES.HIDDEN, false);
      toggleClass(el, Constants.CSS_CLASSES.PEEK, true);
      setAttrIfChanged(el, Constants.DATA_ATTRS.STATE, 'peek');
    } else {
      toggleClass(el, Constants.CSS_CLASSES.PEEK, false);
      toggleClass(el, Constants.CSS_CLASSES.HIDDEN, true);
      setAttrIfChanged(el, Constants.DATA_ATTRS.STATE, 'hidden');
    }
  }

  function applyCountdownVisual(el, compositeKey, chatPeerId, remainingMs, direction) {
    if (!el || !el.classList) return;
    toggleClass(el, Constants.CSS_CLASSES.HIDDEN, false);
    toggleClass(el, Constants.CSS_CLASSES.PEEK, false);
    setAttrIfChanged(el, Constants.DATA_ATTRS.KEY, compositeKey);
    if (chatPeerId) setAttrIfChanged(el, Constants.DATA_ATTRS.CHAT_ID, chatPeerId);
    setAttrIfChanged(el, Constants.DATA_ATTRS.STATE, 'pending');

    const dir = direction === 'in' ? 'in' : direction === 'out' ? 'out' : state.adapter && state.adapter.isOutgoing(el) ? 'out' : 'in';
    const anchor =
      state.adapter && typeof state.adapter.getCountdownAnchor === 'function'
        ? state.adapter.getCountdownAnchor(el) || el
        : el;

    if (anchor !== el) {
      clearCountdownFromNode(el);
    }

    const paused = Timer.isPaused(state.pauseUntil, Date.now());
    if (state.settings.showCountdown && !state.peekMode && state.settings.enabled && !paused) {
      toggleClass(anchor, Constants.CSS_CLASSES.COUNTING, true);
      setAttrIfChanged(anchor, Constants.DATA_ATTRS.COUNTDOWN, Timer.formatCountdownBadge(remainingMs));
      setAttrIfChanged(anchor, Constants.DATA_ATTRS.DIR, dir);
    } else {
      clearCountdownMarkers(el);
    }
  }

  function scheduleSaveRecords() {
    state.dirtyRecords = true;
    if (state.saveDebounceId) return;
    state.saveDebounceId = setTimeout(async () => {
      state.saveDebounceId = null;
      if (!state.dirtyRecords) return;
      state.dirtyRecords = false;
      try {
        const capped = await storageClient.saveRecords(state.records, state.order);
        state.records = capped.records;
        state.order = capped.order;
      } catch (_) {
        // Storage failures are non-fatal to Telegram UI.
      }
    }, 120);
  }

  async function flushSaveRecords() {
    if (state.saveDebounceId) {
      clearTimeout(state.saveDebounceId);
      state.saveDebounceId = null;
    }
    state.dirtyRecords = false;
    try {
      const capped = await storageClient.saveRecords(state.records, state.order);
      state.records = capped.records;
      state.order = capped.order;
    } catch (_) {
      // Non-fatal
    }
  }

  function recordSendIntent(isMedia) {
    if (!state.adapter) return;
    const chat = state.adapter.getActiveChat(document, location);
    if (!chat.identifiable) return;
    const now = Date.now();
    const ttl = isMedia ? Constants.MEDIA_INTENT_TTL_MS : Constants.SEND_INTENT_TTL_MS;
    state.sendIntents = state.sendIntents.filter((item) => item.expiresAt > now);
    state.sendIntents.push({
      chatPeerId: chat.peerId,
      createdAt: now,
      expiresAt: now + ttl,
      isMedia: Boolean(isMedia),
    });
  }

  function consumeMatchingSendIntent(chatPeerId) {
    const now = Date.now();
    state.sendIntents = state.sendIntents.filter((item) => item.expiresAt > now);
    const idx = state.sendIntents.findIndex((item) => item.chatPeerId === chatPeerId);
    if (idx === -1) return null;
    const [matched] = state.sendIntents.splice(idx, 1);
    return matched;
  }

  function hasActiveSendIntent(chatPeerId) {
    const now = Date.now();
    return state.sendIntents.some(
      (item) => item.chatPeerId === chatPeerId && item.expiresAt > now
    );
  }

  function upsertAlbumOrMessage(el, targetState, deadlineMs, nowMs) {
    const adapter = state.adapter;
    const chat = state.activeChat;
    if (!adapter || !chat.identifiable) return [];

    const album = adapter.getAlbumInfo(el, document);
    const direction = adapter.isOutgoing(el) ? 'out' : 'in';
    const remainingMs =
      targetState === Constants.RECORD_STATES.PENDING
        ? Math.max(0, deadlineMs - nowMs)
        : 0;
    const isActivelyViewing =
      typeof document !== 'undefined' &&
      !document.hidden &&
      state.activeChat.peerId === chat.peerId;
    const lastTickAt =
      targetState === Constants.RECORD_STATES.PENDING &&
      state.settings.onlyCountWhenViewingChat &&
      isActivelyViewing
        ? nowMs
        : null;
    const createdRecords = [];

    for (const mid of album.memberIds) {
      const key = Storage.makeCompositeKey(state.clientVersion, chat.peerId, mid);
      if (!key) continue;
      createdRecords.push({
        key,
        chatPeerId: chat.peerId,
        messageId: mid,
        chatTitle: chat.title,
        clientVersion: state.clientVersion,
        direction,
        state: targetState,
        createdAt: nowMs,
        hideAt: deadlineMs,
        hiddenAt: targetState === Constants.RECORD_STATES.HIDDEN ? nowMs : null,
        remainingMs,
        lastTickAt,
      });
    }

    if (createdRecords.length === 0) return [];
    const next = Storage.upsertRecords(state.records, state.order, createdRecords, Constants.MAX_RECORDS);
    state.records = next.records;
    state.order = next.order;

    for (const targetEl of album.elements) {
      const mid = adapter.extractMessageId(targetEl);
      const key = mid ? Storage.makeCompositeKey(state.clientVersion, chat.peerId, mid) : createdRecords[0].key;
      state.nodeIdentity.set(targetEl, key);
      if (targetState === Constants.RECORD_STATES.HIDDEN) {
        applyHiddenVisual(targetEl, key, chat.peerId);
      } else {
        applyCountdownVisual(targetEl, key, chat.peerId, remainingMs, direction);
      }
    }

    scheduleSaveRecords();
    return createdRecords;
  }

  /**
   * Checks whether a DOM node was recycled for a different message/chat identity.
   * Strips stale concealment state before re-processing.
   */
  function handlePossibleRecycle(el, currentCompositeKey) {
    const prevKey = state.nodeIdentity.get(el);
    if (prevKey && prevKey !== currentCompositeKey) {
      clearElementMarkers(el);
      state.nodeIdentity.delete(el);
    }
    if (currentCompositeKey) {
      state.nodeIdentity.set(el, currentCompositeKey);
    } else if (el.hasAttribute(Constants.DATA_ATTRS.KEY)) {
      clearElementMarkers(el);
    }
  }

  function cancelPendingRecordsForDisable() {
    const now = Date.now();
    let changed = false;
    const nextRecords = {};
    for (const key of Object.keys(state.records)) {
      const rec = state.records[key];
      if (rec && rec.state === Constants.RECORD_STATES.PENDING) {
        changed = true;
        continue;
      }
      if (rec) nextRecords[key] = rec;
    }
    if (changed) {
      state.records = nextRecords;
      state.order = state.order.filter((k) => Boolean(state.records[k]));
      scheduleSaveRecords();
    }
    if (state.adapter) {
      for (const el of state.adapter.getMessageElements(document)) {
        if (el.getAttribute(Constants.DATA_ATTRS.STATE) === 'pending') {
          clearElementMarkers(el);
        }
      }
    }
    return now;
  }

  function updateSidebarPreviews() {
    if (!state.adapter) return;
    const rows = document.querySelectorAll('.tlmh-preview-hidden, .tlmh-preview-peek');
    for (const node of rows) {
      toggleClass(node, Constants.CSS_CLASSES.PREVIEW_HIDDEN, false);
      toggleClass(node, Constants.CSS_CLASSES.PREVIEW_PEEK, false);
    }

    if (!state.settings.hideSidebarPreview) return;

    const previews =
      typeof state.adapter.getAllSidebarPreviewElements === 'function'
        ? state.adapter.getAllSidebarPreviewElements(document)
        : [];

    for (const item of previews) {
      const eligible = item.peerId
        ? Filtering.shouldAutoHideChat(state.settings, item.peerId)
        : state.settings.filterMode === Constants.FILTER_MODES.INCLUDE_ALL;
      if (!eligible) continue;

      if (state.peekMode) {
        toggleClass(item.previewEl, Constants.CSS_CLASSES.PREVIEW_PEEK, true);
      } else {
        toggleClass(item.previewEl, Constants.CSS_CLASSES.PREVIEW_HIDDEN, true);
      }
    }
  }

  function refreshActiveChatIfChanged() {
    if (!state.adapter) return false;
    const nextChat = state.adapter.getActiveChat(document, location);
    const nextKey = nextChat.identifiable ? `${nextChat.clientVersion}:${nextChat.peerId}` : null;
    if (nextKey === state.activeChatKey && nextChat.title === state.activeChat.title) {
      return false;
    }

    const chatChanged = nextKey !== state.activeChatKey;
    if (chatChanged && state.settings.onlyCountWhenViewingChat && state.activeChat.identifiable) {
      // Freeze active chat's pending timers before switching away.
      const now = Date.now();
      const res = Timer.advancePendingRecords(state.records, now, {
        enabled: state.settings.enabled,
        pauseUntil: state.pauseUntil,
        onlyCountWhenViewingChat: true,
        tabVisible: false,
        activeChatPeerId: null,
      });
      if (res.changedKeys.length > 0) {
        scheduleSaveRecords();
      }
    }

    state.activeChat = nextChat;
    state.activeChatKey = nextKey;

    if (chatChanged) {
      state.baselineMessageIds = new Set();
      const elements = state.adapter.getMessageElements(document);
      for (const el of elements) {
        const mid = state.adapter.extractMessageId(el);
        if (mid) state.baselineMessageIds.add(mid);
      }
      attachListObserver();
    }
    return chatChanged;
  }

  function processMessages(isBaselinePass) {
    if (!state.adapter) return;
    const now = Date.now();
    const elements = state.adapter.getMessageElements(document);
    const chat = state.activeChat;
    const paused = Timer.isPaused(state.pauseUntil, now);
    const chatEligible =
      chat.identifiable &&
      state.settings.enabled &&
      !paused &&
      Filtering.shouldAutoHideChat(state.settings, chat.peerId);

    for (const el of elements) {
      const mid = state.adapter.extractMessageId(el);
      const compositeKey =
        chat.identifiable && mid
          ? Storage.makeCompositeKey(state.clientVersion, chat.peerId, mid)
          : null;

      handlePossibleRecycle(el, compositeKey);

      if (mid && chat.identifiable) {
        state.lastTrackedMessageByChat.set(chat.peerId, mid);
      }

      // 1. Apply persisted state immediately if this message ID is already tracked.
      if (compositeKey && state.records[compositeKey]) {
        const rec = state.records[compositeKey];
        if (rec.state === Constants.RECORD_STATES.HIDDEN) {
          applyHiddenVisual(el, compositeKey, chat.peerId);
          continue;
        }
        if (rec.state === Constants.RECORD_STATES.PENDING) {
          const remaining = state.settings.onlyCountWhenViewingChat
            ? typeof rec.remainingMs === 'number'
              ? rec.remainingMs
              : Math.max(0, rec.hideAt - now)
            : Math.max(0, rec.hideAt - now);
          const isDue = state.settings.onlyCountWhenViewingChat
            ? remaining <= 0
            : now >= rec.hideAt;
          if (state.settings.enabled && !paused && isDue) {
            rec.state = Constants.RECORD_STATES.HIDDEN;
            rec.hiddenAt = now;
            rec.remainingMs = 0;
            rec.lastTickAt = null;
            applyHiddenVisual(el, compositeKey, chat.peerId);
            scheduleSaveRecords();
          } else {
            applyCountdownVisual(el, compositeKey, chat.peerId, remaining, rec.direction);
          }
          continue;
        }
      }

      const includeExisting =
        state.settings.messageMode === Constants.MESSAGE_MODES.EXISTING_AND_NEW;

      // 2. During baseline pass in New Only mode, record existing messages and leave visible.
      if (isBaselinePass && !includeExisting) {
        if (mid) state.baselineMessageIds.add(mid);
        clearElementMarkers(el);
        continue;
      }

      // 3. Scope check (all_messages, incoming_only, outgoing_only) — all use the countdown timer.
      if (!chatEligible) continue;
      const isOut = state.adapter.isOutgoing(el);
      const scope = state.settings.scope;
      const directionAllowed =
        scope === Constants.HIDING_SCOPES.ALL_MESSAGES ||
        (scope === Constants.HIDING_SCOPES.OUTGOING_ONLY && isOut) ||
        (scope === Constants.HIDING_SCOPES.INCOMING_ONLY && !isOut);
      if (!directionAllowed) continue;

      // Incoming messages arrive without a user send action: start timer immediately when eligible.
      if (!isOut) {
        if (!mid) continue;
        if (!includeExisting && state.baselineMessageIds.has(mid)) continue;
        const deadline = Timer.computeDeadline(now, state.settings.delayMs);
        if (state.settings.delayMs === 0) {
          upsertAlbumOrMessage(el, Constants.RECORD_STATES.HIDDEN, now, now);
        } else {
          upsertAlbumOrMessage(el, Constants.RECORD_STATES.PENDING, deadline, now);
        }
        continue;
      }

      const sendState = state.adapter.getSendingState(el);
      const pendingTrack = state.awaitingServerId.get(el);

      // Failed send cancels any pending hide tracking.
      if (sendState === 'failed') {
        if (pendingTrack) state.awaitingServerId.delete(el);
        clearElementMarkers(el);
        continue;
      }

      // Temporary/uploading message: track in memory, never persist temporary ID.
      if (sendState === 'pending' || !mid) {
        if (!pendingTrack && hasActiveSendIntent(chat.peerId)) {
          const intent = consumeMatchingSendIntent(chat.peerId);
          state.awaitingServerId.set(el, {
            createdAt: now,
            chatPeerId: chat.peerId,
            isMedia: Boolean(intent && intent.isMedia),
          });
        } else if (!pendingTrack) {
          state.awaitingServerId.set(el, {
            createdAt: now,
            chatPeerId: chat.peerId,
            isMedia: false,
          });
        }
        continue;
      }

      // In New Only mode, never start a timer on existing/baseline outgoing messages.
      if (!includeExisting) {
        if (state.baselineMessageIds.has(mid)) {
          continue;
        }

        // Confirmed fresh send: either transitioned out of awaitingServerId OR matches recent sendIntent.
        let isConfirmedFresh = false;
        if (pendingTrack && pendingTrack.chatPeerId === chat.peerId) {
          isConfirmedFresh = true;
          state.awaitingServerId.delete(el);
        } else if (hasActiveSendIntent(chat.peerId)) {
          consumeMatchingSendIntent(chat.peerId);
          isConfirmedFresh = true;
        }

        if (!isConfirmedFresh) {
          // FAIL-SAFE: Treat unknown newly inserted outgoing DOM nodes as historical!
          state.baselineMessageIds.add(mid);
          continue;
        }
      }

      const deadline = Timer.computeDeadline(now, state.settings.delayMs);
      if (state.settings.delayMs === 0) {
        upsertAlbumOrMessage(el, Constants.RECORD_STATES.HIDDEN, now, now);
      } else {
        upsertAlbumOrMessage(el, Constants.RECORD_STATES.PENDING, deadline, now);
      }
    }

    updateSidebarPreviews();
    scheduleSweepTimer();
  }

  function scheduleSweepTimer() {
    if (state.sweepTimerId) {
      clearTimeout(state.sweepTimerId);
      state.sweepTimerId = null;
    }

    const now = Date.now();
    const paused = Timer.isPaused(state.pauseUntil, now);

    if (paused) {
      // Wake up right when pause expires so overdue previously-scheduled items hide.
      const wakeIn = Math.min(Timer.getPauseRemainingMs(state.pauseUntil, now) + 50, 60000);
      state.sweepTimerId = setTimeout(() => {
        state.sweepTimerId = null;
        runSweep();
      }, wakeIn);
      return;
    }

    const evalRes = Timer.advancePendingRecords(state.records, now, {
      enabled: state.settings.enabled,
      pauseUntil: state.pauseUntil,
      onlyCountWhenViewingChat: state.settings.onlyCountWhenViewingChat,
      tabVisible: typeof document !== 'undefined' ? !document.hidden : true,
      activeChatPeerId: state.activeChat.identifiable ? state.activeChat.peerId : null,
    });

    if (evalRes.dueKeys.length > 0) {
      state.sweepTimerId = setTimeout(() => {
        state.sweepTimerId = null;
        runSweep();
      }, 10);
      return;
    }

    const activeUnfrozen = evalRes.activePending.filter((p) => !p.frozen);
    if (activeUnfrozen.length > 0) {
      const nextRemaining = activeUnfrozen[0].remainingMs;
      const tickMs = state.settings.showCountdown
        ? Math.min(nextRemaining, nextRemaining <= 1500 ? 100 : 500)
        : Math.min(nextRemaining, 1000);
      state.sweepTimerId = setTimeout(() => {
        state.sweepTimerId = null;
        runSweep();
      }, Math.max(50, tickMs));
    }
  }

  let lastPeriodicSaveAt = 0;

  function runSweep() {
    const now = Date.now();
    const evalRes = Timer.advancePendingRecords(state.records, now, {
      enabled: state.settings.enabled,
      pauseUntil: state.pauseUntil,
      onlyCountWhenViewingChat: state.settings.onlyCountWhenViewingChat,
      tabVisible: typeof document !== 'undefined' ? !document.hidden : true,
      activeChatPeerId: state.activeChat.identifiable ? state.activeChat.peerId : null,
    });

    if (evalRes.dueKeys.length > 0) {
      for (const key of evalRes.dueKeys) {
        const rec = state.records[key];
        if (rec) {
          rec.state = Constants.RECORD_STATES.HIDDEN;
          rec.hiddenAt = now;
          rec.remainingMs = 0;
          rec.lastTickAt = null;
        }
      }
      scheduleSaveRecords();
      lastPeriodicSaveAt = now;
    } else if (evalRes.changedKeys && evalRes.changedKeys.length > 0 && now - lastPeriodicSaveAt >= 2000) {
      scheduleSaveRecords();
      lastPeriodicSaveAt = now;
    }

    processMessages(false);
  }

  function scheduleProcessRaf() {
    if (state.rafPending) return;
    state.rafPending = true;
    const cb = () => {
      state.rafPending = false;
      const changed = refreshActiveChatIfChanged();
      processMessages(changed);
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(cb);
    } else {
      setTimeout(cb, 16);
    }
  }

  function isExtensionOnlyMutation(mutations) {
    for (const m of mutations) {
      if (m.type === 'attributes') {
        const attr = m.attributeName || '';
        if (attr.startsWith('data-tlmh-')) continue;
        if (attr === 'class') return false;
        return false;
      }
      if (m.type === 'childList') {
        const nodes = [...(m.addedNodes || []), ...(m.removedNodes || [])];
        const allToast =
          nodes.length > 0 &&
          nodes.every((n) => n && n.classList && n.classList.contains(Constants.CSS_CLASSES.TOAST));
        if (!allToast) return false;
      }
    }
    return true;
  }

  function attachListObserver() {
    if (!state.adapter) return;
    const root = state.adapter.getMessageListRoot(document);
    if (root === state.observedListRoot && state.listObserver) return;

    if (state.listObserver) {
      state.listObserver.disconnect();
      state.listObserver = null;
    }

    state.observedListRoot = root;
    if (!root || typeof MutationObserver !== 'function') return;

    state.listObserver = new MutationObserver((mutations) => {
      if (isExtensionOnlyMutation(mutations)) return;
      scheduleProcessRaf();
    });

    state.listObserver.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-message-id', 'data-mid', 'id', 'class', 'data-sending-state', 'data-grouped-id'],
    });
  }

  function attachRootObserver() {
    if (state.rootObserver || typeof MutationObserver !== 'function') return;
    state.rootObserver = new MutationObserver((mutations) => {
      if (isExtensionOnlyMutation(mutations)) return;
      if (!state.observedListRoot || !document.contains(state.observedListRoot)) {
        attachListObserver();
      }
      scheduleProcessRaf();
    });

    const target = document.body || document.documentElement;
    if (target) {
      state.rootObserver.observe(target, { childList: true, subtree: true });
    }
  }

  function attachSendListeners() {
    // Keyboard send (Enter without Shift/Meta/Ctrl in composer)
    document.addEventListener(
      'keydown',
      (e) => {
        if (!state.adapter) return;
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
        if (state.adapter.isComposerElement(e.target)) {
          recordSendIntent(false);
        }
      },
      { capture: true, passive: true }
    );

    // Click send button (including media/attachment modal send controls)
    document.addEventListener(
      'click',
      (e) => {
        if (!state.adapter) return;
        if (state.adapter.isSendButtonElement(e.target)) {
          const isModal = Boolean(e.target.closest && e.target.closest('.Modal, .popup, .attachment-modal'));
          recordSendIntent(isModal);
        }
      },
      { capture: true, passive: true }
    );

    // Route changes (SPA hash navigation)
    window.addEventListener('hashchange', () => {
      scheduleProcessRaf();
    });

    // Freeze or resume view-aware timers when tab visibility changes
    document.addEventListener('visibilitychange', () => {
      runSweep();
      if (document.hidden) {
        flushSaveRecords();
      }
    });

    window.addEventListener('pagehide', () => {
      if (state.settings.onlyCountWhenViewingChat) {
        Timer.advancePendingRecords(state.records, Date.now(), {
          enabled: state.settings.enabled,
          pauseUntil: state.pauseUntil,
          onlyCountWhenViewingChat: true,
          tabVisible: false,
          activeChatPeerId: null,
        });
      }
      flushSaveRecords();
    });
  }

  function togglePeekMode() {
    state.peekMode = !state.peekMode;
    processMessages(false);
    showToast(
      state.peekMode
        ? 'Peek Mode enabled — locally hidden messages are temporarily visible.'
        : 'Peek Mode disabled — concealed messages hidden again.'
    );
    return { ok: true, peekMode: state.peekMode };
  }

  async function manualHideOutgoing() {
    if (!state.adapter) {
      const msg = state.unsupportedReason || 'Unsupported Telegram Web client.';
      showToast(msg);
      return { ok: false, error: msg };
    }

    refreshActiveChatIfChanged();
    const chat = state.activeChat;
    if (!chat.identifiable) {
      const msg = 'Cannot hide messages: active chat peer ID could not be identified.';
      showToast(msg);
      return { ok: false, error: msg };
    }

    const elements = state.adapter.getMessageElements(document);
    const now = Date.now();
    let count = 0;

    const scope = state.settings.scope;
    for (const el of elements) {
      const isOut = state.adapter.isOutgoing(el);
      const allowed =
        scope === Constants.HIDING_SCOPES.ALL_MESSAGES ||
        (scope === Constants.HIDING_SCOPES.OUTGOING_ONLY && isOut) ||
        (scope === Constants.HIDING_SCOPES.INCOMING_ONLY && !isOut);
      if (!allowed) continue;
      const mid = state.adapter.extractMessageId(el);
      if (!mid) continue;
      const added = upsertAlbumOrMessage(el, Constants.RECORD_STATES.HIDDEN, now, now);
      if (added.length > 0) count += 1;
    }

    await flushSaveRecords();
    updateSidebarPreviews();

    if (count === 0) {
      showToast('No identifiable messages matching the current scope found.');
      return { ok: false, count: 0, error: 'No identifiable matching messages found.' };
    }

    showToast(`Concealed ${count} message${count === 1 ? '' : 's'} locally.`);
    return { ok: true, count };
  }

  function restoreChatLocally(chatPeerId, removedKeys) {
    const keySet = new Set(Array.isArray(removedKeys) ? removedKeys : []);
    for (const key of keySet) {
      delete state.records[key];
    }
    state.order = state.order.filter((k) => Boolean(state.records[k]));

    if (state.adapter) {
      for (const el of state.adapter.getMessageElements(document)) {
        const attrKey = el.getAttribute(Constants.DATA_ATTRS.KEY);
        const attrChat = el.getAttribute(Constants.DATA_ATTRS.CHAT_ID);
        if ((attrKey && keySet.has(attrKey)) || (chatPeerId && attrChat === String(chatPeerId))) {
          clearElementMarkers(el);
          const mid = state.adapter.extractMessageId(el);
          if (mid && state.activeChat.peerId === String(chatPeerId)) {
            state.baselineMessageIds.add(mid);
          }
        }
      }
    }
    updateSidebarPreviews();
  }

  function clearAllLocally() {
    state.records = {};
    state.order = [];
    if (state.adapter) {
      const marked = document.querySelectorAll(
        `.${Constants.CSS_CLASSES.HIDDEN}, .${Constants.CSS_CLASSES.PEEK}, .${Constants.CSS_CLASSES.COUNTING}`
      );
      for (const el of marked) {
        clearElementMarkers(el);
      }
      if (state.activeChat.identifiable) {
        for (const el of state.adapter.getMessageElements(document)) {
          const mid = state.adapter.extractMessageId(el);
          if (mid) state.baselineMessageIds.add(mid);
        }
      }
    }
    updateSidebarPreviews();
  }

  function handleStorageChange(changes, areaName) {
    if (areaName !== 'local') return;

    if (changes[Constants.STORAGE_KEYS.SETTINGS]) {
      const prevSettings = state.settings;
      const nextSettings = Storage.normalizeSettings(changes[Constants.STORAGE_KEYS.SETTINGS].newValue);
      state.settings = nextSettings;
      const now = Date.now();
      const recRes = Timer.reconcilePendingRecords(
        state.records,
        prevSettings,
        nextSettings,
        now,
        {
          isChatEligible: (peerId) => Filtering.shouldAutoHideChat(nextSettings, peerId),
          tabVisible: typeof document !== 'undefined' ? !document.hidden : true,
          activeChatPeerId: state.activeChat.identifiable ? state.activeChat.peerId : null,
        }
      );

      if (recRes.canceledKeys.length > 0) {
        const canceledSet = new Set(recRes.canceledKeys);
        for (const key of recRes.canceledKeys) {
          delete state.records[key];
        }
        state.order = state.order.filter((k) => !canceledSet.has(k) && Boolean(state.records[k]));
        for (const el of document.querySelectorAll(`[${Constants.DATA_ATTRS.KEY}]`)) {
          if (canceledSet.has(el.getAttribute(Constants.DATA_ATTRS.KEY))) {
            clearElementMarkers(el);
            const mid = state.adapter ? state.adapter.extractMessageId(el) : null;
            if (mid && nextSettings.messageMode === Constants.MESSAGE_MODES.NEW_ONLY) {
              state.baselineMessageIds.add(mid);
            }
          }
        }
      }

      if (recRes.dueKeys.length > 0) {
        for (const key of recRes.dueKeys) {
          const rec = state.records[key];
          if (!rec) continue;
          rec.state = Constants.RECORD_STATES.HIDDEN;
          rec.hiddenAt = now;
          rec.remainingMs = 0;
          rec.lastTickAt = null;
        }
      }

      if (
        nextSettings.messageMode === Constants.MESSAGE_MODES.NEW_ONLY &&
        state.adapter &&
        ((!prevSettings.enabled && nextSettings.enabled) ||
          prevSettings.messageMode === Constants.MESSAGE_MODES.EXISTING_AND_NEW)
      ) {
        // Re-enabling or switching back to New Only snapshots currently visible messages as baseline.
        for (const el of state.adapter.getMessageElements(document)) {
          const mid = state.adapter.extractMessageId(el);
          if (mid) state.baselineMessageIds.add(mid);
        }
      }

      if (
        recRes.canceledKeys.length > 0 ||
        recRes.rescheduledKeys.length > 0 ||
        recRes.dueKeys.length > 0
      ) {
        scheduleSaveRecords();
      }
    }

    if (changes[Constants.STORAGE_KEYS.PAUSE_UNTIL]) {
      const raw = changes[Constants.STORAGE_KEYS.PAUSE_UNTIL].newValue;
      state.pauseUntil = typeof raw === 'number' ? raw : 0;
    }

    if (changes[Constants.STORAGE_KEYS.RECORDS] || changes[Constants.STORAGE_KEYS.RECORD_ORDER]) {
      const nextRecords = changes[Constants.STORAGE_KEYS.RECORDS]
        ? changes[Constants.STORAGE_KEYS.RECORDS].newValue || {}
        : state.records;
      const nextOrder = changes[Constants.STORAGE_KEYS.RECORD_ORDER]
        ? changes[Constants.STORAGE_KEYS.RECORD_ORDER].newValue || []
        : state.order;
      const capped = Storage.enforceRecordCap(nextRecords, nextOrder, Constants.MAX_RECORDS);
      const removed = Object.keys(state.records).filter((k) => !capped.records[k]);
      state.records = capped.records;
      state.order = capped.order;
      if (removed.length > 0) {
        const removedSet = new Set(removed);
        for (const el of document.querySelectorAll(`[${Constants.DATA_ATTRS.KEY}]`)) {
          if (removedSet.has(el.getAttribute(Constants.DATA_ATTRS.KEY))) {
            clearElementMarkers(el);
            const mid = state.adapter ? state.adapter.extractMessageId(el) : null;
            if (mid) state.baselineMessageIds.add(mid);
          }
        }
      }
    }

    processMessages(false);
  }

  function handleRuntimeMessage(message, sender, sendResponse) {
    if (!message || typeof message.type !== 'string') return false;

    if (message.type === Constants.MESSAGE_TYPES.GET_ACTIVE_CHAT) {
      refreshActiveChatIfChanged();
      const stats = Storage.getRecordStats(state.records);
      sendResponse({
        ok: true,
        supported: Boolean(state.adapter),
        unsupportedReason: state.unsupportedReason,
        clientVersion: state.clientVersion,
        clientLabel: state.adapter ? state.adapter.label : 'Unsupported client',
        chat: state.activeChat,
        peekMode: state.peekMode,
        stats,
        pauseUntil: state.pauseUntil,
      });
      return false;
    }

    if (message.type === Constants.MESSAGE_TYPES.TOGGLE_PEEK) {
      sendResponse(togglePeekMode());
      return false;
    }

    if (message.type === Constants.MESSAGE_TYPES.MANUAL_HIDE_OUTGOING) {
      manualHideOutgoing().then(sendResponse);
      return true;
    }

    if (message.type === Constants.MESSAGE_TYPES.RESTORE_CHAT) {
      restoreChatLocally(message.chatPeerId, message.removedKeys);
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === Constants.MESSAGE_TYPES.CLEAR_HISTORY) {
      clearAllLocally();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  }

  async function init() {
    if (state.initialized) return;
    state.initialized = true;

    try {
      const stored = await storageClient.loadAll();
      state.settings = stored.settings;
      state.records = stored.records;
      state.order = stored.order;
      state.pauseUntil = stored.pauseUntil;
    } catch (_) {
      state.settings = Storage.normalizeSettings(Constants.DEFAULT_SETTINGS);
    }

    const detectAndBoot = () => {
      state.clientVersion = DomAdapters.detectClient(location, document);
      state.adapter = DomAdapters.getAdapter(state.clientVersion);

      if (!state.adapter) {
        if (location.hostname === 'webz.telegram.org') {
          state.unsupportedReason =
            'Telegram Web Z (webz.telegram.org) is not verified or enabled. Use Telegram Web A or Web K.';
        } else {
          state.unsupportedReason =
            'Could not identify a supported Telegram Web client (Web A or Web K). Messages are left visible.';
        }
        return false;
      }

      state.unsupportedReason = null;
      refreshActiveChatIfChanged();
      processMessages(true);
      attachListObserver();
      attachRootObserver();
      return true;
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        detectAndBoot();
      }, { once: true });
    } else {
      detectAndBoot();
    }

    attachSendListeners();

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(handleStorageChange);
    }
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    }
  }

  init();
})();
