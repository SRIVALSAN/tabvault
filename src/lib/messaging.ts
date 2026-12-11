import type { SaveSessionRequest, SaveSessionResponse } from './types';
import { errorMessage } from './util';

export async function requestSaveSession(
  req: Omit<SaveSessionRequest, 'type'>,
): Promise<SaveSessionResponse> {
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'TABVAULT_SAVE_SESSION',
      ...req,
    } satisfies SaveSessionRequest)) as SaveSessionResponse | undefined;
    return res ?? { ok: false, error: 'No response from TabVault background worker.' };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

/** Opens the manager page, reusing an existing manager tab when there is one. */
export async function openManager(sessionId?: string): Promise<void> {
  const base = chrome.runtime.getURL('manager.html');
  const url = sessionId ? `${base}#session=${encodeURIComponent(sessionId)}` : base;
  const existing = await chrome.tabs.query({});
  const tab = existing.find((t) => (t.url || t.pendingUrl || '').startsWith(base));
  if (tab?.id !== undefined) {
    await chrome.tabs.update(tab.id, { active: true, url });
    if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}
