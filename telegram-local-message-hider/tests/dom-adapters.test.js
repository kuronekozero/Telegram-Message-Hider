'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const DomAdapters = require('../lib/dom-adapters.js');
const Constants = require('../lib/constants.js');

test('detectClient recognizes Web A, Web K, and rejects Web Z safely', () => {
  assert.equal(
    DomAdapters.detectClient({ href: 'https://web.telegram.org/a/#6224791085', hostname: 'web.telegram.org', pathname: '/a/' }),
    Constants.CLIENT_VERSIONS.WEB_A
  );
  assert.equal(
    DomAdapters.detectClient({ href: 'https://web.telegram.org/k/#-1001829405122', hostname: 'web.telegram.org', pathname: '/k/' }),
    Constants.CLIENT_VERSIONS.WEB_K
  );
  assert.equal(
    DomAdapters.detectClient({ href: 'https://webz.telegram.org/#6224791085', hostname: 'webz.telegram.org', pathname: '/' }),
    Constants.CLIENT_VERSIONS.UNKNOWN
  );
});

test('hash route parsers extract stable peer IDs and ignore usernames', () => {
  assert.equal(DomAdapters.parseWebAPeerIdFromHash('#6224791085'), '6224791085');
  assert.equal(DomAdapters.parseWebAPeerIdFromHash('#-1001829405122_42'), '-1001829405122');
  assert.equal(DomAdapters.parseWebAPeerIdFromHash('#saved'), 'saved');
  assert.equal(DomAdapters.parseWebAPeerIdFromHash('#@someuser'), null);

  assert.equal(DomAdapters.parseWebKPeerIdFromHash('#6224791085'), '6224791085');
  assert.equal(DomAdapters.parseWebKPeerIdFromHash('#-1001829405122'), '-1001829405122');
  assert.equal(DomAdapters.parseWebKPeerIdFromHash('#@someuser'), null);
});

test('isTemporaryMessageId flags local/pending identifiers correctly', () => {
  assert.equal(DomAdapters.isTemporaryMessageId('1003'), false);
  assert.equal(DomAdapters.isTemporaryMessageId('4294967399'), false);
  assert.equal(DomAdapters.isTemporaryMessageId('1006.001'), true);
  assert.equal(DomAdapters.isTemporaryMessageId('local-99'), true);
  assert.equal(DomAdapters.isTemporaryMessageId('-1'), true);
  assert.equal(DomAdapters.isTemporaryMessageId(''), true);
});
