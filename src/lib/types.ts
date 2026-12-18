/** A single tab captured inside a saved session. */
export interface SavedTab {
  /** Stable id inside the session (used for selection / keys). */
  id: string;
  title: string;
  url: string;
  /** Favicon URL as reported by Chrome at save time, if any. */
  favIconUrl?: string;
  /** Original position of the tab in its window. */
  index: number;
  pinned: boolean;
}

export type SessionSource = 'all' | 'selected' | 'import';

export interface AiSummaryMetadata {
  suggestedCollectionName?: string;
  summary: string;
  keyTopics: string[];
  tags: string[];
  contentType: string;
  confidence: number;
  generatedAt: string;
  model: string;
  schemaVersion: string;
  stale?: boolean;
}

export interface Session {
  id: string;
  name: string;
  /** Epoch milliseconds. */
  createdAt: number;
  updatedAt: number;
  source: SessionSource;
  tabs: SavedTab[];
  aiSummary?: AiSummaryMetadata;
}

export interface VaultData {
  version: 1;
  sessions: Session[];
}

export type SaveScope = 'all' | 'selected';

/* ---------- Messages between UI pages and the service worker ---------- */

export interface SaveSessionRequest {
  type: 'TABVAULT_SAVE_SESSION';
  windowId: number;
  scope: SaveScope;
  name: string;
  includePinned: boolean;
  close: boolean;
}

export type SaveSessionResponse =
  | {
      ok: true;
      session: Session;
      closedCount: number;
      /** Non-fatal problem (e.g. saved fine but some tabs could not be closed). */
      warning?: string;
    }
  | { ok: false; error: string };

export type RuntimeRequest = SaveSessionRequest;
