/**
 * Telegram Message Hider — Persistent Storage Layer (chrome.storage.local)
 *
 * Security & privacy invariants:
 * - Uses chrome.storage.local ONLY (never chrome.storage.sync).
 * - Never stores message text, attachments, media URLs, or conversation contents.
 * - Stores peer IDs and message IDs strictly as strings (never JS numbers).
 * - Enforces a strict 10,000-record FIFO/ring-buffer cap.
 * - Namespaces composite keys by client version because Web K channel message ID
 *   offsets cannot be safely assumed identical to Web A across all client builds.
 */
(function (root, factory) {
  const constants =
    typeof require === 'function'
      ? require('./constants.js')
      : root.TLMH.Constants;
  const filtering =
    typeof require === 'function'
      ? require('./filtering.js')
      : root.TLMH.Filtering;
  const timer =
    typeof require === 'function'
      ? require('./timer.js')
      : root.TLMH.Timer;
  const api = factory(constants, filtering, timer);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TLMH = root.TLMH || {};
  root.TLMH.Storage = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Constants, Filtering, Timer) {
  'use strict';

  /**
   * Builds the composite string key: "<clientVersion>:<chatPeerId>:<messageId>".
   * Returns null if any component is missing or invalid.
   */
  function makeCompositeKey(clientVersion, chatPeerId, messageId) {
    const client = String(clientVersion || '').trim();
    const peer = Filtering.normalizePeerId(chatPeerId);
    const mid = messageId !== null && messageId !== undefined ? String(messageId).trim() : '';

    if (!client || client === Constants.CLIENT_VERSIONS.UNKNOWN) return null;
    if (!peer) return null;
    if (!mid || !/^\d+$/.test(mid)) return null;

    return `${client}:${peer}:${mid}`;
  }

  function normalizeCountdownOpacity(value) {
    const min = Constants.MIN_COUNTDOWN_OPACITY;
    const max = Constants.MAX_COUNTDOWN_OPACITY;
    const fallback = Constants.DEFAULT_COUNTDOWN_OPACITY;
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.round(Math.max(min, Math.min(max, value)) * 100) / 100;
  }

  /**
   * Returns a normalized settings object merged safely with defaults.
   */
  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const validDelay = Timer.validateDelayMs(
      typeof src.delayMs === 'number' ? src.delayMs : Constants.DEFAULT_DELAY_MS
    );
    const filterMode = Object.values(Constants.FILTER_MODES).includes(src.filterMode)
      ? src.filterMode
      : Constants.DEFAULT_SETTINGS.filterMode;
    const scope = Object.values(Constants.HIDING_SCOPES).includes(src.scope)
      ? src.scope
      : Constants.DEFAULT_SETTINGS.scope;
    const messageMode = Object.values(Constants.MESSAGE_MODES).includes(src.messageMode)
      ? src.messageMode
      : Constants.DEFAULT_SETTINGS.messageMode;

    return {
      enabled: typeof src.enabled === 'boolean' ? src.enabled : Constants.DEFAULT_SETTINGS.enabled,
      delayMs: validDelay.ok ? validDelay.ms : Constants.DEFAULT_DELAY_MS,
      filterMode,
      includeList: Filtering.dedupeChatList(src.includeList),
      excludeList: Filtering.dedupeChatList(src.excludeList),
      scope,
      messageMode,
      showCountdown:
        typeof src.showCountdown === 'boolean'
          ? src.showCountdown
          : Constants.DEFAULT_SETTINGS.showCountdown,
      countdownOpacity: normalizeCountdownOpacity(src.countdownOpacity),
      hideSidebarPreview:
        typeof src.hideSidebarPreview === 'boolean'
          ? src.hideSidebarPreview
          : Constants.DEFAULT_SETTINGS.hideSidebarPreview,
      onlyCountWhenViewingChat:
        typeof src.onlyCountWhenViewingChat === 'boolean'
          ? src.onlyCountWhenViewingChat
          : Constants.DEFAULT_SETTINGS.onlyCountWhenViewingChat,
    };
  }

  /**
   * Sanitizes a single message metadata record, stripping any accidental content fields.
   */
  function sanitizeRecord(record) {
    if (!record || typeof record !== 'object') return null;
    const key = makeCompositeKey(record.clientVersion, record.chatPeerId, record.messageId);
    if (!key) return null;

    const state =
      record.state === Constants.RECORD_STATES.PENDING
        ? Constants.RECORD_STATES.PENDING
        : Constants.RECORD_STATES.HIDDEN;
    const direction = record.direction === 'in' ? 'in' : 'out';
    const createdAt = typeof record.createdAt === 'number' ? record.createdAt : Date.now();
    const hideAt = typeof record.hideAt === 'number' ? record.hideAt : createdAt;
    const hiddenAt =
      state === Constants.RECORD_STATES.HIDDEN
        ? typeof record.hiddenAt === 'number'
          ? record.hiddenAt
          : Date.now()
        : null;
    const remainingMs =
      state === Constants.RECORD_STATES.PENDING
        ? typeof record.remainingMs === 'number' && Number.isFinite(record.remainingMs)
          ? Math.max(0, record.remainingMs)
          : Math.max(0, hideAt - Date.now())
        : 0;
    const lastTickAt =
      state === Constants.RECORD_STATES.PENDING && typeof record.lastTickAt === 'number'
        ? record.lastTickAt
        : null;

    return {
      key,
      chatPeerId: String(record.chatPeerId),
      messageId: String(record.messageId),
      chatTitle: String(record.chatTitle || '').slice(0, 160),
      clientVersion: String(record.clientVersion),
      direction,
      state,
      createdAt,
      hideAt,
      hiddenAt,
      remainingMs,
      lastTickAt,
    };
  }

  /**
   * Enforces the FIFO / ring-buffer cap (default 10,000 records) ordered by
   * concealment/scheduling timestamp (oldest evicted first).
   */
  function enforceRecordCap(records, order, maxRecords) {
    const cap = typeof maxRecords === 'number' && maxRecords > 0 ? maxRecords : Constants.MAX_RECORDS;
    const safeRecords = {};
    const sourceRecords = records && typeof records === 'object' ? records : {};

    for (const k of Object.keys(sourceRecords)) {
      const clean = sanitizeRecord(sourceRecords[k]);
      if (clean) safeRecords[clean.key] = clean;
    }

    const seen = new Set();
    const safeOrder = [];
    if (Array.isArray(order)) {
      for (const k of order) {
        if (safeRecords[k] && !seen.has(k)) {
          seen.add(k);
          safeOrder.push(k);
        }
      }
    }
    // Include any record missing from order array, sorted by timestamp ascending
    const orphans = Object.keys(safeRecords)
      .filter((k) => !seen.has(k))
      .sort((a, b) => {
        const ra = safeRecords[a];
        const rb = safeRecords[b];
        const ta = ra.hiddenAt || ra.hideAt || ra.createdAt || 0;
        const tb = rb.hiddenAt || rb.hideAt || rb.createdAt || 0;
        return ta - tb;
      });

    for (const k of orphans) safeOrder.push(k);

    const evicted = [];
    while (safeOrder.length > cap) {
      const oldestKey = safeOrder.shift();
      if (oldestKey) {
        delete safeRecords[oldestKey];
        evicted.push(oldestKey);
      }
    }

    return { records: safeRecords, order: safeOrder, evicted };
  }

  /**
   * Upserts one or more metadata records while keeping order and cap consistent.
   */
  function upsertRecords(currentRecords, currentOrder, incomingList, maxRecords) {
    const records = { ...(currentRecords || {}) };
    const order = Array.isArray(currentOrder) ? [...currentOrder] : [];
    const orderSet = new Set(order);

    for (const raw of Array.isArray(incomingList) ? incomingList : [incomingList]) {
      const clean = sanitizeRecord(raw);
      if (!clean) continue;
      records[clean.key] = clean;
      if (!orderSet.has(clean.key)) {
        order.push(clean.key);
        orderSet.add(clean.key);
      }
    }

    return enforceRecordCap(records, order, maxRecords);
  }

  /**
   * Removes all records belonging to a specific chat peer ID (optional client filter).
   */
  function removeRecordsByChat(currentRecords, currentOrder, chatPeerId, clientVersion) {
    const peer = Filtering.normalizePeerId(chatPeerId);
    if (!peer) {
      return {
        records: { ...(currentRecords || {}) },
        order: Array.isArray(currentOrder) ? [...currentOrder] : [],
        removedKeys: [],
      };
    }

    const records = {};
    const removedKeys = [];
    for (const key of Object.keys(currentRecords || {})) {
      const rec = currentRecords[key];
      const matchesPeer = rec && String(rec.chatPeerId) === peer;
      const matchesClient = !clientVersion || (rec && rec.clientVersion === clientVersion);
      if (matchesPeer && matchesClient) {
        removedKeys.push(key);
      } else if (rec) {
        records[key] = rec;
      }
    }

    const order = (Array.isArray(currentOrder) ? currentOrder : []).filter((k) => Boolean(records[k]));
    return { records, order, removedKeys };
  }

  /**
   * Returns statistics grouped by state and chat peer ID.
   */
  function getRecordStats(records) {
    const map = records && typeof records === 'object' ? records : {};
    let total = 0;
    let hidden = 0;
    let pending = 0;
    const byChat = {};

    for (const key of Object.keys(map)) {
      const rec = map[key];
      if (!rec) continue;
      total += 1;
      if (rec.state === Constants.RECORD_STATES.PENDING) pending += 1;
      else hidden += 1;

      const peer = String(rec.chatPeerId);
      if (!byChat[peer]) {
        byChat[peer] = {
          chatPeerId: peer,
          chatTitle: rec.chatTitle || `Chat ${peer}`,
          hidden: 0,
          pending: 0,
          total: 0,
          lastTimestamp: 0,
        };
      }
      if (rec.chatTitle) byChat[peer].chatTitle = rec.chatTitle;
      byChat[peer].total += 1;
      if (rec.state === Constants.RECORD_STATES.PENDING) byChat[peer].pending += 1;
      else byChat[peer].hidden += 1;
      const ts = rec.hiddenAt || rec.hideAt || rec.createdAt || 0;
      if (ts > byChat[peer].lastTimestamp) byChat[peer].lastTimestamp = ts;
    }

    return {
      total,
      hidden,
      pending,
      limit: Constants.MAX_RECORDS,
      byChat: Object.values(byChat).sort((a, b) => b.lastTimestamp - a.lastTimestamp),
    };
  }

  /**
   * Creates a versioned JSON backup object containing settings and optional metadata-only history.
   */
  function buildSettingsExport(settings, records, order) {
    const normalized = normalizeSettings(settings);
    const payload = {
      format: Constants.EXPORT_FORMAT,
      schemaVersion: Constants.SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      settings: normalized,
    };
    if (records && typeof records === 'object' && !Array.isArray(records)) {
      const capped = enforceRecordCap(records, order, Constants.MAX_RECORDS);
      payload.records = capped.records;
      payload.recordOrder = capped.order;
    }
    return payload;
  }

  /**
   * Strictly validates an imported JSON string or parsed object.
   * Rejects malformed, wrong-format, or unsupported schema versions without throwing.
   */
  function validateSettingsImport(input) {
    let parsed = input;
    if (typeof input === 'string') {
      try {
        parsed = JSON.parse(input);
      } catch (err) {
        return { ok: false, error: 'Malformed JSON file: unable to parse.' };
      }
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Invalid import structure: expected a JSON object.' };
    }

    if (parsed.format !== Constants.EXPORT_FORMAT) {
      return {
        ok: false,
        error: `Unsupported file format. Expected "${Constants.EXPORT_FORMAT}".`,
      };
    }

    if (typeof parsed.schemaVersion !== 'number' || parsed.schemaVersion !== Constants.SCHEMA_VERSION) {
      return {
        ok: false,
        error: `Unsupported schema version ${String(parsed.schemaVersion)}. Expected version ${Constants.SCHEMA_VERSION}.`,
      };
    }

    const s = parsed.settings;
    if (!s || typeof s !== 'object' || Array.isArray(s)) {
      return { ok: false, error: 'Missing or invalid "settings" section.' };
    }

    if (typeof s.delayMs !== 'number' || !Timer.validateDelayMs(s.delayMs).ok) {
      return { ok: false, error: 'Invalid "delayMs" value. Must be 0 to 86400000 ms.' };
    }

    if (!Object.values(Constants.FILTER_MODES).includes(s.filterMode)) {
      return { ok: false, error: 'Invalid "filterMode" value.' };
    }

    if (!Object.values(Constants.HIDING_SCOPES).includes(s.scope)) {
      return { ok: false, error: 'Invalid "scope" value.' };
    }

    if (
      s.messageMode !== undefined &&
      !Object.values(Constants.MESSAGE_MODES).includes(s.messageMode)
    ) {
      return { ok: false, error: 'Invalid "messageMode" value.' };
    }

    if (
      s.countdownOpacity !== undefined &&
      (typeof s.countdownOpacity !== 'number' ||
        !Number.isFinite(s.countdownOpacity) ||
        s.countdownOpacity < Constants.MIN_COUNTDOWN_OPACITY ||
        s.countdownOpacity > Constants.MAX_COUNTDOWN_OPACITY)
    ) {
      return { ok: false, error: 'Invalid "countdownOpacity" value. Must be 0.05 to 1.' };
    }

    if (!Array.isArray(s.includeList) || !Array.isArray(s.excludeList)) {
      return { ok: false, error: 'Invalid includeList/excludeList: expected arrays.' };
    }

    let hasHistory = false;
    let records = null;
    let recordOrder = null;
    if (parsed.records !== undefined) {
      if (!parsed.records || typeof parsed.records !== 'object' || Array.isArray(parsed.records)) {
        return { ok: false, error: 'Invalid "records" section: expected an object.' };
      }
      if (parsed.recordOrder !== undefined && !Array.isArray(parsed.recordOrder)) {
        return { ok: false, error: 'Invalid "recordOrder" section: expected an array.' };
      }
      const capped = enforceRecordCap(parsed.records, parsed.recordOrder, Constants.MAX_RECORDS);
      hasHistory = true;
      records = capped.records;
      recordOrder = capped.order;
    }

    return { ok: true, settings: normalizeSettings(s), hasHistory, records, recordOrder };
  }

  /**
   * Applies validated imported history using either 'merge' or 'replace'.
   * In merge mode, hidden state takes precedence over pending for the same key.
   */
  function applyImportedHistory(currentRecords, currentOrder, importedRecords, importedOrder, mode) {
    if (mode !== 'merge') {
      return enforceRecordCap(importedRecords, importedOrder, Constants.MAX_RECORDS);
    }
    const merged = { ...(currentRecords || {}) };
    const incoming = importedRecords && typeof importedRecords === 'object' ? importedRecords : {};
    for (const key of Object.keys(incoming)) {
      const clean = sanitizeRecord(incoming[key]);
      if (!clean) continue;
      const existing = merged[clean.key];
      if (!existing) {
        merged[clean.key] = clean;
      } else if (
        existing.state === Constants.RECORD_STATES.PENDING &&
        clean.state === Constants.RECORD_STATES.HIDDEN
      ) {
        merged[clean.key] = clean;
      }
    }
    const combinedOrder = [
      ...(Array.isArray(currentOrder) ? currentOrder : []),
      ...(Array.isArray(importedOrder) ? importedOrder : []),
    ];
    return enforceRecordCap(merged, combinedOrder, Constants.MAX_RECORDS);
  }

  /**
   * Applies validated imported settings using either 'merge' or 'replace'.
   */
  function applyImportedSettings(currentSettings, importedSettings, mode) {
    const current = normalizeSettings(currentSettings);
    const incoming = normalizeSettings(importedSettings);
    if (mode === 'merge') {
      return {
        ...incoming,
        includeList: Filtering.mergeChatLists(current.includeList, incoming.includeList),
        excludeList: Filtering.mergeChatLists(current.excludeList, incoming.excludeList),
      };
    }
    return incoming;
  }

  /**
   * Thin async wrapper around chrome.storage.local (with optional adapter injection for tests).
   */
  function createStorageClient(storageArea) {
    const area =
      storageArea ||
      (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local
        ? chrome.storage.local
        : null);

    if (!area) {
      throw new Error('chrome.storage.local is unavailable in this environment.');
    }

    function get(keys) {
      return new Promise((resolve, reject) => {
        try {
          const result = area.get(keys, (items) => {
            const err = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError;
            if (err) reject(new Error(err.message || 'Storage read error'));
            else resolve(items || {});
          });
          if (result && typeof result.then === 'function') {
            result.then(resolve, reject);
          }
        } catch (e) {
          reject(e);
        }
      });
    }

    function set(obj) {
      return new Promise((resolve, reject) => {
        try {
          const result = area.set(obj, () => {
            const err = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError;
            if (err) reject(new Error(err.message || 'Storage write error'));
            else resolve();
          });
          if (result && typeof result.then === 'function') {
            result.then(resolve, reject);
          }
        } catch (e) {
          reject(e);
        }
      });
    }

    async function loadAll() {
      const data = await get([
        Constants.STORAGE_KEYS.SETTINGS,
        Constants.STORAGE_KEYS.RECORDS,
        Constants.STORAGE_KEYS.RECORD_ORDER,
      ]);
      const settings = normalizeSettings(data[Constants.STORAGE_KEYS.SETTINGS]);
      const capped = enforceRecordCap(
        data[Constants.STORAGE_KEYS.RECORDS],
        data[Constants.STORAGE_KEYS.RECORD_ORDER],
        Constants.MAX_RECORDS
      );
      return {
        settings,
        records: capped.records,
        order: capped.order,
      };
    }

    async function saveSettings(settings) {
      const normalized = normalizeSettings(settings);
      await set({ [Constants.STORAGE_KEYS.SETTINGS]: normalized });
      return normalized;
    }

    async function saveRecords(records, order) {
      const capped = enforceRecordCap(records, order, Constants.MAX_RECORDS);
      await set({
        [Constants.STORAGE_KEYS.RECORDS]: capped.records,
        [Constants.STORAGE_KEYS.RECORD_ORDER]: capped.order,
      });
      return capped;
    }

    async function clearHistory() {
      await set({
        [Constants.STORAGE_KEYS.RECORDS]: {},
        [Constants.STORAGE_KEYS.RECORD_ORDER]: [],
      });
    }

    async function restoreChat(chatPeerId, clientVersion) {
      const current = await loadAll();
      const next = removeRecordsByChat(current.records, current.order, chatPeerId, clientVersion);
      await saveRecords(next.records, next.order);
      return next;
    }

    return {
      get,
      set,
      loadAll,
      saveSettings,
      saveRecords,
      clearHistory,
      restoreChat,
    };
  }

  return {
    makeCompositeKey,
    normalizeCountdownOpacity,
    normalizeSettings,
    sanitizeRecord,
    enforceRecordCap,
    upsertRecords,
    removeRecordsByChat,
    getRecordStats,
    buildSettingsExport,
    validateSettingsImport,
    applyImportedSettings,
    applyImportedHistory,
    createStorageClient,
  };
});
