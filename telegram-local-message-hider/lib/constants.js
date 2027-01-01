/**
 * Telegram Message Hider — Shared Constants & Defaults
 * Strictly local, zero dependencies.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TLMH = root.TLMH || {};
  root.TLMH.Constants = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SCHEMA_VERSION = 1;
  const EXPORT_FORMAT = 'telegram-local-message-hider-settings';

  const STORAGE_KEYS = Object.freeze({
    SETTINGS: 'tlmh_settings',
    RECORDS: 'tlmh_records',
    RECORD_ORDER: 'tlmh_record_order',
  });

  const MAX_RECORDS = 10000;
  const DEFAULT_DELAY_MS = 60 * 1000; // 1 minute
  const MIN_DELAY_MS = 0;
  const MAX_DELAY_MS = 24 * 60 * 60 * 1000; // 24 hours
  const MIN_COUNTDOWN_OPACITY = 0.05;
  const MAX_COUNTDOWN_OPACITY = 1;
  const DEFAULT_COUNTDOWN_OPACITY = 0.65;

  const SEND_INTENT_TTL_MS = 60 * 1000; // 60s for text send correlation
  const MEDIA_INTENT_TTL_MS = 5 * 60 * 1000; // 5m for attachment upload correlation

  const FILTER_MODES = Object.freeze({
    INCLUDE_ALL: 'include_all',
    EXCLUDE_LIST: 'exclude_list',
    INCLUDE_LIST: 'include_list',
  });

  const HIDING_SCOPES = Object.freeze({
    ALL_MESSAGES: 'all_messages',
    INCOMING_ONLY: 'incoming_only',
    OUTGOING_ONLY: 'outgoing_only',
  });

  const MESSAGE_MODES = Object.freeze({
    NEW_ONLY: 'new_only',
    EXISTING_AND_NEW: 'existing_and_new',
  });

  const RECORD_STATES = Object.freeze({
    PENDING: 'pending',
    HIDDEN: 'hidden',
  });

  const CLIENT_VERSIONS = Object.freeze({
    WEB_A: 'web-a',
    WEB_K: 'web-k',
    UNKNOWN: 'unknown',
  });

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    delayMs: DEFAULT_DELAY_MS,
    filterMode: FILTER_MODES.INCLUDE_ALL,
    includeList: [],
    excludeList: [],
    scope: HIDING_SCOPES.ALL_MESSAGES,
    messageMode: MESSAGE_MODES.NEW_ONLY,
    showCountdown: true,
    countdownOpacity: DEFAULT_COUNTDOWN_OPACITY,
    hideSidebarPreview: false,
    onlyCountWhenViewingChat: true,
  });

  const CSS_CLASSES = Object.freeze({
    HIDDEN: 'tlmh-hidden',
    PEEK: 'tlmh-peek',
    COUNTING: 'tlmh-counting',
    PREVIEW_HIDDEN: 'tlmh-preview-hidden',
    PREVIEW_PEEK: 'tlmh-preview-peek',
    TOAST: 'tlmh-toast',
  });

  const DATA_ATTRS = Object.freeze({
    KEY: 'data-tlmh-key',
    STATE: 'data-tlmh-state',
    COUNTDOWN: 'data-tlmh-countdown',
    DIR: 'data-tlmh-dir',
    CHAT_ID: 'data-tlmh-chat-id',
  });

  const MESSAGE_TYPES = Object.freeze({
    GET_TAB_STATE: 'tlmh:get-tab-state',
    TOGGLE_PEEK: 'tlmh:toggle-peek',
    MANUAL_HIDE_OUTGOING: 'tlmh:manual-hide-outgoing',
    RESTORE_CHAT: 'tlmh:restore-chat',
    CLEAR_HISTORY: 'tlmh:clear-history',
    SETTINGS_UPDATED: 'tlmh:settings-updated',
    GET_ACTIVE_CHAT: 'tlmh:get-active-chat',
  });

  const DELAY_PRESETS = Object.freeze([
    { label: '1m', value: 1, unit: 'm', ms: 60000 },
    { label: '5m', value: 5, unit: 'm', ms: 300000 },
    { label: '15m', value: 15, unit: 'm', ms: 900000 },
    { label: '30m', value: 30, unit: 'm', ms: 1800000 },
    { label: '1h', value: 1, unit: 'h', ms: 3600000 },
  ]);

  return {
    SCHEMA_VERSION,
    EXPORT_FORMAT,
    STORAGE_KEYS,
    MAX_RECORDS,
    DEFAULT_DELAY_MS,
    MIN_DELAY_MS,
    MAX_DELAY_MS,
    MIN_COUNTDOWN_OPACITY,
    MAX_COUNTDOWN_OPACITY,
    DEFAULT_COUNTDOWN_OPACITY,
    SEND_INTENT_TTL_MS,
    MEDIA_INTENT_TTL_MS,
    FILTER_MODES,
    HIDING_SCOPES,
    MESSAGE_MODES,
    RECORD_STATES,
    CLIENT_VERSIONS,
    DEFAULT_SETTINGS,
    CSS_CLASSES,
    DATA_ATTRS,
    MESSAGE_TYPES,
    DELAY_PRESETS,
  };
});
