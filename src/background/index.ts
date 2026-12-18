/**
 * TabVault service worker.
 *
 * It ONLY reacts to explicit requests sent from the popup / manager page.
 * There are deliberately no tab, window, navigation or history listeners:
 * TabVault never observes browsing activity and never snapshots automatically.
 *
 * Save-and-close runs here (not in the popup) so that the work completes even
 * if the popup is dismissed while tabs are being closed.
 */
import { addSessionVerified } from '../lib/storage';
import { collectTabs, toSavedTab } from '../lib/tabs';
import type { RuntimeRequest, SaveSessionRequest, SaveSessionResponse, Session } from '../lib/types';
import { defaultSessionName, errorMessage, uid } from '../lib/util';

chrome.runtime.onMessage.addListener((message: RuntimeRequest, sender, sendResponse) => {
  // Accept messages only from this extension's own pages.
  if (sender.id !== chrome.runtime.id) return false;

  if (message?.type === 'TABVAULT_SAVE_SESSION') {
    handleSave(message).then(sendResponse, (err) =>
      sendResponse({ ok: false, error: errorMessage(err) } satisfies SaveSessionResponse),
    );
    return true; // keep the channel open for the async response
  }
  return false;
});

async function handleSave(req: SaveSessionRequest): Promise<SaveSessionResponse> {
  const { eligible, all } = await collectTabs(req.windowId, req.scope, req.includePinned);

  if (eligible.length === 0) {
    return {
      ok: false,
      error:
        req.scope === 'selected'
          ? 'None of the selected tabs can be saved (internal or pinned pages only).'
          : 'There are no web pages in this window that can be saved.',
    };
  }

  const now = Date.now();
  const session: Session = {
    id: uid(),
    name: req.name.trim() || defaultSessionName(new Date(now)),
    createdAt: now,
    updatedAt: now,
    source: req.scope,
    tabs: eligible.map(toSavedTab),
  };

  // 1) Save and verify. If this throws, nothing is closed.
  let saved: Session;
  try {
    saved = await addSessionVerified(session);
  } catch (err) {
    return {
      ok: false,
      error: `Could not save the session, so no tabs were closed. ${errorMessage(err)}`,
    };
  }

  if (!req.close) return { ok: true, session: saved, closedCount: 0 };

  // 2) Only now close the tabs that were saved.
  const idsToClose = eligible.map((t) => t.id).filter((id): id is number => id !== undefined);
  const closing = new Set(idsToClose);
  const remaining = all.filter((t) => t.id === undefined || !closing.has(t.id));

  try {
    // Never leave the window without a usable tab: open a blank tab first.
    if (remaining.length === 0) {
      await chrome.tabs.create({ windowId: req.windowId, active: true });
    } else {
      // If the active tab is being closed, move focus to the nearest tab that stays open.
      const active = eligible.find((t) => t.active);
      if (active) {
        const keep =
          remaining.find((t) => t.index > active.index) ?? remaining[remaining.length - 1];
        if (keep.id !== undefined) await chrome.tabs.update(keep.id, { active: true });
      }
    }
  } catch {
    /* non-fatal; closing below is still safe because the session is saved */
  }

  try {
    await chrome.tabs.remove(idsToClose);
    return { ok: true, session: saved, closedCount: idsToClose.length };
  } catch (err) {
    // Fall back to closing one by one so a single stale tab does not block the rest.
    let closed = 0;
    for (const id of idsToClose) {
      try {
        await chrome.tabs.remove(id);
        closed++;
      } catch {
        /* tab may already be gone */
      }
    }
    return {
      ok: true,
      session: saved,
      closedCount: closed,
      warning:
        closed < idsToClose.length
          ? `Session saved, but ${idsToClose.length - closed} tab(s) could not be closed. ${errorMessage(err)}`
          : undefined,
    };
  }
}
