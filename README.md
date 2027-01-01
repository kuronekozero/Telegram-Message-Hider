<h1 align="center">Telegram Message Hider</h1>

<p align="center">
  A lightweight browser extension for Chrome, Edge, and Brave that hides Telegram Web messages locally after a countdown timer.
</p>

<p align="center">
  <img src="screenshots/popup.png" alt="Telegram Message Hider popup" width="290" />
</p>

## Why This Exists

I originally made this extension because I kept scrolling through old Telegram conversations and rereading messages I had already sent. I wanted a way to stop doing that without actually deleting anything. The extension hides messages after a set amount of time so you can move on instead of endlessly checking old chats. Messages stay completely untouched on Telegram and are only hidden locally on your screen.

## Features

- Custom countdown timers with presets from 1m to 1h
- Adjustable timer opacity from 5% to 100%
- Live updates when changing settings while timers are running
- Choose to hide all messages, partner's messages only, or your messages only
- Choose between new messages only or old and new messages
- Option to count down only while viewing the chat
- Per-chat include and exclude lists
- Optional chat list preview hiding
- Works on Telegram Web A and Web K

## Installation

1. Open the [Releases](https://github.com/kuronekozero/Telegram-Message-Hider/releases) page and download the latest `.zip` file.
2. Extract the `.zip` archive to a folder on your computer.
3. Open your browser's extensions page:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
4. Turn on **Developer mode** in the top-right corner.
5. Click **Load unpacked** and select the extracted folder containing `manifest.json`.
6. Open Telegram Web and click the extension icon in your toolbar.

## Shortcuts

- `Alt + Shift + H` — Toggle Peek Mode to reveal hidden messages
- `Alt + Shift + X` — Hide matching visible messages immediately

## 10,000 Message Limit

The extension stores up to 10,000 hidden message records locally in your browser. Browsers limit extension local storage to about 10 MB by default unless an extension asks for unlimited storage permission. Since only small message IDs are saved and never message text or media, 10,000 records take roughly 2 to 3 MB, keeping storage fast and avoiding extra permissions. When the limit is reached, the oldest record is removed first to make room for new ones.

## Privacy

Everything runs locally in your browser. Messages are only hidden visually on your screen and are never deleted from Telegram's servers. No message text, media, or account data is stored or sent anywhere.
