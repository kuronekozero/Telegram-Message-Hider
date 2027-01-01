/**
 * Telegram Message Hider — Chat Filtering Engine
 * Strictly matches chats by stable string peer IDs, never by visible chat titles.
 */
(function (root, factory) {
  const constants =
    typeof require === 'function'
      ? require('./constants.js')
      : root.TLMH.Constants;
  const api = factory(constants);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TLMH = root.TLMH || {};
  root.TLMH.Filtering = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Constants) {
  'use strict';

  function normalizePeerId(peerId) {
    if (peerId === null || peerId === undefined) return null;
    let str = String(peerId).trim();
    if (!str) return null;
    // Accept full Telegram Web URLs such as https://web.telegram.org/a/#-1001829405122_42
    const hashIdx = str.indexOf('#');
    if (hashIdx !== -1) {
      str = str.slice(hashIdx + 1).trim();
    } else if (/^https?:\/\//i.test(str) || /web\.telegram\.org/i.test(str)) {
      return null;
    }
    // Strip query params and forum topic suffixes like _42
    str = str.split('?')[0].split('_')[0].trim();
    if (!str) return null;
    // Allow numeric peer IDs including negative -100... supergroups/channels
    // or explicit 'saved' token. Never accept usernames or titles as peer IDs.
    if (/^-?\d+$/.test(str) || str === 'saved') {
      return str;
    }
    return null;
  }

  function sanitizeChatEntry(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const peerId = normalizePeerId(entry.peerId);
    if (!peerId) return null;
    const label = String(entry.label || entry.title || `Chat ${peerId}`)
      .trim()
      .slice(0, 160);
    const chatType =
      typeof entry.chatType === 'string' && entry.chatType.trim()
        ? entry.chatType.trim().slice(0, 32)
        : 'unknown';
    const clientVersion =
      entry.clientVersion === Constants.CLIENT_VERSIONS.WEB_A ||
      entry.clientVersion === Constants.CLIENT_VERSIONS.WEB_K
        ? entry.clientVersion
        : 'any';
    return {
      peerId,
      label: label || `Chat ${peerId}`,
      chatType,
      clientVersion,
      addedAt: typeof entry.addedAt === 'number' ? entry.addedAt : Date.now(),
    };
  }

  function dedupeChatList(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const clean = sanitizeChatEntry(item);
      if (!clean) continue;
      if (seen.has(clean.peerId)) continue;
      seen.add(clean.peerId);
      out.push(clean);
    }
    return out;
  }

  /**
   * Determines whether automatic concealment applies to the given chat peer ID.
   * Fail-safe rule: unknown/unidentifiable peer IDs always return false.
   */
  function shouldAutoHideChat(settings, rawPeerId) {
    const peerId = normalizePeerId(rawPeerId);
    if (!peerId) {
      return false;
    }
    const mode =
      settings && settings.filterMode
        ? settings.filterMode
        : Constants.FILTER_MODES.INCLUDE_ALL;

    if (mode === Constants.FILTER_MODES.INCLUDE_ALL) {
      return true;
    }

    if (mode === Constants.FILTER_MODES.EXCLUDE_LIST) {
      const excluded = dedupeChatList(settings && settings.excludeList);
      return !excluded.some((entry) => entry.peerId === peerId);
    }

    if (mode === Constants.FILTER_MODES.INCLUDE_LIST) {
      const included = dedupeChatList(settings && settings.includeList);
      return included.some((entry) => entry.peerId === peerId);
    }

    // Unknown mode fails safe
    return false;
  }

  function isChatInList(list, rawPeerId) {
    const peerId = normalizePeerId(rawPeerId);
    if (!peerId || !Array.isArray(list)) return false;
    return list.some((item) => normalizePeerId(item && item.peerId) === peerId);
  }

  function addChatToList(list, entry) {
    const clean = sanitizeChatEntry(entry);
    if (!clean) {
      return { ok: false, error: 'Cannot add chat without a valid peer ID.', list: dedupeChatList(list) };
    }
    const current = dedupeChatList(list);
    if (current.some((item) => item.peerId === clean.peerId)) {
      return { ok: false, duplicate: true, error: 'This chat is already in the list.', list: current };
    }
    return { ok: true, entry: clean, list: [clean, ...current] };
  }

  function removeChatFromList(list, rawPeerId) {
    const peerId = normalizePeerId(rawPeerId);
    const current = dedupeChatList(list);
    if (!peerId) return current;
    return current.filter((item) => item.peerId !== peerId);
  }

  function renameChatInList(list, rawPeerId, newLabel) {
    const peerId = normalizePeerId(rawPeerId);
    const trimmed = String(newLabel || '').trim().slice(0, 160);
    if (!peerId) {
      return { ok: false, error: 'Invalid chat peer ID.', list: dedupeChatList(list) };
    }
    if (!trimmed) {
      return { ok: false, error: 'Chat label cannot be empty.', list: dedupeChatList(list) };
    }
    const current = dedupeChatList(list);
    let found = false;
    const updated = current.map((item) => {
      if (item.peerId === peerId) {
        found = true;
        return { ...item, label: trimmed };
      }
      return item;
    });
    if (!found) {
      return { ok: false, error: 'Chat entry not found.', list: current };
    }
    return { ok: true, list: updated };
  }

  function getQuickAddAction(settings, chatInfo) {
    const mode = (settings && settings.filterMode) || Constants.FILTER_MODES.INCLUDE_ALL;
    const peerId = chatInfo ? normalizePeerId(chatInfo.peerId) : null;

    if (mode === Constants.FILTER_MODES.INCLUDE_ALL) {
      return {
        disabled: true,
        action: 'none',
        label: 'Include Everything Active',
        reason: 'Switch to Exclude List or Include List mode to add individual chats.',
      };
    }

    if (!peerId) {
      return {
        disabled: true,
        action: 'none',
        label: mode === Constants.FILTER_MODES.EXCLUDE_LIST ? 'Exclude This Chat' : 'Include This Chat',
        reason: 'Open a Telegram chat with a verifiable peer ID to use quick-add.',
      };
    }

    if (mode === Constants.FILTER_MODES.EXCLUDE_LIST) {
      const exists = isChatInList(settings.excludeList, peerId);
      return {
        disabled: false,
        action: exists ? 'remove-exclude' : 'add-exclude',
        label: exists ? 'Remove from Exclude List' : 'Exclude This Chat',
        inList: exists,
        reason: exists ? 'Currently excluded from automatic hiding.' : 'Messages here will remain visible after adding.',
      };
    }

    const exists = isChatInList(settings.includeList, peerId);
    return {
      disabled: false,
      action: exists ? 'remove-include' : 'add-include',
      label: exists ? 'Remove from Include List' : 'Include This Chat',
      inList: exists,
      reason: exists ? 'Currently targeted for automatic hiding.' : 'Add this chat to hide eligible messages here.',
    };
  }

  function mergeChatLists(existingList, incomingList) {
    const existing = dedupeChatList(existingList);
    const incoming = dedupeChatList(incomingList);
    const seen = new Set(existing.map((e) => e.peerId));
    const merged = [...existing];
    for (const item of incoming) {
      if (!seen.has(item.peerId)) {
        seen.add(item.peerId);
        merged.push(item);
      }
    }
    return merged;
  }

  return {
    normalizePeerId,
    sanitizeChatEntry,
    dedupeChatList,
    shouldAutoHideChat,
    isChatInList,
    addChatToList,
    removeChatFromList,
    renameChatInList,
    getQuickAddAction,
    mergeChatLists,
  };
});
