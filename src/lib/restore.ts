/** Reopening saved tabs. Runs in the manager page (a normal tab, so it is not torn down mid-restore). */
import type { SavedTab } from './types';
import { normalizeUrl } from './urls';

export type RestoreTarget = 'current' | 'new';

/** Returns the saved tabs whose URL is already open in any Chrome window. */
export async function findAlreadyOpen(tabs: SavedTab[]): Promise<SavedTab[]> {
  const open = await chrome.tabs.query({});
  const openUrls = new Set(
    open.map((t) => t.url || t.pendingUrl).filter(Boolean).map((u) => normalizeUrl(u!)),
  );
  return tabs.filter((t) => openUrls.has(normalizeUrl(t.url)));
}

export interface RestoreOptions {
  target: RestoreTarget;
  /** Window to restore into when target is "current". Defaults to the caller's window. */
  windowId?: number;
  onProgress?: (done: number, total: number) => void;
}

export interface RestoreResult {
  opened: number;
  failed: number;
  windowId?: number;
}

/** Opens tabs in their original order, restoring pinned state. */
export async function restoreTabs(tabs: SavedTab[], opts: RestoreOptions): Promise<RestoreResult> {
  const ordered = [...tabs].sort((a, b) => a.index - b.index);
  const total = ordered.length;
  let opened = 0;
  let failed = 0;
  if (total === 0) return { opened, failed };

  let windowId = opts.windowId;
  let startAt = 0;

  if (opts.target === 'new') {
    const first = ordered[0];
    const win = await chrome.windows.create({ url: first.url, focused: true });
    windowId = win?.id;
    const firstTab = win?.tabs?.[0];
    if (firstTab?.id !== undefined && first.pinned) {
      await chrome.tabs.update(firstTab.id, { pinned: true }).catch(() => undefined);
    }
    opened = 1;
    startAt = 1;
    opts.onProgress?.(opened, total);
  } else if (windowId === undefined) {
    windowId = (await chrome.windows.getCurrent()).id;
  }

  for (let i = startAt; i < total; i++) {
    const t = ordered[i];
    try {
      await chrome.tabs.create({ windowId, url: t.url, pinned: t.pinned, active: false });
      opened++;
    } catch {
      failed++;
    }
    opts.onProgress?.(opened + failed, total);
  }
  return { opened, failed, windowId };
}

/** Opens one saved URL in a new foreground tab of the given (or current) window. */
export async function openSingle(tab: SavedTab, windowId?: number): Promise<void> {
  await chrome.tabs.create({ url: tab.url, active: true, ...(windowId !== undefined ? { windowId } : {}) });
}
