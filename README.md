<h1 align="center">Telegram Message Hider</h1>

<p align="center">
  A lightweight browser extension for Chrome, Edge, and Brave that hides Telegram Web messages locally after a countdown timer.
</p>

<p align="center">
  <img src="screenshots/popup.png" alt="Telegram Message Hider popup" width="290" />
</p>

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

## Privacy

Everything runs locally in your browser. Messages are only hidden visually on your screen and are never deleted from Telegram's servers. No message text, media, or account data is stored or sent anywhere.
