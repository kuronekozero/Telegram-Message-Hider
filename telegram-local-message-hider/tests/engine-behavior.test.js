'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const DomAdapters = require('../lib/dom-adapters.js');

/**
 * Minimal lightweight DOM element mock verifying our real adapters against
 * actual element shapes parsed from tests/fixtures/web-a.html and web-k.html.
 */
function makeElement(attrs, classes, opts) {
  const options = opts || {};
  const classSet = new Set(classes || []);
  const attrMap = { ...(attrs || {}) };
  return {
    textContent: options.textContent || '',
    classList: {
      contains: (c) => classSet.has(c),
      add: (c) => classSet.add(c),
      remove: (c) => classSet.delete(c),
    },
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrMap, k) ? attrMap[k] : null),
    querySelector: (sel) => (options.children && options.children[sel]) || null,
    querySelectorAll: (sel) => (options.childrenAll && options.childrenAll[sel]) || [],
  };
}

test('Web A fixture file contains expected selectors and elements', () => {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'web-a.html'), 'utf8');
  assert.match(html, /data-message-id="1003"/);
  assert.match(html, /class="Message own"/);
  assert.match(html, /data-grouped-id="9001"/);
  assert.match(html, /data-last-message-id="1005"/);
  assert.match(html, /ActionMessage/);
  assert.match(html, /sticky-date/);
});

test('Web K fixture file contains expected selectors and elements', () => {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'web-k.html'), 'utf8');
  assert.match(html, /data-mid="4294967397"/);
  assert.match(html, /class="bubble is-out is-sent"/);
  assert.match(html, /data-grouped-id="7701"/);
  assert.match(html, /data-last-mid="4294967398"/);
  assert.match(html, /bubble service is-date/);
});

test('Web A adapter extracts stable IDs, direction, sending states, service filtering, and album members', () => {
  const adapter = DomAdapters.createWebAAdapter();

  const outgoingSent = makeElement({ 'data-message-id': '1003', 'data-sending-state': 'sent' }, ['Message', 'own']);
  assert.equal(adapter.isServiceElement(outgoingSent), false);
  assert.equal(adapter.isOutgoing(outgoingSent), true);
  assert.equal(adapter.extractMessageId(outgoingSent), '1003');
  assert.equal(adapter.getSendingState(outgoingSent), 'sent');

  const incoming = makeElement({ 'data-message-id': '1001' }, ['Message']);
  assert.equal(adapter.isOutgoing(incoming), false);

  const action = makeElement({ 'data-message-id': '1002' }, ['Message', 'ActionMessage']);
  assert.equal(adapter.isServiceElement(action), true);

  const uploading = makeElement({ 'data-message-id': '1006.001', 'data-sending-state': 'pending' }, ['Message', 'own']);
  assert.equal(adapter.extractMessageId(uploading), null);
  assert.equal(adapter.getSendingState(uploading), 'pending');

  const failed = makeElement({ 'data-message-id': '1007', 'data-sending-state': 'failed' }, ['Message', 'own', 'is-failed']);
  assert.equal(adapter.getSendingState(failed), 'failed');

  const albumItem2 = makeElement({ 'data-message-id': '1005' }, ['album-item']);
  const albumEl = makeElement(
    { 'data-message-id': '1004', 'data-grouped-id': '9001' },
    ['Message', 'own', 'has-album'],
    {
      children: {
        '.Album, .message-album, .album-wrapper': makeElement({}, ['Album'], {
          childrenAll: { '[data-message-id]': [outgoingSent, albumItem2] },
        }),
      },
    }
  );
  const albumInfo = adapter.getAlbumInfo(albumEl, { querySelectorAll: () => [albumEl] });
  assert.equal(albumInfo.isAlbum, true);
  assert.ok(albumInfo.memberIds.includes('1004'));
  assert.ok(albumInfo.memberIds.includes('1005'));
});

test('Web K adapter extracts stable IDs, direction, service filtering, and album members', () => {
  const adapter = DomAdapters.createWebKAdapter();

  const outgoing = makeElement({ 'data-mid': '4294967397' }, ['bubble', 'is-out', 'is-sent']);
  assert.equal(adapter.isOutgoing(outgoing), true);
  assert.equal(adapter.extractMessageId(outgoing), '4294967397');
  assert.equal(adapter.getSendingState(outgoing), 'sent');

  const incoming = makeElement({ 'data-mid': '4294967396' }, ['bubble', 'is-in']);
  assert.equal(adapter.isOutgoing(incoming), false);

  const dateSep = makeElement({ 'data-mid': '0' }, ['bubble', 'service', 'is-date']);
  assert.equal(adapter.isServiceElement(dateSep), true);

  const sending = makeElement({ 'data-mid': 'local-99' }, ['bubble', 'is-out', 'is-sending']);
  assert.equal(adapter.extractMessageId(sending), null);
  assert.equal(adapter.getSendingState(sending), 'pending');

  const item2 = makeElement({ 'data-mid': '4294967399' }, ['album-item']);
  const albumBubble = makeElement(
    { 'data-mid': '4294967398', 'data-grouped-id': '7701' },
    ['bubble', 'is-out', 'is-album'],
    { childrenAll: { '.album-item[data-mid], [data-mid]': [item2] } }
  );
  const album = adapter.getAlbumInfo(albumBubble, { querySelectorAll: () => [albumBubble] });
  assert.equal(album.isAlbum, true);
  assert.deepEqual(album.memberIds.sort(), ['4294967398', '4294967399']);
});

test('countdown anchor hugs bubble wrapper and content.css aligns incoming badges left', () => {
  const webA = DomAdapters.createWebAAdapter();
  const wrapperA = makeElement({}, ['message-content-wrapper']);
  const msgA = makeElement({ 'data-message-id': '2001' }, ['Message'], {
    children: { '.message-content-wrapper': wrapperA },
  });
  assert.equal(webA.getCountdownAnchor(msgA), wrapperA);
  assert.equal(webA.getCountdownAnchor(makeElement({}, ['Message'])).classList.contains('Message'), true);

  const webK = DomAdapters.createWebKAdapter();
  const wrapperK = makeElement({}, ['bubble-content-wrapper']);
  const msgK = makeElement({ 'data-mid': '3001' }, ['bubble'], {
    children: { '.bubble-content-wrapper': wrapperK },
  });
  assert.equal(webK.getCountdownAnchor(msgK), wrapperK);

  const css = fs.readFileSync(path.join(__dirname, '..', 'content.css'), 'utf8');
  assert.match(css, /\[data-tlmh-dir="in"\]::after[\s\S]*left:\s*6px;[\s\S]*right:\s*auto;/);
  assert.match(css, /\[data-tlmh-dir="out"\]::after[\s\S]*right:\s*6px;[\s\S]*left:\s*auto;/);
});

test('getAllSidebarPreviewElements finds Web A sidebar previews even without data-last-message-id', () => {
  const webA = DomAdapters.createWebAAdapter();
  const preview = makeElement({}, ['last-message-summary'], { textContent: 'hello' });
  const link = makeElement({ href: '#6224791085' }, ['ListItem-button']);
  const row = makeElement({}, ['ListItem', 'Chat'], {
    children: {
      'a.ListItem-button[href], a[href^="#"]': link,
      '.last-message-summary': preview,
    },
  });
  const doc = {
    querySelectorAll: (sel) => (sel === '.ChatList .ListItem.Chat' ? [row] : []),
  };
  const found = webA.getAllSidebarPreviewElements(doc);
  assert.equal(found.length, 1);
  assert.equal(found[0].peerId, '6224791085');
  assert.equal(found[0].previewEl, preview);
  assert.equal(found[0].lastMessageId, null);
});

test('content.css collapses hidden messages and empty date/sender groups with display: none !important', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'content.css'), 'utf8');
  assert.match(css, /\.MessageList\s+\.Message\.tlmh-hidden[\s\S]*display:\s*none\s*!important;/);
  assert.match(css, /\.bubbles\s+\.bubble\.tlmh-hidden[\s\S]*display:\s*none\s*!important;/);
  assert.match(css, /\.message-date-group:has\(\.tlmh-hidden\):not\(:has\(\.Message:not\(\.tlmh-hidden\)\)\)/);
  assert.match(css, /\.bubbles-date-group:has\(\.tlmh-hidden\):not\(:has\(\.bubble\[data-mid\]:not\(\.is-date\):not\(\.tlmh-hidden\)\)\)/);
});

