'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Constants = require('../lib/constants.js');
const Filtering = require('../lib/filtering.js');

test('filtering modes obey include_all, exclude_list, and include_list strictly by peer ID', () => {
  const excludeSettings = {
    filterMode: Constants.FILTER_MODES.EXCLUDE_LIST,
    excludeList: [{ peerId: '6224791085', label: 'Leon' }],
    includeList: [],
  };
  assert.equal(Filtering.shouldAutoHideChat(excludeSettings, '6224791085'), false);
  assert.equal(Filtering.shouldAutoHideChat(excludeSettings, '9999999999'), true);
  assert.equal(Filtering.shouldAutoHideChat(excludeSettings, '-1001829405122'), true);

  const includeSettings = {
    filterMode: Constants.FILTER_MODES.INCLUDE_LIST,
    excludeList: [],
    includeList: [{ peerId: '-1001829405122', label: 'Work Group' }],
  };
  assert.equal(Filtering.shouldAutoHideChat(includeSettings, '-1001829405122'), true);
  assert.equal(Filtering.shouldAutoHideChat(includeSettings, '6224791085'), false);

  const globalSettings = {
    filterMode: Constants.FILTER_MODES.INCLUDE_ALL,
    excludeList: [{ peerId: '6224791085', label: 'Leon' }],
    includeList: [],
  };
  assert.equal(Filtering.shouldAutoHideChat(globalSettings, '6224791085'), true);
  assert.equal(Filtering.shouldAutoHideChat(globalSettings, 'saved'), true);
});

test('unknown or non-numeric peer IDs always fail safe', () => {
  const globalSettings = { filterMode: Constants.FILTER_MODES.INCLUDE_ALL };
  assert.equal(Filtering.shouldAutoHideChat(globalSettings, null), false);
  assert.equal(Filtering.shouldAutoHideChat(globalSettings, ''), false);
  assert.equal(Filtering.shouldAutoHideChat(globalSettings, 'Leon'), false);
  assert.equal(Filtering.shouldAutoHideChat(globalSettings, '@username'), false);
});

test('addChatToList prevents duplicates and renameChatInList preserves peer ID', () => {
  const first = Filtering.addChatToList([], { peerId: '6224791085', label: 'Leon', chatType: 'private' });
  assert.equal(first.ok, true);
  assert.equal(first.list.length, 1);

  const dup = Filtering.addChatToList(first.list, { peerId: '6224791085', label: 'Leon Renamed' });
  assert.equal(dup.ok, false);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.list.length, 1);

  const renamed = Filtering.renameChatInList(first.list, '6224791085', 'Best Friend Leon');
  assert.equal(renamed.ok, true);
  assert.equal(renamed.list[0].peerId, '6224791085');
  assert.equal(renamed.list[0].label, 'Best Friend Leon');

  assert.equal(Filtering.renameChatInList(first.list, '6224791085', '   ').ok, false);
});

test('getQuickAddAction respects filter mode and unidentifiable chats', () => {
  const chat = { peerId: '6224791085', title: 'Leon' };
  const unknownChat = { peerId: null, title: 'Unknown' };

  const globalAction = Filtering.getQuickAddAction(
    { filterMode: Constants.FILTER_MODES.INCLUDE_ALL },
    chat
  );
  assert.equal(globalAction.disabled, true);

  const unknownAction = Filtering.getQuickAddAction(
    { filterMode: Constants.FILTER_MODES.EXCLUDE_LIST, excludeList: [] },
    unknownChat
  );
  assert.equal(unknownAction.disabled, true);

  const excludeAction = Filtering.getQuickAddAction(
    { filterMode: Constants.FILTER_MODES.EXCLUDE_LIST, excludeList: [] },
    chat
  );
  assert.equal(excludeAction.disabled, false);
  assert.equal(excludeAction.label, 'Exclude This Chat');
  assert.equal(excludeAction.action, 'add-exclude');

  const alreadyExcluded = Filtering.getQuickAddAction(
    { filterMode: Constants.FILTER_MODES.EXCLUDE_LIST, excludeList: [{ peerId: '6224791085', label: 'Leon' }] },
    chat
  );
  assert.equal(alreadyExcluded.action, 'remove-exclude');
});

test('normalizePeerId extracts IDs from Telegram Web URLs, hash fragments, and topic suffixes', () => {
  assert.equal(Filtering.normalizePeerId('6224791085'), '6224791085');
  assert.equal(Filtering.normalizePeerId('#6224791085'), '6224791085');
  assert.equal(Filtering.normalizePeerId('#-1001829405122'), '-1001829405122');
  assert.equal(Filtering.normalizePeerId('https://web.telegram.org/a/#-1001829405122_42'), '-1001829405122');
  assert.equal(Filtering.normalizePeerId('https://web.telegram.org/k/#6224791085?foo=bar'), '6224791085');
  assert.equal(Filtering.normalizePeerId('https://web.telegram.org/a/#saved'), 'saved');
  assert.equal(Filtering.normalizePeerId('https://web.telegram.org/a/#@username'), null);
  assert.equal(Filtering.normalizePeerId('https://web.telegram.org/a/'), null);
});

