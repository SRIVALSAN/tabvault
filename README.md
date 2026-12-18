# TabVault

A lightweight, **local-only** tab session manager for Chrome (Manifest V3).
Save your open tabs into named sessions, close them to cut clutter, and restore them whenever you need them.

- No backend, no cloud, no account, no analytics.
- No automatic snapshots and no background monitoring: TabVault only touches your tabs when you click a button.
- All data lives in `chrome.storage.local` on your device.

## Features

| Area | What you get |
| --- | --- |
| **Save & Close All** | Saves every web page in the current window to a named session, verifies the save, then closes those tabs. |
| **Save selected** | Saves the highlighted tabs (Ctrl/Shift-click the tab strip), with an optional **Save & Close Selected**. |
| **Session history** | Newest-first list with name, date/time, tab count, title preview and an action menu. Expand a session to see every tab. |
| **Restore** | Restore all or only the checked tabs, in this window or a new window, in the original order, with pinned state. Pages that are already open are detected, and you choose whether to skip them or open another copy. Large restores ask for confirmation and show progress. |
| **Search** | Instant search across session names, page titles and URLs, with matches highlighted. |
| **Management** | Rename (double-click the name or use the menu), delete a session, remove tabs from a session, delete all, sort newest/oldest, and stats for sessions, tabs and storage used. |
| **Backup** | Export to / import from a local JSON file. |
| **AI Summaries** | Optional Gemini-powered collection summaries with progressive streaming, hover previews, editable suggested names, and stale-summary detection when tabs change. |

### Safety rules (enforced in `src/background/index.ts`)

1. Tabs are closed **only after** the session is written **and read back and verified**. If storage fails, nothing is closed and an error is shown.
2. Internal and unsupported pages (`chrome://`, `chrome-extension://`, `devtools://`, `about:`, `data:` …) are never saved or closed, so TabVault's own pages stay open.
3. Pinned tabs are left alone unless **Include pinned tabs** is ticked.
4. Only tabs from the window the popup was opened in are affected.
5. If closing would empty the window, a blank tab is opened first.
6. Save/close runs in the service worker, so it finishes even if the popup is dismissed.

## Installation

TabVault is not on the Chrome Web Store yet, so you install it as an unpacked extension built from this repository.

### Requirements

- Google Chrome **104 or later** (check at `chrome://settings/help`)
- [Git](https://git-scm.com/downloads)
- [Node.js](https://nodejs.org/) **18 or later**, which includes npm (check with `node -v` and `npm -v`)

### 1. Get the code

```powershell
git clone https://github.com/SRIVALSAN/tabvault.git
cd tabvault
```

The code is on the `tabvault` branch, which is the default, so a plain clone gets it.

### 2. Build the extension

```powershell
npm install
npm run build
```

This creates a `dist` folder containing the ready-to-load extension (`manifest.json`, `popup.html`, `manager.html`, `background.js`, `assets/` and `icons/`).

### 3. Load it into Chrome

1. Open `chrome://extensions` in the address bar.
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select the `dist` folder inside the project (not the project folder itself).
5. TabVault appears in the list. Click the puzzle-piece icon in the toolbar and pin **TabVault** so its icon is always visible.

Keep the `dist` folder where it is: Chrome loads the extension from that folder each time it starts.

### 4. Use it

- Click the TabVault icon and choose **Save & Close All** to save and close the tabs in the current window.
- To save only some tabs, Ctrl-click or Shift-click them in the tab strip first, then use **Save Selected** or **Save & Close Selected**.
- Click **Sessions** in the popup to open the session manager, where you can search, restore, rename and delete sessions.

### Updating

```powershell
git pull
npm install
npm run build
```

Then open `chrome://extensions` and click the reload icon on the TabVault card. Your saved sessions are kept: they live in Chrome's storage, not in the `dist` folder.

### Installing from a zip

To install on another computer without Node.js, build a package on a machine that has it:

```powershell
npm run zip
```

Copy the resulting `tabvault-<version>.zip` to the other computer, extract it to a permanent folder, then follow step 3 and choose the extracted folder.

### Uninstalling

Export a backup first from the session manager (**Export**) if you want to keep your sessions. Then open `chrome://extensions` and click **Remove** on the TabVault card. Removing the extension deletes all its saved sessions from Chrome.

### Troubleshooting

| Problem | Fix |
| --- | --- |
| "Manifest file is missing or unreadable" | You picked the project folder. Choose the `dist` folder inside it. |
| No `dist` folder | Run `npm run build` and check it finished without errors. |
| `npm` is not recognised | Install Node.js, then open a new terminal. |
| Changes don't appear after rebuilding | Click the reload icon on the TabVault card in `chrome://extensions`. |
| Chrome shows a "developer mode extensions" warning at startup | This is normal for unpacked extensions. Dismiss it, or keep using it as is. |

### Development

`npm run dev` rebuilds `dist` on every change (unminified, with source maps). After each rebuild, click the reload icon on the extension card, then reopen the popup or refresh the manager page.

### Scripts

| Command | Purpose |
| --- | --- |
| `npm run build` | Type-check and build to `dist/` |
| `npm run dev` | Rebuild on change (unminified, with source maps) |
| `npm run typecheck` | TypeScript only |
| `npm run icons` | Regenerate `public/icons/*.png` from code (no dependencies) |
| `npm run zip` | Package `dist/` as `tabvault-<version>.zip` for the Chrome Web Store |

## Project structure

```
public/
  manifest.json          MV3 manifest
  icons/                 generated PNG icons
popup.html, manager.html Vite HTML entry points
src/
  background/index.ts    service worker: handles save / save-and-close requests only
  popup/                 toolbar popup (save actions, recent sessions)
  manager/               full-page session manager (history, search, restore)
  components/            Modal, Favicon, Logo, Highlight
  lib/
    storage.ts           the only persistence layer (chrome.storage.local)
    tabs.ts              collecting eligible tabs
    restore.ts           duplicate detection and ordered restore
    urls.ts              URL eligibility, normalisation, local favicons
    messaging.ts         popup → worker messaging, opening the manager
    types.ts, util.ts
  styles/global.css      light and dark themes
scripts/                 icon generator, zip packager
```

## Permissions

| Permission | Why |
| --- | --- |
| `tabs` | Read the title and URL of tabs you choose to save, then close and reopen them. |
| `storage` | Store sessions in `chrome.storage.local`. |
| `unlimitedStorage` | Lift the default 10 MB local quota for users with very large archives. Data still stays on the device. |
| `favicon` | Show page icons from Chrome's own favicon cache (`_favicon/`), so no requests go to websites. |

The extension pages' CSP allows `connect-src 'self' https://generativelanguage.googleapis.com` (with matching `host_permissions`) solely for optional user-configured Gemini AI summaries.

## Data format

Stored under the key `tabvault:v1`:

```ts
{
  version: 1,
  sessions: Array<{
    id: string; name: string; createdAt: number; updatedAt: number;
    source: 'all' | 'selected' | 'import';
    tabs: Array<{ id: string; title: string; url: string; favIconUrl?: string; index: number; pinned: boolean }>;
  }>;
}
```

Export files wrap the same `sessions` array in `{ app: 'TabVault', version: 1, exportedAt, sessions }`.

## Keyboard

- Popup: <kbd>Enter</kbd> confirms the session name, <kbd>Esc</kbd> closes the popup.
- Manager: <kbd>/</kbd> focuses search, <kbd>Esc</kbd> clears it or closes dialogs.

## AI Model Benchmark

3-task baseline run (`scripts/benchmark-models.mjs`) comparing `gemini-3.5-flash-lite` and `gemini-3.1-flash-lite-preview` on collection summary and open-tab organization prompts:

| Model | Success | Valid-JSON Rate | Avg Latency | Tokens (Prompt / Output) | Cost |
| --- | --- | --- | --- | --- | --- |
| `gemini-3.5-flash-lite` | 2 / 3 (66.7%) | 2 / 3 (66.7%) | 1,590 ms | 169 / 527 | Not returned by API |
| `gemini-3.1-flash-lite-preview` | 3 / 3 (100%) | 3 / 3 (100%) | 83,679 ms | 236 / 797 | Not returned by API |
