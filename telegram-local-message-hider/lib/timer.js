/**
 * Telegram Local Message Hider — Duration Parser, Deadlines & Pause Logic
 * Uses Date.now() timestamps so throttled/suspended tabs catch up accurately.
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
  root.TLMH.Timer = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Constants) {
  'use strict';

  const UNIT_MULTIPLIERS = Object.freeze({
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
  });

  /**
   * Parses a user-supplied duration string (e.g. "0ms", "0s", "500ms", "3s",
   * "1.5s", "1m", "5m", "2h") into integer milliseconds.
   * Returns { ok: true, ms } or { ok: false, error }.
   */
  function parseDuration(input) {
    if (typeof input === 'number') {
      return validateDelayMs(input);
    }
    if (typeof input !== 'string') {
      return { ok: false, error: 'Enter a valid duration such as 0s, 500ms, 3s, or 1m.' };
    }
    const trimmed = input.trim().toLowerCase();
    if (!trimmed) {
      return { ok: false, error: 'Duration cannot be empty.' };
    }

    const match = trimmed.match(/^([+-]?\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/);
    if (!match) {
      return {
        ok: false,
        error: 'Invalid format. Use a number with ms, s, m, or h.',
      };
    }

    const amount = Number(match[1]);
    const unit = match[2] || 's';

    if (!Number.isFinite(amount)) {
      return { ok: false, error: 'Duration must be a finite number.' };
    }
    if (amount < 0) {
      return { ok: false, error: 'Duration cannot be negative.' };
    }

    const ms = Math.round(amount * UNIT_MULTIPLIERS[unit]);
    return validateDelayMs(ms);
  }

  /**
   * Combines a numeric value and unit ('ms' | 's' | 'm' | 'h').
   */
  function parseDurationParts(rawValue, unit) {
    if (rawValue === '' || rawValue === null || rawValue === undefined) {
      return { ok: false, error: 'Enter a numeric duration value.' };
    }
    const num = Number(rawValue);
    if (!Number.isFinite(num)) {
      return { ok: false, error: 'Duration value must be a valid number.' };
    }
    if (num < 0) {
      return { ok: false, error: 'Duration cannot be negative.' };
    }
    const u = String(unit || 's').toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(UNIT_MULTIPLIERS, u)) {
      return { ok: false, error: 'Select a supported unit: ms, s, m, or h.' };
    }
    return validateDelayMs(Math.round(num * UNIT_MULTIPLIERS[u]));
  }

  function validateDelayMs(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) {
      return { ok: false, error: 'Duration must be a finite number.' };
    }
    if (ms < Constants.MIN_DELAY_MS) {
      return { ok: false, error: 'Duration cannot be negative.' };
    }
    if (ms > Constants.MAX_DELAY_MS) {
      return { ok: false, error: 'Duration cannot exceed 24 hours.' };
    }
    return { ok: true, ms: Math.round(ms) };
  }

  /**
   * Formats milliseconds into a compact human-readable string.
   */
  function formatDuration(ms) {
    const safe = Math.max(0, Math.round(Number(ms) || 0));
    if (safe === 0) return '0s';
    if (safe < 1000) return `${safe}ms`;
    if (safe < 60000) {
      const secs = safe / 1000;
      return Number.isInteger(secs) ? `${secs}s` : `${secs.toFixed(1)}s`;
    }
    if (safe < 3600000) {
      const mins = Math.floor(safe / 60000);
      const remSec = Math.round((safe % 60000) / 1000);
      return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
    }
    const hrs = Math.floor(safe / 3600000);
    const remMin = Math.round((safe % 3600000) / 60000);
    return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`;
  }

  /**
   * Formats remaining countdown time for the compact CSS pseudo-element badge.
   */
  function formatCountdownBadge(remainingMs) {
    const safe = Math.max(0, remainingMs);
    if (safe === 0) return '0s';
    if (safe < 1000) return `${Math.ceil(safe / 100) * 100}ms`;
    if (safe < 60000) return `${Math.ceil(safe / 1000)}s`;
    if (safe < 3600000) {
      const mins = Math.floor(safe / 60000);
      const secs = Math.ceil((safe % 60000) / 1000);
      return secs === 60 ? `${mins + 1}m` : `${mins}m${secs > 0 ? ` ${secs}s` : ''}`;
    }
    const hrs = Math.floor(safe / 3600000);
    const mins = Math.ceil((safe % 3600000) / 60000);
    return mins === 60 ? `${hrs + 1}h` : `${hrs}h${mins > 0 ? ` ${mins}m` : ''}`;
  }

  /**
   * Splits ms into the cleanest { value, unit } pair for UI controls.
   */
  function splitDuration(ms) {
    const safe = Math.max(0, Math.round(Number(ms) || 0));
    if (safe === 0) return { value: 0, unit: 's' };
    if (safe % 3600000 === 0) return { value: safe / 3600000, unit: 'h' };
    if (safe % 60000 === 0) return { value: safe / 60000, unit: 'm' };
    if (safe % 1000 === 0) return { value: safe / 1000, unit: 's' };
    return { value: safe, unit: 'ms' };
  }

  function computeDeadline(nowMs, delayMs) {
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const delay = Math.max(0, Math.min(Constants.MAX_DELAY_MS, Math.round(delayMs || 0)));
    return now + delay;
  }

  function isPaused(pauseUntil, nowMs) {
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    return typeof pauseUntil === 'number' && pauseUntil > now;
  }

  function getPauseRemainingMs(pauseUntil, nowMs) {
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    if (typeof pauseUntil !== 'number' || pauseUntil <= now) return 0;
    return pauseUntil - now;
  }

  function computePauseUntil(minutes, nowMs) {
    const num = Number(minutes);
    if (!Number.isFinite(num) || num <= 0) {
      return { ok: false, error: 'Pause duration must be greater than 0 minutes.' };
    }
    const ms = Math.round(num * 60 * 1000);
    if (ms > Constants.MAX_PAUSE_MS) {
      return { ok: false, error: 'Pause duration cannot exceed 24 hours.' };
    }
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    return { ok: true, pauseUntil: now + ms, durationMs: ms };
  }

  /**
   * Evaluates all pending records against current timestamp & pause state.
   * Note: During pause, previously scheduled messages stay pending and are NOT
   * hidden until the pause ends; once pause ends, overdue messages hide immediately.
   */
  function evaluatePendingRecords(records, nowMs, options) {
    const opts = options || {};
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const paused = isPaused(opts.pauseUntil, now);
    const enabled = opts.enabled !== false;

    const dueKeys = [];
    const activePending = [];

    if (!enabled || paused) {
      return { dueKeys, activePending, suspended: true };
    }

    for (const key of Object.keys(records || {})) {
      const rec = records[key];
      if (!rec || rec.state !== Constants.RECORD_STATES.PENDING) continue;
      if (typeof rec.hideAt === 'number' && rec.hideAt <= now) {
        dueKeys.push(key);
      } else {
        activePending.push({
          key,
          remainingMs: Math.max(0, (rec.hideAt || now) - now),
          hideAt: rec.hideAt || now,
        });
      }
    }

    activePending.sort((a, b) => a.hideAt - b.hideAt);
    return { dueKeys, activePending, suspended: false };
  }

  /**
   * Advances pending timers either by wall-clock deadline (default mode) OR strictly
   * while the user is actively viewing each message's chat (view-aware mode).
   *
   * Returns { dueKeys, activePending, changedKeys, suspended }.
   */
  function advancePendingRecords(records, nowMs, options) {
    const opts = options || {};
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const paused = isPaused(opts.pauseUntil, now);
    const enabled = opts.enabled !== false;
    const onlyWhenViewing = Boolean(opts.onlyCountWhenViewingChat);
    const tabVisible = opts.tabVisible !== false;
    const activeChatPeerId =
      opts.activeChatPeerId !== null && opts.activeChatPeerId !== undefined
        ? String(opts.activeChatPeerId)
        : null;

    if (!onlyWhenViewing) {
      const wall = evaluatePendingRecords(records, now, { enabled, pauseUntil: opts.pauseUntil });
      return { ...wall, changedKeys: [] };
    }

    const dueKeys = [];
    const activePending = [];
    const changedKeys = [];

    for (const key of Object.keys(records || {})) {
      const rec = records[key];
      if (!rec || rec.state !== Constants.RECORD_STATES.PENDING) continue;

      const isViewingThisChat =
        enabled &&
        !paused &&
        tabVisible &&
        activeChatPeerId !== null &&
        String(rec.chatPeerId) === activeChatPeerId;

      let remainingMs =
        typeof rec.remainingMs === 'number'
          ? rec.remainingMs
          : Math.max(0, (rec.hideAt || now) - now);

      if (!isViewingThisChat) {
        if (rec.lastTickAt !== null && rec.lastTickAt !== undefined) {
          // Freeze timer right where it was when the user looked away.
          rec.lastTickAt = null;
          rec.remainingMs = remainingMs;
          changedKeys.push(key);
        }
        activePending.push({
          key,
          remainingMs,
          hideAt: now + remainingMs,
          frozen: true,
        });
        continue;
      }

      const prevTick = typeof rec.lastTickAt === 'number' ? rec.lastTickAt : now;
      const elapsed = Math.max(0, now - prevTick);
      remainingMs = Math.max(0, remainingMs - elapsed);
      rec.remainingMs = remainingMs;
      rec.lastTickAt = now;
      rec.hideAt = now + remainingMs;
      changedKeys.push(key);

      if (remainingMs <= 0) {
        dueKeys.push(key);
      } else {
        activePending.push({
          key,
          remainingMs,
          hideAt: rec.hideAt,
          frozen: false,
        });
      }
    }

    activePending.sort((a, b) => a.remainingMs - b.remainingMs);
    return {
      dueKeys,
      activePending,
      changedKeys,
      suspended: !enabled || paused,
    };
  }

  function matchesScope(scope, direction) {
    if (scope === Constants.HIDING_SCOPES.ALL_MESSAGES) return true;
    if (scope === Constants.HIDING_SCOPES.INCOMING_ONLY) return direction === 'in';
    return direction === 'out';
  }

  /**
   * Immediately cancels, reschedules, or re-anchors existing pending records
   * whenever user settings change so active timers always obey the new settings.
   * Already-hidden records are never modified here.
   */
  function reconcilePendingRecords(records, prevSettings, nextSettings, nowMs, options) {
    const opts = options || {};
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const prev = prevSettings || Constants.DEFAULT_SETTINGS;
    const next = nextSettings || Constants.DEFAULT_SETTINGS;
    const isChatEligible =
      typeof opts.isChatEligible === 'function' ? opts.isChatEligible : () => true;
    const tabVisible = opts.tabVisible !== false;
    const activeChatPeerId =
      opts.activeChatPeerId !== null && opts.activeChatPeerId !== undefined
        ? String(opts.activeChatPeerId)
        : null;

    const canceledKeys = [];
    const rescheduledKeys = [];
    const dueKeys = [];

    const delayChanged = prev.delayMs !== next.delayMs;
    const switchedToNewOnly =
      prev.messageMode === Constants.MESSAGE_MODES.EXISTING_AND_NEW &&
      next.messageMode === Constants.MESSAGE_MODES.NEW_ONLY;
    const viewingModeChanged =
      Boolean(prev.onlyCountWhenViewingChat) !== Boolean(next.onlyCountWhenViewingChat);

    for (const key of Object.keys(records || {})) {
      const rec = records[key];
      if (!rec || rec.state !== Constants.RECORD_STATES.PENDING) continue;

      const dirAllowed = matchesScope(next.scope, rec.direction);
      const chatAllowed = isChatEligible(rec.chatPeerId);

      if (!next.enabled || switchedToNewOnly || !dirAllowed || !chatAllowed) {
        canceledKeys.push(key);
        continue;
      }

      if (delayChanged) {
        const nextDelay = Math.max(
          0,
          Math.min(Constants.MAX_DELAY_MS, Math.round(next.delayMs || 0))
        );
        if (nextDelay === 0) {
          rec.remainingMs = 0;
          rec.hideAt = now;
          rec.lastTickAt = null;
          dueKeys.push(key);
        } else {
          rec.remainingMs = nextDelay;
          rec.hideAt = now + nextDelay;
          rec.lastTickAt =
            next.onlyCountWhenViewingChat &&
            tabVisible &&
            activeChatPeerId !== null &&
            String(rec.chatPeerId) === activeChatPeerId
              ? now
              : null;
          rescheduledKeys.push(key);
        }
        continue;
      }

      if (viewingModeChanged) {
        const currentRemaining =
          typeof rec.remainingMs === 'number'
            ? rec.remainingMs
            : Math.max(0, (rec.hideAt || now) - now);
        rec.remainingMs = currentRemaining;
        rec.hideAt = now + currentRemaining;
        rec.lastTickAt =
          next.onlyCountWhenViewingChat &&
          tabVisible &&
          activeChatPeerId !== null &&
          String(rec.chatPeerId) === activeChatPeerId
            ? now
            : null;
        rescheduledKeys.push(key);
      }
    }

    return { canceledKeys, rescheduledKeys, dueKeys };
  }

  return {
    UNIT_MULTIPLIERS,
    parseDuration,
    parseDurationParts,
    validateDelayMs,
    formatDuration,
    formatCountdownBadge,
    splitDuration,
    computeDeadline,
    isPaused,
    getPauseRemainingMs,
    computePauseUntil,
    evaluatePendingRecords,
    advancePendingRecords,
    matchesScope,
    reconcilePendingRecords,
  };
});
