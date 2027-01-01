'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Constants = require('../lib/constants.js');
const Storage = require('../lib/storage.js');

test('makeCompositeKey keeps large Telegram IDs as strings and namespaces by client', () => {
  const webAKey = Storage.makeCompositeKey('web-a', '90071992547409931234', '4294967399');
  const webKKey = Storage.makeCompositeKey('web-k', '90071992547409931234', '4294967399');
  assert.equal(webAKey, 'web-a:90071992547409931234:4294967399');
  assert.equal(webKKey, 'web-k:90071992547409931234:4294967399');
  assert.notEqual(webAKey, webKKey);

  // Rejects temporary/non-numeric IDs and unknown client
  assert.equal(Storage.makeCompositeKey('web-a', '6224791085', '123.001'), null);
  assert.equal(Storage.makeCompositeKey('web-a', '6224791085', 'local-5'), null);
  assert.equal(Storage.makeCompositeKey('unknown', '6224791085', '100'), null);
  assert.equal(Storage.makeCompositeKey('web-a', 'Leon', '100'), null);
});

test('sanitizeRecord strips any message text or media URLs (privacy invariant)', () => {
  const dirty = {
    chatPeerId: '6224791085',
    messageId: '1005',
    chatTitle: 'Leon',
    clientVersion: 'web-a',
    direction: 'out',
    state: 'hidden',
    createdAt: 1000,
    hideAt: 4000,
    hiddenAt: 4010,
    text: 'SECRET MESSAGE TEXT',
    mediaUrl: 'https://example.com/secret.jpg',
  };
  const clean = Storage.sanitizeRecord(dirty);
  assert.equal('text' in clean, false);
  assert.equal('mediaUrl' in clean, false);
  assert.equal(clean.key, 'web-a:6224791085:1005');
});

test('enforceRecordCap applies FIFO ring-buffer eviction when cap exceeded', () => {
  let records = {};
  let order = [];
  for (let i = 1; i <= 5; i += 1) {
    const res = Storage.upsertRecords(
      records,
      order,
      {
        chatPeerId: '6224791085',
        messageId: String(i),
        chatTitle: 'Leon',
        clientVersion: 'web-a',
        direction: 'out',
        state: 'hidden',
        createdAt: i * 100,
        hideAt: i * 100,
        hiddenAt: i * 100,
      },
      3
    );
    records = res.records;
    order = res.order;
  }
  assert.equal(order.length, 3);
  assert.deepEqual(order, ['web-a:6224791085:3', 'web-a:6224791085:4', 'web-a:6224791085:5']);
  assert.equal('web-a:6224791085:1' in records, false);
  assert.equal('web-a:6224791085:5' in records, true);
});

test('removeRecordsByChat restores only the requested chat', () => {
  const initial = Storage.upsertRecords(
    {},
    [],
    [
      { chatPeerId: '111', messageId: '1', clientVersion: 'web-a', state: 'hidden' },
      { chatPeerId: '111', messageId: '2', clientVersion: 'web-a', state: 'hidden' },
      { chatPeerId: '222', messageId: '3', clientVersion: 'web-a', state: 'hidden' },
    ],
    Constants.MAX_RECORDS
  );
  const next = Storage.removeRecordsByChat(initial.records, initial.order, '111');
  assert.equal(next.removedKeys.length, 2);
  assert.deepEqual(Object.keys(next.records), ['web-a:222:3']);
});

test('export/import validates JSON schema and supports merge/replace', () => {
  const baseSettings = Storage.normalizeSettings({
    enabled: true,
    delayMs: 60000,
    filterMode: Constants.FILTER_MODES.EXCLUDE_LIST,
    excludeList: [{ peerId: '111', label: 'Alice' }],
    includeList: [],
    scope: Constants.HIDING_SCOPES.INCOMING_ONLY,
    messageMode: Constants.MESSAGE_MODES.EXISTING_AND_NEW,
    showCountdown: true,
    countdownOpacity: 0.4,
    hideSidebarPreview: false,
    onlyCountWhenViewingChat: true,
  });

  const exported = Storage.buildSettingsExport(baseSettings);
  assert.equal(exported.format, Constants.EXPORT_FORMAT);
  assert.equal(exported.schemaVersion, Constants.SCHEMA_VERSION);
  assert.equal('records' in exported, false);

  const validCheck = Storage.validateSettingsImport(JSON.stringify(exported));
  assert.equal(validCheck.ok, true);
  assert.equal(validCheck.settings.scope, Constants.HIDING_SCOPES.INCOMING_ONLY);
  assert.equal(validCheck.settings.messageMode, Constants.MESSAGE_MODES.EXISTING_AND_NEW);
  assert.equal(validCheck.settings.countdownOpacity, 0.4);
  assert.equal(validCheck.settings.onlyCountWhenViewingChat, true);

  assert.equal(Storage.normalizeCountdownOpacity(0), Constants.MIN_COUNTDOWN_OPACITY);
  assert.equal(Storage.normalizeCountdownOpacity(5), Constants.MAX_COUNTDOWN_OPACITY);
  assert.equal(Storage.normalizeCountdownOpacity('bad'), Constants.DEFAULT_COUNTDOWN_OPACITY);

  // Older exports omitting messageMode and countdownOpacity stay valid with defaults
  const legacyExport = {
    ...exported,
    settings: { ...baseSettings },
  };
  delete legacyExport.settings.messageMode;
  delete legacyExport.settings.countdownOpacity;
  const legacyCheck = Storage.validateSettingsImport(JSON.stringify(legacyExport));
  assert.equal(legacyCheck.ok, true);
  assert.equal(legacyCheck.settings.messageMode, Constants.MESSAGE_MODES.NEW_ONLY);
  assert.equal(legacyCheck.settings.countdownOpacity, Constants.DEFAULT_COUNTDOWN_OPACITY);

  // Malformed JSON and bad schema rejected cleanly
  assert.equal(Storage.validateSettingsImport('{bad json').ok, false);
  assert.equal(Storage.validateSettingsImport(JSON.stringify({ format: 'wrong', schemaVersion: 1 })).ok, false);
  assert.equal(Storage.validateSettingsImport(JSON.stringify({ ...exported, schemaVersion: 99 })).ok, false);
  assert.equal(
    Storage.validateSettingsImport(
      JSON.stringify({ ...exported, settings: { ...baseSettings, delayMs: -10 } })
    ).ok,
    false
  );
  assert.equal(
    Storage.validateSettingsImport(
      JSON.stringify({ ...exported, settings: { ...baseSettings, messageMode: 'bogus' } })
    ).ok,
    false
  );
  assert.equal(
    Storage.validateSettingsImport(
      JSON.stringify({ ...exported, settings: { ...baseSettings, countdownOpacity: 2 } })
    ).ok,
    false
  );

  // Merge vs Replace
  const current = Storage.normalizeSettings({
    ...baseSettings,
    excludeList: [{ peerId: '222', label: 'Bob' }],
  });
  const merged = Storage.applyImportedSettings(current, validCheck.settings, 'merge');
  assert.equal(merged.excludeList.length, 2);

  const replaced = Storage.applyImportedSettings(current, validCheck.settings, 'replace');
  assert.equal(replaced.excludeList.length, 1);
  assert.equal(replaced.excludeList[0].peerId, '111');
});

test('createStorageClient persists and clears using async chrome.storage.local mock', async () => {
  const backing = {};
  const mockArea = {
    get(keys, cb) {
      const out = {};
      for (const k of keys) if (k in backing) out[k] = backing[k];
      cb(out);
    },
    set(obj, cb) {
      Object.assign(backing, obj);
      cb();
    },
  };
  const client = Storage.createStorageClient(mockArea);
  await client.saveRecords(
    { 'web-a:6224791085:1003': { chatPeerId: '6224791085', messageId: '1003', clientVersion: 'web-a', state: 'hidden', createdAt: 1, hideAt: 1, hiddenAt: 2 } },
    ['web-a:6224791085:1003']
  );
  const loaded = await client.loadAll();
  assert.equal(Object.keys(loaded.records).length, 1);
  await client.clearHistory();
  const afterClear = await client.loadAll();
  assert.equal(Object.keys(afterClear.records).length, 0);
});

test('export/import includes sanitized history and merges or replaces cleanly', () => {
  const settings = Storage.normalizeSettings(Constants.DEFAULT_SETTINGS);
  const records = {
    'web-a:111:1': {
      key: 'web-a:111:1',
      chatPeerId: '111',
      messageId: '1',
      chatTitle: 'Leon',
      clientVersion: 'web-a',
      direction: 'out',
      state: 'hidden',
      createdAt: 100,
      hideAt: 200,
      hiddenAt: 200,
      text: 'MUST BE STRIPPED',
    },
    'web-a:111:2': {
      key: 'web-a:111:2',
      chatPeerId: '111',
      messageId: '2',
      chatTitle: 'Leon',
      clientVersion: 'web-a',
      direction: 'in',
      state: 'pending',
      createdAt: 150,
      hideAt: 500,
      hiddenAt: null,
      remainingMs: 350,
    },
  };
  const order = ['web-a:111:1', 'web-a:111:2'];

  const backup = Storage.buildSettingsExport(settings, records, order);
  assert.equal(Object.keys(backup.records).length, 2);
  assert.equal('text' in backup.records['web-a:111:1'], false);
  assert.deepEqual(backup.recordOrder, order);

  const parsed = Storage.validateSettingsImport(JSON.stringify(backup));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.hasHistory, true);
  assert.equal(Object.keys(parsed.records).length, 2);

  // Merge: hidden imported record upgrades pending existing record, existing unique record kept
  const currentRecords = {
    'web-a:111:1': {
      ...records['web-a:111:1'],
      state: 'pending',
      hiddenAt: null,
      remainingMs: 50,
    },
    'web-a:222:9': {
      key: 'web-a:222:9',
      chatPeerId: '222',
      messageId: '9',
      chatTitle: 'Other',
      clientVersion: 'web-a',
      direction: 'out',
      state: 'hidden',
      createdAt: 300,
      hideAt: 400,
      hiddenAt: 400,
    },
  };
  const merged = Storage.applyImportedHistory(
    currentRecords,
    ['web-a:111:1', 'web-a:222:9'],
    parsed.records,
    parsed.recordOrder,
    'merge'
  );
  assert.equal(Object.keys(merged.records).length, 3);
  assert.equal(merged.records['web-a:111:1'].state, 'hidden');

  // Replace: drops existing unique record and keeps only imported
  const replaced = Storage.applyImportedHistory(
    currentRecords,
    ['web-a:111:1', 'web-a:222:9'],
    parsed.records,
    parsed.recordOrder,
    'replace'
  );
  assert.equal(Object.keys(replaced.records).length, 2);
  assert.equal('web-a:222:9' in replaced.records, false);

  // Invalid records type rejected
  assert.equal(
    Storage.validateSettingsImport(JSON.stringify({ ...backup, records: ['bad'] })).ok,
    false
  );
});

