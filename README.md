# Telegram Message Hider

A lightweight, privacy-first browser extension for Chromium browsers (Chrome, Edge, Brave) that automatically hides Telegram Web messages locally after a customizable countdown timer.

> **Client-side only:** This extension never deletes messages from Telegram's servers, never modifies your account data, never calls Telegram APIs, and never stores message text, media, or links. Other people in the chat continue to see every message normally.

---

## Screenshots

### Extension Popup
![Telegram Message Hider popup](screenshots/popup.png)

### Settings Page
![Telegram Message Hider settings page](screenshots/settings.png)

### Subtle Countdown Badges
![Countdown badge preview](screenshots/countdown-preview.png)

*Note: The countdown badge preview above is a local visual render using `content.css` showing default 65% opacity (top two bubbles) and 35% opacity (bottom bubble).*

---

## Features

- **Customizable countdown timer** — Preset buttons from `1m` to `1h` (`1m`, `5m`, `15m`, `30m`, `1h`), or enter any custom value in `ms`, `s`, `m`, or `h` up to 24 hours.
- **Adjustable timer opacity** — Slider from `5%` to `100%` in both the popup and settings page with a live preview badge so timers stay subtle and unobtrusive.
- **Live settings updates** — Changing scope, timer mode, duration, filters, viewing-only mode, or the master switch immediately cancels, removes, or reschedules already-running timers.
- **Choose who to hide** — Apply timers to **All Messages**, **Partner's Messages Only**, or **My Messages Only**.
- **Choose which messages get timers** — Hide **New messages only** (keep existing history visible) or **Old & new messages** (start timers on already-visible messages too).
- **Count down only while viewing the chat** — Enabled by default. Timers stop when you switch chats, switch browser tabs, or minimize Telegram Web, and resume where they left off when you return.
- **Per-chat filtering** — Use **Include Everything**, **All Chats Except Excluded**, or **Only Included Chats** with quick-add support from the active chat.
- **Hide chat list previews** — Optionally blank last-message text snippets under eligible chat names in the left sidebar.
- **Peek Mode & Manual Hide** — Temporarily reveal hidden messages with `Alt+Shift+H` or hide all matching visible messages immediately with `Alt+Shift+X`.
- **Backup & restore settings** — Export and import settings JSON with merge or replace mode (hidden message metadata is excluded).
- **Local storage cap** — Stores up to 10,000 metadata-only records in `chrome.storage.local` (FIFO eviction) so storage stays fast and well within Chromium's default ~10 MB limit without requesting extra permissions.

---

## Installation

Since this extension is loaded locally in developer mode:

1. Download or clone this repository:
   ```bash
   git clone https://github.com/kuronekozero/Telegram-Message-Hider.git
   ```
   Or download the latest release `.zip` and extract it to a folder on your computer.
2. Open your Chromium browser and go to:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked**.
5. Select the `telegram-local-message-hider` folder inside this repository (the folder containing `manifest.json`).
6. Open Telegram Web at `https://web.telegram.org/a/` or `https://web.telegram.org/k/` and click the extension icon in your toolbar.

---

## Usage

- **Popup:** Toggle auto-hiding on or off, set the timer duration, pick who to hide (`All Messages`, `Partner's Only`, `My Messages Only`), choose `New only` or `All old & new`, adjust **Timer opacity**, switch filtering modes, or toggle **Hide chat list previews**.
- **Settings page:** Click **Open settings** in the popup to manage Included/Excluded chat lists, inspect or clear stored hidden history, export/import settings JSON, and adjust **Timer opacity** with a live preview.

### Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt + Shift + H` | Toggle **Peek Mode** to temporarily reveal locally hidden messages |
| `Alt + Shift + X` | **Hide Matching** visible messages in the current chat immediately |

Shortcuts can be remapped anytime at `chrome://extensions/shortcuts`.

---

## Client Compatibility

| Client | URL | Status |
| --- | --- | --- |
| Telegram Web A | `https://web.telegram.org/a/` | Supported |
| Telegram Web K | `https://web.telegram.org/k/` | Supported |
| Telegram Web Z | `https://webz.telegram.org/` | Not supported |

Unknown or unverified client variants fail safely and leave messages visible.

---

## Privacy & Permissions

The extension uses only three Manifest V3 permissions:

- **`storage`** — Saves settings, chat filter lists, and metadata-only hidden message records in `chrome.storage.local` (never synced, never leaves your device).
- **`activeTab`** — Communicates with the open Telegram Web tab when you use popup buttons or keyboard shortcuts.
- **`https://web.telegram.org/*`** — Runs the local content script and stylesheet strictly on Telegram Web.

No analytics, telemetry, external requests, or `unlimitedStorage` permissions are used. Message concealment uses `visibility: hidden !important` so Telegram's virtualized scroll layout stays stable.

---

## Running Tests

Requires Node.js 20+:

```bash
cd telegram-local-message-hider
npm test
npm run validate-manifest
```

The automated test suite checks duration parsing, live timer reconciliation, viewing-only countdown freezing/resuming, per-chat filtering, storage sanitization and FIFO capping, opacity clamping, export/import validation, and Web A/Web K DOM adapter behavior.

Live authenticated Telegram Web flows (sending media albums, infinite scroll pagination, and cross-session reloads) should also be verified manually in your browser.

---

## About

- **Creator:** kuronek0zero Timofei Popov
- **Version:** 1.0.0
- **Repository:** [https://github.com/kuronekozero/Telegram-Message-Hider](https://github.com/kuronekozero/Telegram-Message-Hider)
