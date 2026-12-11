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

### Safety rules (enforced in `src/background/index.ts`)

1. Tabs are closed **only after** the session is written **and read back and verified**. If storage fails, nothing is closed and an error is shown.
2. Internal and unsupported pages (`chrome://`, `chrome-extension://`, `devtools://`, `about:`, `data:` …) are never saved or closed, so TabVault's own pages stay open.
3. Pinned tabs are left alone unless **Include pinned tabs** is ticked.
4. Only tabs from the window the popup was opened in are affected.
5. If closing would empty the window, a blank tab is opened first.
6. Save/close runs in the service worker, so it finishes even if the popup is dismissed.

## Install (development)

Requirements: Node 18+.

```powershell
npm install
npm run build
```

Then in Chrome:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick the `dist` folder.
4. Pin TabVault from the puzzle-piece menu.

For live rebuilds while developing, run `npm run dev` (watch mode), then press the reload icon on the extension card after each change.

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

The extension pages' CSP sets `connect-src 'none'`, so the UI cannot make network requests at all.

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
