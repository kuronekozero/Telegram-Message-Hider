/**
 * Telegram Local Message Hider — Client-Specific DOM Adapters
 *
 * Supported clients:
 * - Telegram Web A (https://web.telegram.org/a/...) — dedicated adapter
 * - Telegram Web K (https://web.telegram.org/k/...) — dedicated adapter
 *
 * Telegram Web Z (https://webz.telegram.org/):
 * Not enabled or claimed as supported because its live authenticated DOM could
 * not be verified. If encountered, detectClient() returns 'unknown' and the
 * extension fails safely without modifying messages.
 *
 * Cross-client ID normalization note:
 * Web K channel/supergroup message IDs (data-mid) can include a 2^32 offset
 * relative to Web A message IDs depending on build. Because we do not guess
 * ID conversion offsets, all persistent keys are namespaced by client version
 * (e.g. "web-a:<peerId>:<msgId>" vs "web-k:<peerId>:<msgId>").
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
  const api = factory(constants, filtering);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.TLMH = root.TLMH || {};
  root.TLMH.DomAdapters = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Constants, Filtering) {
  'use strict';

  function hasClass(el, name) {
    return Boolean(el && el.classList && el.classList.contains(name));
  }

  function queryFirst(root, selectors) {
    if (!root || typeof root.querySelector !== 'function') return null;
    for (const sel of selectors) {
      const node = root.querySelector(sel);
      if (node) return node;
    }
    return null;
  }

  function queryAllUnique(root, selectors) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    const seen = new Set();
    const out = [];
    for (const sel of selectors) {
      const nodes = root.querySelectorAll(sel);
      for (const node of nodes) {
        if (!seen.has(node)) {
          seen.add(node);
          out.push(node);
        }
      }
    }
    return out;
  }

  function inferChatType(peerId, title, el) {
    const lowerTitle = String(title || '').trim().toLowerCase();
    if (peerId === 'saved' || lowerTitle === 'saved messages') {
      return 'saved';
    }
    if (el && typeof el.getAttribute === 'function') {
      const explicitType = el.getAttribute('data-peer-type') || el.getAttribute('data-chat-type');
      if (explicitType) return explicitType.toLowerCase();
    }
    if (typeof peerId === 'string') {
      if (peerId.startsWith('-100')) return 'supergroup/channel';
      if (peerId.startsWith('-')) return 'group';
      if (/^\d+$/.test(peerId)) return 'private';
    }
    return 'unknown';
  }

  /**
   * Parses Telegram Web A hash routes like:
   *  - "#6224791085"
   *  - "#-1001829405122"
   *  - "#-1001829405122_42" (topic/thread ID suffix stripped)
   *  - "#saved"
   * Never returns usernames or arbitrary text as a peer ID.
   */
  function parseWebAPeerIdFromHash(hash) {
    if (typeof hash !== 'string') return null;
    const raw = hash.replace(/^#/, '').split('?')[0].trim();
    if (!raw) return null;
    if (raw === 'saved') return 'saved';
    const topicSplit = raw.split('_')[0];
    return Filtering.normalizePeerId(topicSplit);
  }

  /**
   * Parses Telegram Web K hash routes like:
   *  - "#6224791085"
   *  - "#-1001829405122"
   *  - "#-409122334"
   * Rejects "#@username" (requires DOM data-peer-id fallback).
   */
  function parseWebKPeerIdFromHash(hash) {
    if (typeof hash !== 'string') return null;
    const raw = hash.replace(/^#/, '').split('?')[0].trim();
    if (!raw || raw.startsWith('@')) return null;
    return Filtering.normalizePeerId(raw);
  }

  /**
   * Returns true if a message ID string appears to be a temporary/local unsent ID.
   * Web A often assigns floating-point or negative/prefixed local IDs before server ack.
   */
  function isTemporaryMessageId(rawId) {
    if (rawId === null || rawId === undefined) return true;
    const str = String(rawId).trim();
    if (!str) return true;
    if (str.includes('.') || str.startsWith('-') || str.startsWith('local') || str.startsWith('tmp')) {
      return true;
    }
    return !/^\d+$/.test(str);
  }

  /**
   * Detects which Telegram Web client is active from URL and/or DOM markers.
   */
  function detectClient(locationLike, doc) {
    const href = locationLike && locationLike.href ? String(locationLike.href) : '';
    const hostname = locationLike && locationLike.hostname ? String(locationLike.hostname).toLowerCase() : '';
    const pathname = locationLike && locationLike.pathname ? String(locationLike.pathname).toLowerCase() : '';

    if (hostname === 'webz.telegram.org') {
      return Constants.CLIENT_VERSIONS.UNKNOWN;
    }

    if (hostname === 'web.telegram.org' || !hostname) {
      if (pathname.startsWith('/a/') || pathname === '/a') {
        return Constants.CLIENT_VERSIONS.WEB_A;
      }
      if (pathname.startsWith('/k/') || pathname === '/k') {
        return Constants.CLIENT_VERSIONS.WEB_K;
      }
    }

    if (doc && typeof doc.querySelector === 'function') {
      if (doc.querySelector('.MessageList .Message[data-message-id], #MiddleColumn .MessageList')) {
        return Constants.CLIENT_VERSIONS.WEB_A;
      }
      if (doc.querySelector('.bubbles .bubble[data-mid], .chat.active[data-peer-id], .chatlist-chat[data-peer-id]')) {
        return Constants.CLIENT_VERSIONS.WEB_K;
      }
    }

    if (href.includes('/a/#')) return Constants.CLIENT_VERSIONS.WEB_A;
    if (href.includes('/k/#')) return Constants.CLIENT_VERSIONS.WEB_K;
    return Constants.CLIENT_VERSIONS.UNKNOWN;
  }

  /**
   * Shared helper to extract send-button / composer matches safely.
   */
  function createWebAAdapter() {
    const MESSAGE_SELECTORS = [
      '.MessageList .Message[data-message-id]',
      '.MessageList .Message[id^="message-"]',
      '.Message[data-message-id]',
      '.Message[id^="message-"]',
    ];

    const LIST_ROOT_SELECTORS = [
      '.MessageList',
      '#MiddleColumn .messages-container',
      '.MiddleColumn',
    ];

    const COMPOSER_SELECTORS = [
      '#editable-message-text',
      '.input-message-input',
      '.Composer .form-control',
      '[contenteditable="true"]',
    ];

    const SEND_BUTTON_SELECTORS = [
      'button.main-button.send',
      'button.Button.send',
      'button[aria-label="Send Message"]',
      'button[aria-label="Send"]',
      '.Composer .send',
    ];

    function isServiceElement(el) {
      if (!el) return true;
      return (
        hasClass(el, 'ActionMessage') ||
        hasClass(el, 'is-action') ||
        hasClass(el, 'sticky-date') ||
        hasClass(el, 'local-date') ||
        hasClass(el, 'message-date-group') ||
        el.getAttribute('data-is-service') === 'true' ||
        Boolean(el.querySelector && el.querySelector('.action-message-text') && !el.querySelector('.text-content, .Media, .File, .Album, .Audio, .Sticker'))
      );
    }

    function extractRawMessageId(el) {
      if (!el || typeof el.getAttribute !== 'function') return null;
      const attr = el.getAttribute('data-message-id');
      if (attr && attr.trim()) return attr.trim();
      const id = el.getAttribute('id') || '';
      const match = id.match(/^message-(.+)$/);
      if (match && match[1]) return match[1].trim();
      return null;
    }

    function extractMessageId(el) {
      const raw = extractRawMessageId(el);
      if (isTemporaryMessageId(raw)) return null;
      return raw;
    }

    function isOutgoing(el) {
      if (!el) return false;
      return (
        hasClass(el, 'own') ||
        hasClass(el, 'is-own') ||
        hasClass(el, 'is-out') ||
        el.getAttribute('data-is-own') === 'true'
      );
    }

    function getSendingState(el) {
      if (!el) return 'unknown';
      const explicit = el.getAttribute('data-sending-state');
      if (explicit === 'pending' || explicit === 'sending') return 'pending';
      if (explicit === 'failed' || explicit === 'error') return 'failed';
      if (explicit === 'sent' || explicit === 'read') return 'sent';

      if (
        hasClass(el, 'is-failed') ||
        hasClass(el, 'has-error') ||
        el.querySelector('.icon-message-failed, .message-failed, .Failed')
      ) {
        return 'failed';
      }

      if (
        hasClass(el, 'is-sending') ||
        hasClass(el, 'pending') ||
        hasClass(el, 'sending') ||
        hasClass(el, 'has-sending') ||
        el.getAttribute('data-is-sending') === 'true' ||
        el.querySelector('.icon-message-pending, .icon-schedule, .ProgressSpinner, .upload-progress, .Loading')
      ) {
        return 'pending';
      }

      const rawId = extractRawMessageId(el);
      if (isTemporaryMessageId(rawId)) return 'pending';

      if (
        el.querySelector('.icon-message-succeeded, .icon-message-read, .icon-check, .icon-checks, .MessageOutgoingStatus')
      ) {
        return 'sent';
      }

      return 'sent';
    }

    function getAlbumInfo(el, doc) {
      if (!el) return { isAlbum: false, memberIds: [], elements: [] };
      const groupedId = el.getAttribute('data-grouped-id');
      const albumContainer = el.querySelector('.Album, .message-album, .album-wrapper') || (hasClass(el, 'has-album') ? el : null);

      const memberIdSet = new Set();
      const elementSet = new Set([el]);

      const ownId = extractMessageId(el);
      if (ownId) memberIdSet.add(ownId);

      if (groupedId && doc && typeof doc.querySelectorAll === 'function') {
        const siblings = doc.querySelectorAll(`.Message[data-grouped-id="${groupedId}"]`);
        for (const sib of siblings) {
          elementSet.add(sib);
          const sid = extractMessageId(sib);
          if (sid) memberIdSet.add(sid);
        }
      }

      if (albumContainer && typeof albumContainer.querySelectorAll === 'function') {
        const items = albumContainer.querySelectorAll('[data-message-id]');
        for (const item of items) {
          const iid = item.getAttribute('data-message-id');
          if (!isTemporaryMessageId(iid)) memberIdSet.add(iid.trim());
        }
      }

      const isAlbum = Boolean(groupedId || albumContainer || memberIdSet.size > 1);
      return {
        isAlbum,
        groupedId: groupedId || null,
        memberIds: Array.from(memberIdSet),
        elements: Array.from(elementSet),
      };
    }

    function getActiveChat(doc, locationLike) {
      const header = queryFirst(doc, ['.MiddleHeader', '#MiddleColumn .MiddleHeader', '.ChatHeader']);
      const titleEl = queryFirst(doc, [
        '.MiddleHeader .ChatInfo .fullName',
        '.MiddleHeader .title h3',
        '.MiddleHeader .ChatInfo .title',
        '.MiddleHeader .SavedMessages h3',
      ]);
      const title = titleEl ? String(titleEl.textContent || '').trim() : '';

      let peerId = null;
      if (header && header.getAttribute('data-peer-id')) {
        peerId = Filtering.normalizePeerId(header.getAttribute('data-peer-id'));
      }
      if (!peerId) {
        const listEl = queryFirst(doc, ['.MessageList[data-peer-id]', '#MiddleColumn[data-peer-id]']);
        if (listEl) peerId = Filtering.normalizePeerId(listEl.getAttribute('data-peer-id'));
      }
      if (!peerId && locationLike) {
        peerId = parseWebAPeerIdFromHash(locationLike.hash);
      }

      const chatType = inferChatType(peerId, title, header);
      return {
        clientVersion: Constants.CLIENT_VERSIONS.WEB_A,
        peerId,
        title: title || (peerId ? `Chat ${peerId}` : ''),
        chatType,
        identifiable: Boolean(peerId),
      };
    }

    function getMessageElements(doc) {
      const candidates = queryAllUnique(doc, MESSAGE_SELECTORS);
      return candidates.filter((el) => !isServiceElement(el));
    }

    function getMessageListRoot(doc) {
      return queryFirst(doc, LIST_ROOT_SELECTORS);
    }

    const SIDEBAR_ROW_SELECTORS = [
      '.ChatList .ListItem.Chat',
      '.chat-list .ListItem.Chat',
      '.ListItem.Chat',
    ];

    const SIDEBAR_PREVIEW_SELECTORS = [
      '.last-message-summary',
      '.last-message',
      '.ListItem-button .subtitle',
      '.info .subtitle',
      '.subtitle',
    ];

    function getAllSidebarPreviewElements(doc) {
      if (!doc || typeof doc.querySelectorAll !== 'function') return [];
      const rows = queryAllUnique(doc, SIDEBAR_ROW_SELECTORS);
      const matches = [];
      for (const row of rows) {
        let rowPeerId = Filtering.normalizePeerId(row.getAttribute('data-peer-id'));
        if (!rowPeerId) {
          const link = row.querySelector('a.ListItem-button[href], a[href^="#"]');
          if (link) rowPeerId = parseWebAPeerIdFromHash(link.getAttribute('href'));
        }
        const previewEl = queryFirst(row, SIDEBAR_PREVIEW_SELECTORS);
        if (!previewEl) continue;
        const lastMessageId =
          row.getAttribute('data-last-message-id') ||
          previewEl.getAttribute('data-message-id') ||
          null;
        matches.push({
          rowEl: row,
          previewEl,
          peerId: rowPeerId,
          lastMessageId: isTemporaryMessageId(lastMessageId) ? null : String(lastMessageId).trim(),
        });
      }
      return matches;
    }

    function getSidebarPreviewElements(doc, chatPeerId) {
      const peer = Filtering.normalizePeerId(chatPeerId);
      if (!peer) return [];
      return getAllSidebarPreviewElements(doc).filter((item) => item.peerId === peer);
    }

    function getCountdownAnchor(el) {
      if (!el || typeof el.querySelector !== 'function') return el;
      return el.querySelector('.message-content-wrapper') || el;
    }

    function isComposerElement(el) {
      if (!el || typeof el.matches !== 'function') return false;
      return COMPOSER_SELECTORS.some((sel) => el.matches(sel) || Boolean(el.closest && el.closest(sel)));
    }

    function isSendButtonElement(el) {
      if (!el || typeof el.matches !== 'function') return false;
      return SEND_BUTTON_SELECTORS.some((sel) => el.matches(sel) || Boolean(el.closest && el.closest(sel)));
    }

    function isMessageElement(el) {
      if (!el || typeof el.matches !== 'function') return false;
      if (isServiceElement(el)) return false;
      return Boolean(el.matches('.Message[data-message-id], .Message[id^="message-"]'));
    }

    function closestMessageElement(el) {
      if (!el || typeof el.closest !== 'function') return null;
      const node = el.closest('.Message[data-message-id], .Message[id^="message-"]');
      return node && !isServiceElement(node) ? node : null;
    }

    return {
      clientVersion: Constants.CLIENT_VERSIONS.WEB_A,
      label: 'Telegram Web A',
      selectors: {
        messages: MESSAGE_SELECTORS,
        listRoot: LIST_ROOT_SELECTORS,
        composer: COMPOSER_SELECTORS,
        sendButton: SEND_BUTTON_SELECTORS,
      },
      isServiceElement,
      extractRawMessageId,
      extractMessageId,
      isTemporaryMessageId,
      isOutgoing,
      getSendingState,
      getAlbumInfo,
      getActiveChat,
      getMessageElements,
      getMessageListRoot,
      getSidebarPreviewElements,
      getAllSidebarPreviewElements,
      getCountdownAnchor,
      isComposerElement,
      isSendButtonElement,
      isMessageElement,
      closestMessageElement,
    };
  }

  function createWebKAdapter() {
    const MESSAGE_SELECTORS = [
      '.bubbles-group .bubble[data-mid]',
      '.bubble[data-mid]',
    ];

    const LIST_ROOT_SELECTORS = [
      '.bubbles-inner',
      '.bubbles',
      '.chat.active .bubbles',
    ];

    const COMPOSER_SELECTORS = [
      '.input-message-input[contenteditable="true"]',
      '.input-message-input',
      '.chat-input [contenteditable="true"]',
    ];

    const SEND_BUTTON_SELECTORS = [
      'button.btn-send',
      'button.send',
      '.chat-input .btn-send',
      'button[aria-label="Send"]',
    ];

    function isServiceElement(el) {
      if (!el) return true;
      return (
        hasClass(el, 'service') ||
        hasClass(el, 'is-date') ||
        hasClass(el, 'is-system') ||
        hasClass(el, 'date-wrapper') ||
        el.getAttribute('data-is-service') === 'true'
      );
    }

    function extractRawMessageId(el) {
      if (!el || typeof el.getAttribute !== 'function') return null;
      const mid = el.getAttribute('data-mid');
      if (mid && mid.trim()) return mid.trim();
      return null;
    }

    function extractMessageId(el) {
      const raw = extractRawMessageId(el);
      if (isTemporaryMessageId(raw)) return null;
      return raw;
    }

    function isOutgoing(el) {
      if (!el) return false;
      return (
        hasClass(el, 'is-out') ||
        hasClass(el, 'own') ||
        el.getAttribute('data-is-out') === 'true'
      );
    }

    function getSendingState(el) {
      if (!el) return 'unknown';
      const explicit = el.getAttribute('data-sending-state');
      if (explicit === 'pending' || explicit === 'sending') return 'pending';
      if (explicit === 'failed' || explicit === 'error') return 'failed';
      if (explicit === 'sent' || explicit === 'read') return 'sent';

      if (
        hasClass(el, 'is-error') ||
        hasClass(el, 'is-failed') ||
        el.querySelector('.tgico-sendingerror, .sending-status-error')
      ) {
        return 'failed';
      }

      if (
        hasClass(el, 'is-sending') ||
        hasClass(el, 'is-pending') ||
        el.querySelector('.tgico-sending, .sending-status-icon.is-sending, .preloader-container, .progress-ring')
      ) {
        return 'pending';
      }

      const rawId = extractRawMessageId(el);
      if (isTemporaryMessageId(rawId)) return 'pending';

      if (
        hasClass(el, 'is-sent') ||
        hasClass(el, 'is-read') ||
        el.querySelector('.tgico-check, .tgico-checks, .sending-status')
      ) {
        return 'sent';
      }

      return 'sent';
    }

    function getAlbumInfo(el, doc) {
      if (!el) return { isAlbum: false, memberIds: [], elements: [] };
      const groupedId = el.getAttribute('data-grouped-id');
      const memberIdSet = new Set();
      const elementSet = new Set([el]);

      const ownId = extractMessageId(el);
      if (ownId) memberIdSet.add(ownId);

      if (groupedId && doc && typeof doc.querySelectorAll === 'function') {
        const siblings = doc.querySelectorAll(`.bubble[data-grouped-id="${groupedId}"]`);
        for (const sib of siblings) {
          elementSet.add(sib);
          const sid = extractMessageId(sib);
          if (sid) memberIdSet.add(sid);
        }
      }

      const albumItems = el.querySelectorAll ? el.querySelectorAll('.album-item[data-mid], [data-mid]') : [];
      for (const item of albumItems) {
        const iid = item.getAttribute('data-mid');
        if (!isTemporaryMessageId(iid)) memberIdSet.add(iid.trim());
      }

      const isAlbum = Boolean(groupedId || hasClass(el, 'is-album') || memberIdSet.size > 1);
      return {
        isAlbum,
        groupedId: groupedId || null,
        memberIds: Array.from(memberIdSet),
        elements: Array.from(elementSet),
      };
    }

    function getActiveChat(doc, locationLike) {
      const chatContainer = queryFirst(doc, [
        '.chat.active[data-peer-id]',
        '.topbar .chat-info [data-peer-id]',
        '.topbar .person[data-peer-id]',
        '.chat-info[data-peer-id]',
      ]);
      const titleEl = queryFirst(doc, [
        '.topbar .chat-info .peer-title',
        '.topbar .person .user-title',
        '.chat-info .peer-title',
      ]);
      const title = titleEl ? String(titleEl.textContent || '').trim() : '';

      let peerId = chatContainer ? Filtering.normalizePeerId(chatContainer.getAttribute('data-peer-id')) : null;
      if (!peerId && locationLike) {
        peerId = parseWebKPeerIdFromHash(locationLike.hash);
      }

      const chatType = inferChatType(peerId, title, chatContainer);
      return {
        clientVersion: Constants.CLIENT_VERSIONS.WEB_K,
        peerId,
        title: title || (peerId ? `Chat ${peerId}` : ''),
        chatType,
        identifiable: Boolean(peerId),
      };
    }

    function getMessageElements(doc) {
      const candidates = queryAllUnique(doc, MESSAGE_SELECTORS);
      return candidates.filter((el) => !isServiceElement(el));
    }

    function getMessageListRoot(doc) {
      return queryFirst(doc, LIST_ROOT_SELECTORS);
    }

    const SIDEBAR_ROW_SELECTORS = [
      '.chatlist-chat[data-peer-id]',
      'a.chatlist-chat',
    ];

    const SIDEBAR_PREVIEW_SELECTORS = [
      '.dialog-subtitle-span',
      '.user-last-message',
      '.row-subtitle',
    ];

    function getAllSidebarPreviewElements(doc) {
      if (!doc || typeof doc.querySelectorAll !== 'function') return [];
      const rows = queryAllUnique(doc, SIDEBAR_ROW_SELECTORS);
      const matches = [];
      for (const row of rows) {
        let rowPeerId = Filtering.normalizePeerId(row.getAttribute('data-peer-id'));
        if (!rowPeerId) {
          rowPeerId = parseWebKPeerIdFromHash(row.getAttribute('href'));
        }
        const previewEl = queryFirst(row, SIDEBAR_PREVIEW_SELECTORS);
        if (!previewEl) continue;
        const lastMessageId =
          row.getAttribute('data-last-mid') ||
          row.getAttribute('data-mid') ||
          previewEl.getAttribute('data-mid') ||
          null;
        matches.push({
          rowEl: row,
          previewEl,
          peerId: rowPeerId,
          lastMessageId: isTemporaryMessageId(lastMessageId) ? null : String(lastMessageId).trim(),
        });
      }
      return matches;
    }

    function getSidebarPreviewElements(doc, chatPeerId) {
      const peer = Filtering.normalizePeerId(chatPeerId);
      if (!peer) return [];
      return getAllSidebarPreviewElements(doc).filter((item) => item.peerId === peer);
    }

    function getCountdownAnchor(el) {
      if (!el || typeof el.querySelector !== 'function') return el;
      return el.querySelector('.bubble-content-wrapper') || el;
    }

    function isComposerElement(el) {
      if (!el || typeof el.matches !== 'function') return false;
      return COMPOSER_SELECTORS.some((sel) => el.matches(sel) || Boolean(el.closest && el.closest(sel)));
    }

    function isSendButtonElement(el) {
      if (!el || typeof el.matches !== 'function') return false;
      return SEND_BUTTON_SELECTORS.some((sel) => el.matches(sel) || Boolean(el.closest && el.closest(sel)));
    }

    function isMessageElement(el) {
      if (!el || typeof el.matches !== 'function') return false;
      if (isServiceElement(el)) return false;
      return Boolean(el.matches('.bubble[data-mid]'));
    }

    function closestMessageElement(el) {
      if (!el || typeof el.closest !== 'function') return null;
      const node = el.closest('.bubble[data-mid]');
      return node && !isServiceElement(node) ? node : null;
    }

    return {
      clientVersion: Constants.CLIENT_VERSIONS.WEB_K,
      label: 'Telegram Web K',
      selectors: {
        messages: MESSAGE_SELECTORS,
        listRoot: LIST_ROOT_SELECTORS,
        composer: COMPOSER_SELECTORS,
        sendButton: SEND_BUTTON_SELECTORS,
      },
      isServiceElement,
      extractRawMessageId,
      extractMessageId,
      isTemporaryMessageId,
      isOutgoing,
      getSendingState,
      getAlbumInfo,
      getActiveChat,
      getMessageElements,
      getMessageListRoot,
      getSidebarPreviewElements,
      getAllSidebarPreviewElements,
      getCountdownAnchor,
      isComposerElement,
      isSendButtonElement,
      isMessageElement,
      closestMessageElement,
    };
  }

  function getAdapter(clientVersion) {
    if (clientVersion === Constants.CLIENT_VERSIONS.WEB_A) return createWebAAdapter();
    if (clientVersion === Constants.CLIENT_VERSIONS.WEB_K) return createWebKAdapter();
    return null;
  }

  return {
    detectClient,
    getAdapter,
    createWebAAdapter,
    createWebKAdapter,
    parseWebAPeerIdFromHash,
    parseWebKPeerIdFromHash,
    isTemporaryMessageId,
  };
});
