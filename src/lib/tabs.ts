/** Helpers for reading the user's tabs at the moment they ask to save them. */
import type { SaveScope, SavedTab } from './types';
import { isSavableUrl } from './urls';
import { uid } from './util';

export function tabUrl(tab: chrome.tabs.Tab): string | undefined {
  return tab.url || tab.pendingUrl;
}

export interface TabSelection {
  /** Every tab in the window. */
  all: chrome.tabs.Tab[];
  /** Tabs in scope (all or highlighted) that are savable web pages. */
  eligible: chrome.tabs.Tab[];
  /** Eligible tabs skipped because they are pinned and pinned tabs were not included. */
  skippedPinned: number;
  /** Tabs in scope that are internal/unsupported pages. */
  skippedInternal: number;
}

export async function collectTabs(
  windowId: number,
  scope: SaveScope,
  includePinned: boolean,
): Promise<TabSelection> {
  const all = await chrome.tabs.query({ windowId });
  const inScope = scope === 'selected' ? all.filter((t) => t.highlighted) : all;

  let skippedPinned = 0;
  let skippedInternal = 0;
  const eligible: chrome.tabs.Tab[] = [];
  for (const t of inScope) {
    if (!isSavableUrl(tabUrl(t))) {
      skippedInternal++;
      continue;
    }
    if (t.pinned && !includePinned) {
      skippedPinned++;
      continue;
    }
    eligible.push(t);
  }
  eligible.sort((a, b) => a.index - b.index);
  return { all, eligible, skippedPinned, skippedInternal };
}

export function toSavedTab(tab: chrome.tabs.Tab): SavedTab {
  const url = tabUrl(tab)!;
  return {
    id: uid(),
    title: tab.title?.trim() || url,
    url,
    favIconUrl: tab.favIconUrl || undefined,
    index: tab.index,
    pinned: !!tab.pinned,
  };
}
