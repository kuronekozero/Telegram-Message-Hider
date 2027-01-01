'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Timer = require('../lib/timer.js');

test('parseDuration handles 0ms, 0s, ms, s, m, h and rejects invalid inputs', () => {
  assert.deepEqual(Timer.parseDuration('0ms'), { ok: true, ms: 0 });
  assert.deepEqual(Timer.parseDuration('0s'), { ok: true, ms: 0 });
  assert.deepEqual(Timer.parseDuration('500ms'), { ok: true, ms: 500 });
  assert.deepEqual(Timer.parseDuration('3s'), { ok: true, ms: 3000 });
  assert.deepEqual(Timer.parseDuration('15s'), { ok: true, ms: 15000 });
  assert.deepEqual(Timer.parseDuration('30s'), { ok: true, ms: 30000 });
  assert.deepEqual(Timer.parseDuration('1m'), { ok: true, ms: 60000 });
  assert.deepEqual(Timer.parseDuration('5m'), { ok: true, ms: 300000 });
  assert.deepEqual(Timer.parseDuration('24h'), { ok: true, ms: 86400000 });

  assert.equal(Timer.parseDuration('').ok, false);
  assert.equal(Timer.parseDuration('-5s').ok, false);
  assert.equal(Timer.parseDuration('abc').ok, false);
  assert.equal(Timer.parseDuration('25h').ok, false);
  assert.equal(Timer.parseDuration('3d').ok, false);
});

test('parseDurationParts validates numeric value and unit combination', () => {
  assert.deepEqual(Timer.parseDurationParts('1.5', 's'), { ok: true, ms: 1500 });
  assert.deepEqual(Timer.parseDurationParts(0, 'ms'), { ok: true, ms: 0 });
  assert.equal(Timer.parseDurationParts('', 's').ok, false);
  assert.equal(Timer.parseDurationParts(-1, 'm').ok, false);
  assert.equal(Timer.parseDurationParts(25, 'h').ok, false);
  assert.equal(Timer.parseDurationParts(10, 'days').ok, false);
});

test('formatDuration, formatCountdownBadge, and splitDuration round-trip cleanly', () => {
  assert.equal(Timer.formatDuration(0), '0s');
  assert.equal(Timer.formatDuration(500), '500ms');
  assert.equal(Timer.formatDuration(3000), '3s');
  assert.equal(Timer.formatDuration(60000), '1m');
  assert.equal(Timer.formatDuration(300000), '5m');
  assert.equal(Timer.formatCountdownBadge(2400), '3s');
  assert.equal(Timer.formatCountdownBadge(450), '500ms');
  assert.deepEqual(Timer.splitDuration(300000), { value: 5, unit: 'm' });
  assert.deepEqual(Timer.splitDuration(500), { value: 500, unit: 'ms' });
});

test('evaluatePendingRecords handles overdue deadlines, multiple messages, and pause suspension', () => {
  const records = {
    'web-a:1:10': { state: 'pending', hideAt: 1000 },
    'web-a:1:11': { state: 'pending', hideAt: 2500 },
    'web-a:1:12': { state: 'pending', hideAt: 5000 },
    'web-a:1:13': { state: 'hidden', hideAt: 500 },
  };

  // While paused, nothing becomes due even if deadline passed
  const pausedRes = Timer.evaluatePendingRecords(records, 3000, {
    enabled: true,
    pauseUntil: 4000,
  });
  assert.equal(pausedRes.suspended, true);
  assert.deepEqual(pausedRes.dueKeys, []);

  // Once pause ends at 4001, overdue messages fire immediately while future ones stay active
  const resumedRes = Timer.evaluatePendingRecords(records, 4001, {
    enabled: true,
    pauseUntil: 4000,
  });
  assert.equal(resumedRes.suspended, false);
  assert.deepEqual(resumedRes.dueKeys, ['web-a:1:10', 'web-a:1:11']);
  assert.equal(resumedRes.activePending.length, 1);
  assert.equal(resumedRes.activePending[0].key, 'web-a:1:12');
  assert.equal(resumedRes.activePending[0].remainingMs, 999);

  // Disabled master switch suspends sweep
  const disabledRes = Timer.evaluatePendingRecords(records, 9999, {
    enabled: false,
    pauseUntil: 0,
  });
  assert.equal(disabledRes.suspended, true);
  assert.deepEqual(disabledRes.dueKeys, []);
});

test('computePauseUntil validates positive durations up to 24h', () => {
  const res = Timer.computePauseUntil(5, 10000);
  assert.equal(res.ok, true);
  assert.equal(res.pauseUntil, 10000 + 300000);
  assert.equal(Timer.isPaused(res.pauseUntil, 15000), true);
  assert.equal(Timer.isPaused(res.pauseUntil, res.pauseUntil), false);
  assert.equal(Timer.computePauseUntil(0).ok, false);
  assert.equal(Timer.computePauseUntil(24 * 60 + 1).ok, false);
});

test('defaults use 1-minute minimum preset, all_messages scope, and viewing-only countdown', () => {
  const Constants = require('../lib/constants.js');
  assert.equal(Constants.DEFAULT_DELAY_MS, 60000);
  assert.equal(Constants.DEFAULT_SETTINGS.scope, Constants.HIDING_SCOPES.ALL_MESSAGES);
  assert.equal(Constants.DEFAULT_SETTINGS.onlyCountWhenViewingChat, true);
  assert.equal(Constants.DELAY_PRESETS[0].label, '1m');
  assert.equal(Constants.DELAY_PRESETS[0].ms, 60000);
});

test('advancePendingRecords freezes countdown when switching chats or hiding tab and resumes cleanly', () => {
  const records = {
    'web-a:111:10': {
      key: 'web-a:111:10',
      chatPeerId: '111',
      state: 'pending',
      remainingMs: 60000,
      lastTickAt: 1000,
      hideAt: 61000,
    },
    'web-a:222:20': {
      key: 'web-a:222:20',
      chatPeerId: '222',
      state: 'pending',
      remainingMs: 60000,
      lastTickAt: null,
      hideAt: 61000,
    },
  };

  // Viewing chat 111 for 15s: chat 111 drops to 45s, chat 222 stays frozen at 60s
  const r1 = Timer.advancePendingRecords(records, 16000, {
    enabled: true,
    pauseUntil: 0,
    onlyCountWhenViewingChat: true,
    tabVisible: true,
    activeChatPeerId: '111',
  });
  assert.equal(records['web-a:111:10'].remainingMs, 45000);
  assert.equal(records['web-a:111:10'].lastTickAt, 16000);
  assert.equal(records['web-a:222:20'].remainingMs, 60000);
  assert.equal(records['web-a:222:20'].lastTickAt, null);
  assert.deepEqual(r1.dueKeys, []);

  // Switch tab hidden for 2 minutes: chat 111 freezes at 45s and clears lastTickAt
  Timer.advancePendingRecords(records, 136000, {
    enabled: true,
    pauseUntil: 0,
    onlyCountWhenViewingChat: true,
    tabVisible: false,
    activeChatPeerId: '111',
  });
  assert.equal(records['web-a:111:10'].remainingMs, 45000);
  assert.equal(records['web-a:111:10'].lastTickAt, null);

  // Return to tab on chat 111: resumes at 45s (does NOT expire immediately)
  const r3 = Timer.advancePendingRecords(records, 136000, {
    enabled: true,
    pauseUntil: 0,
    onlyCountWhenViewingChat: true,
    tabVisible: true,
    activeChatPeerId: '111',
  });
  assert.equal(records['web-a:111:10'].remainingMs, 45000);
  assert.equal(records['web-a:111:10'].lastTickAt, 136000);
  assert.deepEqual(r3.dueKeys, []);

  // Keep viewing chat 111 for 45s more -> now expires!
  const r4 = Timer.advancePendingRecords(records, 181000, {
    enabled: true,
    pauseUntil: 0,
    onlyCountWhenViewingChat: true,
    tabVisible: true,
    activeChatPeerId: '111',
  });
  assert.deepEqual(r4.dueKeys, ['web-a:111:10']);
  assert.equal(records['web-a:222:20'].remainingMs, 60000);
});

test('reconcilePendingRecords cancels, reschedules, and leaves hidden records intact when settings change', () => {
  const baseSettings = {
    enabled: true,
    delayMs: 60000,
    scope: 'all_messages',
    messageMode: 'existing_and_new',
    onlyCountWhenViewingChat: true,
  };

  // Scope change from all_messages to outgoing_only cancels incoming pending, keeps outgoing pending and hidden
  const rScope = {
    'web-a:1:1': { key: 'web-a:1:1', chatPeerId: '1', direction: 'in', state: 'pending', remainingMs: 40000, hideAt: 41000, lastTickAt: 1000 },
    'web-a:1:2': { key: 'web-a:1:2', chatPeerId: '1', direction: 'out', state: 'pending', remainingMs: 40000, hideAt: 41000, lastTickAt: 1000 },
    'web-a:1:3': { key: 'web-a:1:3', chatPeerId: '1', direction: 'in', state: 'hidden', remainingMs: 0, hideAt: 500, lastTickAt: null },
  };
  const s1 = Timer.reconcilePendingRecords(
    rScope,
    baseSettings,
    { ...baseSettings, scope: 'outgoing_only' },
    5000,
    { activeChatPeerId: '1', tabVisible: true }
  );
  assert.deepEqual(s1.canceledKeys, ['web-a:1:1']);
  assert.deepEqual(s1.rescheduledKeys, []);
  assert.deepEqual(s1.dueKeys, []);

  // Switching existing_and_new -> new_only cancels all pending timers
  const rMode = {
    'web-a:1:1': { key: 'web-a:1:1', chatPeerId: '1', direction: 'out', state: 'pending', remainingMs: 30000, hideAt: 35000, lastTickAt: 5000 },
    'web-a:1:2': { key: 'web-a:1:2', chatPeerId: '1', direction: 'in', state: 'pending', remainingMs: 30000, hideAt: 35000, lastTickAt: 5000 },
  };
  const s2 = Timer.reconcilePendingRecords(
    rMode,
    baseSettings,
    { ...baseSettings, messageMode: 'new_only' },
    5000
  );
  assert.deepEqual(s2.canceledKeys.sort(), ['web-a:1:1', 'web-a:1:2']);

  // Changing delayMs reschedules surviving pending records (and 0ms marks them due)
  const rDelay = {
    'web-a:1:1': { key: 'web-a:1:1', chatPeerId: '1', direction: 'out', state: 'pending', remainingMs: 50000, hideAt: 55000, lastTickAt: 5000 },
  };
  const s3 = Timer.reconcilePendingRecords(
    rDelay,
    baseSettings,
    { ...baseSettings, delayMs: 300000 },
    5000,
    { activeChatPeerId: '1', tabVisible: true }
  );
  assert.deepEqual(s3.rescheduledKeys, ['web-a:1:1']);
  assert.equal(rDelay['web-a:1:1'].remainingMs, 300000);
  assert.equal(rDelay['web-a:1:1'].hideAt, 305000);

  const s3Zero = Timer.reconcilePendingRecords(
    rDelay,
    { ...baseSettings, delayMs: 300000 },
    { ...baseSettings, delayMs: 0 },
    5000
  );
  assert.deepEqual(s3Zero.dueKeys, ['web-a:1:1']);
  assert.equal(rDelay['web-a:1:1'].remainingMs, 0);

  // Disabling master toggle cancels all pending timers
  const rDisable = {
    'web-a:1:1': { key: 'web-a:1:1', chatPeerId: '1', direction: 'out', state: 'pending', remainingMs: 30000, hideAt: 35000, lastTickAt: 5000 },
    'web-a:1:2': { key: 'web-a:1:2', chatPeerId: '1', direction: 'in', state: 'hidden', remainingMs: 0, hideAt: 500, lastTickAt: null },
  };
  const s4 = Timer.reconcilePendingRecords(
    rDisable,
    baseSettings,
    { ...baseSettings, enabled: false },
    5000
  );
  assert.deepEqual(s4.canceledKeys, ['web-a:1:1']);

  // Chat exclusion cancels pending timers only for ineligible chats
  const rFilter = {
    'web-a:10:1': { key: 'web-a:10:1', chatPeerId: '10', direction: 'out', state: 'pending', remainingMs: 30000, hideAt: 35000, lastTickAt: 5000 },
    'web-a:20:1': { key: 'web-a:20:1', chatPeerId: '20', direction: 'out', state: 'pending', remainingMs: 30000, hideAt: 35000, lastTickAt: 5000 },
  };
  const s5 = Timer.reconcilePendingRecords(
    rFilter,
    baseSettings,
    baseSettings,
    5000,
    { isChatEligible: (peerId) => peerId !== '10' }
  );
  assert.deepEqual(s5.canceledKeys, ['web-a:10:1']);
});

