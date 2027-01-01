# Telegram Local Message Hider

A privacy-first, Manifest V3 Chromium extension (Chrome, Edge, Brave) that automatically conceals your own outgoing messages locally in Telegram Web after a configurable countdown.

**Client-side only:** This extension never deletes messages from Telegram's servers, never modifies Telegram account data, never calls MTProto or external APIs, and never stores message text, attachments, or media URLs. Recipients continue to see every message normally.

---

## Installation (Load Unpacked)

1. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked**.
4. Select the `telegram-local-message-hider` directory.
5. Open Telegram Web (`https://web.telegram.org/a/` or `https://web.telegram.org/k/`) and test with the toolbar icon.

### Keyboard Shortcuts

The extension uses the native Manifest V3 `commands` API:

- **`Alt + Shift + H`** — Toggle **Peek Mode** (temporarily reveal locally concealed messages with a dashed outline; press again to re-conceal).
- **`Alt + Shift + X`** — **Manual Hide Outgoing** (immediately conceal all currently visible identifiable outgoing messages in the open chat, even when auto-hiding is paused or disabled).

To remap these shortcuts, open:

```text
chrome://extensions/shortcuts
```

---

## Client Compatibility

| Client | URL | Status | Notes |
| --- | --- | --- | --- |
| Telegram Web A | `https://web.telegram.org/a/` | Dedicated adapter | Matches `.MessageList .Message[data-message-id]`, `.Message[id^="message-"]`, `.own`, hash route `#<peerId>`. |
| Telegram Web K | `https://web.telegram.org/k/` | Dedicated adapter | Matches `.bubble[data-mid]`, `.is-out`, `.chat.active[data-peer-id]`, hash route `#<peerId>`. |
| Telegram Web Z | `https://webz.telegram.org/` | Not enabled / unverified | Not included in `manifest.json` host permissions because its live authenticated DOM could not be verified. Extension fails safely on unknown clients. |

### Cross-Client ID Normalization

Telegram Web K channel/supergroup `data-mid` values may carry a `2^32` offset relative to Web A IDs depending on build. Because we do not guess unverified ID offset math, persistent keys are strictly namespaced by client version as strings:

```text
<clientVersion>:<chatPeerId>:<messageId>
```

---

## Core Safety Rules

1. **Never hide historical outgoing messages automatically:** In default **Outgoing Messages Only** mode, a baseline of existing messages is recorded on chat load and chat switch. Messages appearing later via scrolling or pagination without a matching send intent or observed sending transition are treated as historical and left visible.
2. **Wait for stable server IDs:** Temporary/local message IDs (e.g. `local-*`, decimal floats, negative IDs) and uploading/sending messages are tracked in memory only and never persisted until confirmed sent with a stable numeric ID. Failed sends cancel pending hide tracking.
3. **Preserve layout geometry:** Concealment uses `visibility: hidden !important`, `pointer-events: none !important`, and `user-select: none !important` rather than removing DOM nodes, avoiding virtualized scroll jumps.
4. **No DOM pollution for countdowns:** Optional countdown badges use a CSS `::after` pseudo-element driven by `data-tlmh-countdown`.
5. **Local storage cap (10,000 records):** Uses `chrome.storage.local` exclusively with a 10,000-record FIFO ring buffer cap. Chromium limits `chrome.storage.local` to roughly 10 MB by default unless the broad `unlimitedStorage` permission is requested; at ~220–300 bytes per metadata-only record, 10,000 records keeps storage around ~2.5–3 MB so startup stays fast and reliable without requesting extra permissions.
6. **Chat list preview hiding:** When enabled, **Hide chat list previews** blanks the last-message text snippet shown beneath each eligible chat's name in the left sidebar (respecting your Include/Exclude filters and Peek Mode).

### What's New in v1.3.0

- **Live settings updates:** Changing scope, timer mode, delay, filter lists, viewing-only mode, or the master switch now immediately cancels, reschedules, or re-anchors active pending timers.
- **Subtle countdown badge:** Reduced badge size, contrast, and opacity so timers stay readable without distracting from messages.
- **Cleaner settings copy:** Removed bracketed explanations across the popup and settings page and added a short description under **Pause automation**.

### What's New in v1.2.0

- **Fixed incoming message countdown badge alignment:** Partner (incoming) message timers now appear at the **top-left corner of the partner's bubble** instead of the far right edge of the message row. Outgoing timers stay at the top-right corner of your bubble.
- **Restored "New only" vs "All (old & new)" timing option:** Separated **Who to hide** (`All Messages`, `Partner's Only`, `My Messages Only`) from **Apply timer to** (`New only` vs `All (old & new)`). Selecting **All (old & new)** now properly schedules your countdown timer on already-visible old messages and newly scrolled history too (not just newly sent messages).
- **Fixed & clarified "Hide chat list previews":** No longer depends on missing `data-last-message-id` attributes in live Telegram Web A, so checking it immediately blanks last-message text snippets under eligible chat names in the left sidebar.

### What's New in v1.1.0

- **Timer presets start at 1 minute** (`1m`, `5m`, `15m`, `30m`, `1h`; default `1m`). You can still type a smaller custom value manually if needed.
- **Count down only while viewing the chat** (enabled by default): timers pause when you switch to another chat, switch browser tabs, or minimize the window, and resume from the remaining time when you return.
- **3-way timer scope**: choose **All Messages** (default — hides both sides after the timer), **Partner's Messages Only**, or **My Messages Only**.

---

## Permissions Explained

- **`storage`**: Persist extension settings, filter lists, pause timestamp, and metadata-only hidden/pending records in `chrome.storage.local`.
- **`activeTab`**: Communicate with the active Telegram Web tab when invoking popup actions or keyboard commands.
- **Host permission `https://web.telegram.org/*`**: Inject the local content script and stylesheet strictly on Telegram Web (never `telegram.org/*` or all websites).

No `unlimitedStorage`, `webRequest`, analytics, telemetry, or external network permissions are requested.

---

## Running Automated Tests

Requires Node.js 20+:

```bash
cd telegram-local-message-hider
npm test
npm run validate-manifest
```

### Verification Distinction (Honest Reporting)

1. **Executed automated unit tests (`node --test tests/*.test.js`):**
   - Duration parser, validation, zero-delay, milliseconds/seconds/minutes/hours, `Date.now()` deadline catch-up, pause window behavior (`tests/timer.test.js`).
   - Filtering modes (include all, blacklist, whitelist), unknown peer ID fail-safe, duplicate prevention, rename label, quick-add actions (`tests/filtering.test.js`).
   - Composite string keys (large IDs preserved without numeric conversion), metadata-only sanitization, 10,000-record FIFO cap, clear history, export/import validation with malformed JSON rejection (`tests/storage.test.js`).
   - Web A and Web K DOM adapter parsing, outgoing/incoming classification, album grouping, sidebar preview ID verification, client detection including Web Z fail-safe (`tests/dom-adapters.test.js`).
   - Engine behavior against representative synthetic Web A and Web K HTML fixtures (`tests/engine-behavior.test.js`).
2. **Browser-based DOM simulation:** Tested interactively in headless Chromium inside the companion workbench simulator.
3. **Requires a real authenticated Telegram Web session (NOT executed here):**
   - Live sending of text, photos, photo albums, videos, documents, captions, replies, and forwards on `web.telegram.org/a/` and `web.telegram.org/k/`.
   - Live virtualized infinite scroll behavior across thousands of real messages.
   - Live background tab throttling/resume and real browser close/reopen persistence.
   - Live Telegram Web Z DOM inspection.

### Manual Acceptance Testing Checklist (Authenticated Session)

- [ ] Open an existing chat on Web A (`/a/`) and verify historical outgoing messages stay visible.
- [ ] Scroll up to load hundreds of older messages and confirm none receive countdowns.
- [ ] Send a text message via Enter and via the Send button; verify countdown badge appears and message hides at deadline.
- [ ] Send 3 messages rapidly; verify each receives its own countdown and conceals cleanly.
- [ ] Send an image, photo album, video, and document with caption; verify nothing hides while uploading and full album conceals after send.
- [ ] Send a reply and forward a message; verify embedded reply previews conceal only with their own parent message.
- [ ] Receive an incoming message in Outgoing Only mode; verify it stays visible.
- [ ] Switch chats and return, then reload the tab; verify previously hidden messages remain hidden.
- [ ] Test **All Messages (Full Local Chat Wipe)** in a test chat and confirm service/date separators stay intact.
- [ ] Toggle **Peek Mode (`Alt+Shift+H`)** while scrolling newly loaded hidden messages.
- [ ] Trigger **Manual Hide Outgoing (`Alt+Shift+X`)** while auto-hiding is paused or disabled.
- [ ] Verify the **Exclude List**, **Include List**, and **Quick-Add** actions across private chats, groups, supergroups, channels, bots, and Saved Messages.
- [ ] Disable the master switch, verify pending timers cancel and re-enabling does not hide historical messages.
- [ ] Pause for 1 minute, send a message (remains visible and unqueued), verify previously scheduled overdue messages hide when pause ends.
- [ ] Export settings JSON, corrupt a copy to test rejection, import valid JSON in merge and replace modes.
- [ ] Run **Clear Hidden History (Restore All Messages)** and confirm all open Telegram tabs restore immediately.
- [ ] Repeat key checks on Telegram Web K (`/k/`).
