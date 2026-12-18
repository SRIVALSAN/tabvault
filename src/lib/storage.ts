/**
 * The ONLY persistence layer of TabVault. Everything lives in
 * chrome.storage.local under a single key. No network, no sync storage.
 */
import type { AiSummaryMetadata, SavedTab, Session, VaultData } from './types';
import { isSavableUrl } from './urls';
import { uid } from './util';

export const STORAGE_KEY = 'tabvault:v1';

const EMPTY: VaultData = { version: 1, sessions: [] };

/* Serialise writes made from the same page/worker so read-modify-write
 * cycles never interleave. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

async function readVault(): Promise<VaultData> {
  const raw = await chrome.storage.local.get(STORAGE_KEY);
  const data = raw[STORAGE_KEY] as VaultData | undefined;
  if (!data || !Array.isArray(data.sessions)) return { ...EMPTY, sessions: [] };
  return data;
}

async function writeVault(data: VaultData): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: data });
}

export async function getSessions(): Promise<Session[]> {
  const data = await readVault();
  return data.sessions;
}

export async function getSession(id: string): Promise<Session | undefined> {
  return (await getSessions()).find((s) => s.id === id);
}

/**
 * Adds a session, then reads storage back and verifies every URL was
 * persisted. Throws if anything does not match — callers must NOT close tabs
 * unless this resolves.
 */
export function addSessionVerified(session: Session): Promise<Session> {
  return serial(async () => {
    const data = await readVault();
    const normalized = session.name.trim().toLowerCase();
    if (data.sessions.some((s) => s.name.trim().toLowerCase() === normalized)) {
      throw new Error(`A collection named "${session.name.trim()}" already exists.`);
    }
    data.sessions.push(session);
    await writeVault(data);

    const stored = (await readVault()).sessions.find((s) => s.id === session.id);
    if (!stored) throw new Error('Session could not be found in storage after saving.');
    if (stored.tabs.length !== session.tabs.length) {
      throw new Error('Saved session is incomplete (tab count mismatch).');
    }
    for (let i = 0; i < session.tabs.length; i++) {
      if (stored.tabs[i].url !== session.tabs[i].url) {
        throw new Error('Saved session is incomplete (URL mismatch).');
      }
    }
    return stored;
  });
}

export function renameSession(id: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) return Promise.resolve();
  return serial(async () => {
    const data = await readVault();
    const idx = data.sessions.findIndex((s) => s.id === id);
    if (idx === -1) throw new Error('Session no longer exists.');
    if (data.sessions.some((s) => s.id !== id && s.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      throw new Error(`A collection named "${trimmed}" already exists.`);
    }
    data.sessions[idx] = { ...data.sessions[idx], name: trimmed, updatedAt: Date.now() };
    await writeVault(data);
  });
}

export function removeTabsFromSession(id: string, tabIds: string[]): Promise<void> {
  const drop = new Set(tabIds);
  return updateSession(id, (s) => ({
    ...s,
    tabs: s.tabs.filter((t) => !drop.has(t.id)),
    ...(s.aiSummary ? { aiSummary: { ...s.aiSummary, stale: true } } : {}),
  }));
}

/**
 * Persists a validated AI summary onto an existing session.
 * Only updates `session.name` when an explicit `approvedName` is provided.
 */
export function saveSessionAiSummary(
  id: string,
  aiSummary: AiSummaryMetadata,
  approvedName?: string,
): Promise<void> {
  return serial(async () => {
    const data = await readVault();
    const idx = data.sessions.findIndex((s) => s.id === id);
    if (idx === -1) throw new Error('Session no longer exists.');
    const trimmed = approvedName?.trim();
    if (
      trimmed &&
      data.sessions.some((s) => s.id !== id && s.name.trim().toLowerCase() === trimmed.toLowerCase())
    ) {
      throw new Error(`A collection named "${trimmed}" already exists.`);
    }
    data.sessions[idx] = {
      ...data.sessions[idx],
      ...(trimmed ? { name: trimmed } : {}),
      aiSummary: { ...aiSummary, stale: false },
      updatedAt: Date.now(),
    };
    await writeVault(data);
  });
}

function updateSession(id: string, fn: (s: Session) => Session): Promise<void> {
  return serial(async () => {
    const data = await readVault();
    const idx = data.sessions.findIndex((s) => s.id === id);
    if (idx === -1) throw new Error('Session no longer exists.');
    data.sessions[idx] = { ...fn(data.sessions[idx]), updatedAt: Date.now() };
    await writeVault(data);
  });
}

export function deleteSession(id: string): Promise<void> {
  return serial(async () => {
    const data = await readVault();
    data.sessions = data.sessions.filter((s) => s.id !== id);
    await writeVault(data);
  });
}

export function deleteAllSessions(): Promise<void> {
  return serial(() => writeVault({ version: 1, sessions: [] }));
}

export async function getBytesInUse(): Promise<number> {
  try {
    return await chrome.storage.local.getBytesInUse(STORAGE_KEY);
  } catch {
    return 0;
  }
}

/** Subscribe to vault changes made from any extension context. */
export function onSessionsChanged(cb: (sessions: Session[]) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local' || !(STORAGE_KEY in changes)) return;
    const next = changes[STORAGE_KEY].newValue as VaultData | undefined;
    cb(next?.sessions ?? []);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/* ---------------- Backup: export / import (local files only) ---------------- */

export function buildExport(sessions: Session[]): string {
  return JSON.stringify(
    { app: 'TabVault', version: 1, exportedAt: new Date().toISOString(), sessions },
    null,
    2,
  );
}

/** Validates an export file and merges its sessions in. Returns how many were imported. */
export function importSessions(json: string): Promise<number> {
  return serial(async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new Error('The file is not valid JSON.');
    }
    const list = (parsed as { sessions?: unknown })?.sessions;
    if (!Array.isArray(list)) throw new Error('No sessions found in this file.');

    const data = await readVault();
    const existingIds = new Set(data.sessions.map((s) => s.id));
    let count = 0;

    for (const item of list) {
      const s = sanitizeSession(item);
      if (!s) continue;
      if (existingIds.has(s.id)) s.id = uid();
      existingIds.add(s.id);
      data.sessions.push(s);
      count++;
    }
    if (count === 0) throw new Error('No valid sessions found in this file.');
    await writeVault(data);
    return count;
  });
}

function sanitizeSession(input: unknown): Session | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as Record<string, unknown>;
  const rawTabs = Array.isArray(o.tabs) ? o.tabs : [];
  const tabs: SavedTab[] = [];
  rawTabs.forEach((t, i) => {
    if (!t || typeof t !== 'object') return;
    const r = t as Record<string, unknown>;
    if (typeof r.url !== 'string' || !isSavableUrl(r.url)) return;
    tabs.push({
      id: uid(),
      url: r.url,
      title: typeof r.title === 'string' && r.title ? r.title : r.url,
      favIconUrl: typeof r.favIconUrl === 'string' ? r.favIconUrl : undefined,
      index: typeof r.index === 'number' ? r.index : i,
      pinned: r.pinned === true,
    });
  });
  if (tabs.length === 0) return null;
  const now = Date.now();
  const createdAt = typeof o.createdAt === 'number' ? o.createdAt : now;
  return {
    id: typeof o.id === 'string' && o.id ? o.id : uid(),
    name: typeof o.name === 'string' && o.name.trim() ? o.name.trim() : 'Imported session',
    createdAt,
    updatedAt: typeof o.updatedAt === 'number' ? o.updatedAt : createdAt,
    source: 'import',
    tabs,
  };
}
