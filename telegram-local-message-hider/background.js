/**
 * Telegram Local Message Hider — Background Service Worker (Manifest V3)
 *
 * Coordinates keyboard commands (chrome.commands), popup requests, and cross-tab
 * state broadcasts. Does NOT hold countdown timers because MV3 service workers
 * may be suspended at any time.
 */
'use strict';

importScripts('lib/constants.js', 'lib/timer.js', 'lib/filtering.js', 'lib/storage.js');

const { MESSAGE_TYPES, STORAGE_KEYS } = self.TLMH.Constants;
const storageClient = self.TLMH.Storage.createStorageClient();

function isTelegramWebUrl(url) {
  return typeof url === 'string' && url.startsWith('https://web.telegram.org/');
}

async function getActiveTelegramTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs && tabs[0];
  if (tab && isTelegramWebUrl(tab.url)) {
    return tab;
  }
  return null;
}

async function sendMessageToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (err) {
    return { ok: false, error: 'Telegram Web tab is not ready. Refresh the tab and try again.' };
  }
}

async function broadcastToTelegramTabs(message) {
  const tabs = await chrome.tabs.query({ url: 'https://web.telegram.org/*' });
  const results = [];
  for (const tab of tabs || []) {
    if (typeof tab.id !== 'number') continue;
    try {
      const res = await chrome.tabs.sendMessage(tab.id, message);
      results.push({ tabId: tab.id, result: res });
    } catch (err) {
      results.push({ tabId: tab.id, result: { ok: false } });
    }
  }
  return results;
}

// Initialize default settings on install without overwriting existing user data.
chrome.runtime.onInstalled.addListener(async () => {
  try {
    const existing = await storageClient.get([STORAGE_KEYS.SETTINGS]);
    if (!existing[STORAGE_KEYS.SETTINGS]) {
      await storageClient.saveSettings(self.TLMH.Constants.DEFAULT_SETTINGS);
    }
  } catch (err) {
    // Non-fatal: content script and popup fall back to normalized defaults.
  }
});

// Native MV3 keyboard shortcut commands (remappable at chrome://extensions/shortcuts).
chrome.commands.onCommand.addListener(async (command) => {
  const tab = await getActiveTelegramTab();
  if (!tab || typeof tab.id !== 'number') return;

  if (command === 'toggle-peek-mode') {
    await sendMessageToTab(tab.id, { type: MESSAGE_TYPES.TOGGLE_PEEK });
  } else if (command === 'manual-hide-outgoing') {
    await sendMessageToTab(tab.id, { type: MESSAGE_TYPES.MANUAL_HIDE_OUTGOING });
  }
});

// Runtime messaging bridge between popup, options page, and content scripts.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  (async () => {
    switch (message.type) {
      case MESSAGE_TYPES.GET_TAB_STATE: {
        const tab = await getActiveTelegramTab();
        if (!tab || typeof tab.id !== 'number') {
          sendResponse({ ok: false, error: 'Open a Telegram Web tab (web.telegram.org/a/ or /k/).' });
          return;
        }
        const state = await sendMessageToTab(tab.id, { type: MESSAGE_TYPES.GET_ACTIVE_CHAT });
        sendResponse(state && typeof state === 'object' ? { ...state, tabId: tab.id } : { ok: false });
        return;
      }

      case MESSAGE_TYPES.TOGGLE_PEEK: {
        const targetTabId = typeof message.tabId === 'number' ? message.tabId : (await getActiveTelegramTab())?.id;
        if (typeof targetTabId !== 'number') {
          sendResponse({ ok: false, error: 'No active Telegram Web tab found.' });
          return;
        }
        const res = await sendMessageToTab(targetTabId, { type: MESSAGE_TYPES.TOGGLE_PEEK });
        sendResponse(res);
        return;
      }

      case MESSAGE_TYPES.MANUAL_HIDE_OUTGOING: {
        const targetTabId = typeof message.tabId === 'number' ? message.tabId : (await getActiveTelegramTab())?.id;
        if (typeof targetTabId !== 'number') {
          sendResponse({ ok: false, error: 'No active Telegram Web tab found.' });
          return;
        }
        const res = await sendMessageToTab(targetTabId, { type: MESSAGE_TYPES.MANUAL_HIDE_OUTGOING });
        sendResponse(res);
        return;
      }

      case MESSAGE_TYPES.RESTORE_CHAT: {
        const result = await storageClient.restoreChat(message.chatPeerId, message.clientVersion);
        await broadcastToTelegramTabs({
          type: MESSAGE_TYPES.RESTORE_CHAT,
          chatPeerId: message.chatPeerId,
          removedKeys: result.removedKeys,
        });
        sendResponse({ ok: true, removedCount: result.removedKeys.length });
        return;
      }

      case MESSAGE_TYPES.CLEAR_HISTORY: {
        await storageClient.clearHistory();
        await broadcastToTelegramTabs({ type: MESSAGE_TYPES.CLEAR_HISTORY });
        sendResponse({ ok: true });
        return;
      }

      default:
        sendResponse({ ok: false, error: 'Unknown message type.' });
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err && err.message ? err.message : 'Unexpected extension error.' });
  });

  return true;
});
