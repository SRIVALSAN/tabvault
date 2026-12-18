import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownWideNarrow,
  CheckCircle2,
  Download,
  HardDrive,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/Modal';
import { Logo } from '../components/Logo';
import { findAlreadyOpen, openSingle, restoreTabs, type RestoreTarget } from '../lib/restore';
import {
  buildExport,
  deleteAllSessions,
  deleteSession,
  getBytesInUse,
  getSessions,
  importSessions,
  onSessionsChanged,
  removeTabsFromSession,
  renameSession,
  saveSessionAiSummary,
} from '../lib/storage';
import { createProviderAdapter } from '../lib/ai/providers/adapters';
import {
  DEFAULT_AI_CONFIG,
  generateCollectionSummary,
  getAiConfig,
  saveAiConfig,
} from '../lib/ai/service';
import type { AiProviderConfig } from '../lib/ai/types';
import type { AiSummaryMetadata, SavedTab, Session } from '../lib/types';
import { errorMessage, formatBytes, plural } from '../lib/util';
import { AiSummaryModal } from './AiSummaryModal';
import { OrganizeTabsModal } from './OrganizeTabsModal';
import { RestoreDialog, type RestorePlan } from './RestoreDialog';
import { SessionCard } from './SessionCard';

/** Restores at or above this size always get a confirmation step. */
const LARGE_RESTORE = 15;

type SortOrder = 'newest' | 'oldest';
type Toast = { kind: 'success' | 'error'; text: string } | null;
type Confirm =
  | { kind: 'delete'; session: Session }
  | { kind: 'deleteAll' }
  | { kind: 'removeTabs'; session: Session; tabs: SavedTab[] }
  | null;

function sessionIdFromHash(): string | null {
  const m = /session=([^&]+)/.exec(window.location.hash);
  return m ? decodeURIComponent(m[1]) : null;
}

export function Manager() {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [bytes, setBytes] = useState(0);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortOrder>('newest');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [focusedId, setFocusedId] = useState<string | null>(sessionIdFromHash);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [restorePlan, setRestorePlan] = useState<RestorePlan | null>(null);
  const [aiSessionId, setAiSessionId] = useState<string | null>(null);
  const [organizeOpen, setOrganizeOpen] = useState(() => window.location.hash === '#organize');
  const [aiConfig, setAiConfig] = useState<AiProviderConfig>(DEFAULT_AI_CONFIG);
  const [modelDraft, setModelDraft] = useState(DEFAULT_AI_CONFIG.model);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const autoAttemptedRef = useRef<Set<string>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((t: NonNullable<Toast>) => setToast(t), []);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  /* ---------- Load + live updates ---------- */
  useEffect(() => {
    const refreshBytes = () => getBytesInUse().then(setBytes);
    getSessions().then(setSessions);
    refreshBytes();
    getAiConfig().then((cfg) => {
      setAiConfig(cfg);
      setModelDraft(cfg.model || DEFAULT_AI_CONFIG.model);
      setApiKeyDraft(cfg.apiKey ?? '');
    });
    return onSessionsChanged((next) => {
      setSessions(next);
      refreshBytes();
    });
  }, []);

  // Automatically generate AI summaries for sessions that don't have one yet
  useEffect(() => {
    if (!sessions || (!aiConfig.apiKey && !aiConfig.endpoint)) return;
    const pending = sessions.filter(
      (s) => !s.aiSummary && s.tabs.length > 0 && !autoAttemptedRef.current.has(s.id),
    );
    if (pending.length === 0) return;

    let cancelled = false;
    const adapter = createProviderAdapter(aiConfig);

    (async () => {
      for (const s of pending) {
        if (cancelled) break;
        autoAttemptedRef.current.add(s.id);
        try {
          const summary = await generateCollectionSummary(s, adapter);
          if (!cancelled) {
            await saveSessionAiSummary(s.id, summary);
          }
        } catch {
          // Silently ignore background auto-summary failures; user can retry in modal
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sessions, aiConfig]);

  // Deep link from the popup: manager.html#session=<id>
  useEffect(() => {
    const apply = () => {
      const id = sessionIdFromHash();
      if (!id) return;
      setFocusedId(id);
      setExpanded((prev) => new Set(prev).add(id));
    };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, []);

  // "/" focuses search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(el.tagName)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* ---------- Derived data ---------- */
  const totalTabs = useMemo(() => (sessions ?? []).reduce((n, s) => n + s.tabs.length, 0), [sessions]);

  const visible = useMemo(() => {
    const list = [...(sessions ?? [])].sort((a, b) =>
      sort === 'newest' ? b.createdAt - a.createdAt : a.createdAt - b.createdAt,
    );
    const q = query.trim().toLowerCase();
    if (!q) return list.map((s) => ({ session: s, matchingTabs: null as SavedTab[] | null }));
    const out: { session: Session; matchingTabs: SavedTab[] | null }[] = [];
    for (const s of list) {
      const nameHit = s.name.toLowerCase().includes(q);
      const tabs = s.tabs
        .filter((t) => t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q))
        .sort((a, b) => a.index - b.index);
      if (nameHit) out.push({ session: s, matchingTabs: tabs.length ? tabs : null });
      else if (tabs.length) out.push({ session: s, matchingTabs: tabs });
    }
    return out;
  }, [sessions, sort, query]);

  const searching = query.trim().length > 0;

  /* ---------- Actions ---------- */
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const run = async (fn: () => Promise<unknown>, success?: string) => {
    try {
      await fn();
      if (success) showToast({ kind: 'success', text: success });
    } catch (err) {
      showToast({ kind: 'error', text: errorMessage(err) });
    }
  };

  const beginRestore = async (session: Session, tabs: SavedTab[], target: RestoreTarget) => {
    if (tabs.length === 0) return;
    try {
      const alreadyOpen = await findAlreadyOpen(tabs);
      const plan: RestorePlan = { sessionName: session.name, tabs, target, alreadyOpen };
      if (alreadyOpen.length > 0 || tabs.length >= LARGE_RESTORE) setRestorePlan(plan);
      else await doRestore(tabs, target);
    } catch (err) {
      showToast({ kind: 'error', text: errorMessage(err) });
    }
  };

  const doRestore = async (tabs: SavedTab[], target: RestoreTarget) => {
    const showProgress = tabs.length >= 5;
    if (showProgress) {
      setRestorePlan((p) => p ?? { sessionName: '', tabs, target, alreadyOpen: [] });
      setProgress({ done: 0, total: tabs.length });
    }
    try {
      const res = await restoreTabs(tabs, {
        target,
        onProgress: (done, total) => showProgress && setProgress({ done, total }),
      });
      showToast(
        res.failed
          ? { kind: 'error', text: `Opened ${res.opened} tabs; ${res.failed} could not be opened.` }
          : { kind: 'success', text: `Restored ${plural(res.opened, 'tab')}${target === 'new' ? ' in a new window' : ''}.` },
      );
    } catch (err) {
      showToast({ kind: 'error', text: `Restore failed: ${errorMessage(err)}` });
    } finally {
      setProgress(null);
      setRestorePlan(null);
    }
  };

  const doExport = () => {
    const blob = new Blob([buildExport(sessions ?? [])], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tabvault-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const doImport = async (file: File) => {
    try {
      const n = await importSessions(await file.text());
      showToast({ kind: 'success', text: `Imported ${plural(n, 'session')}.` });
    } catch (err) {
      showToast({ kind: 'error', text: `Import failed: ${errorMessage(err)}` });
    }
  };

  const onConfirm = async () => {
    const c = confirm;
    setConfirm(null);
    if (!c) return;
    if (c.kind === 'delete') await run(() => deleteSession(c.session.id), `Deleted “${c.session.name}”.`);
    else if (c.kind === 'deleteAll') await run(deleteAllSessions, 'All sessions deleted.');
    else if (c.kind === 'removeTabs') {
      if (c.tabs.length >= c.session.tabs.length) {
        await run(() => deleteSession(c.session.id), `Deleted “${c.session.name}”.`);
      } else {
        await run(
          () => removeTabsFromSession(c.session.id, c.tabs.map((t) => t.id)),
          `Removed ${plural(c.tabs.length, 'tab')}.`,
        );
      }
    }
  };

  /* ---------- Render ---------- */
  return (
    <div className="manager">
      <header className="topbar">
        <div className="brand">
          <Logo size={28} />
          <div>
            <h1 className="brand-name">TabVault</h1>
            <p className="tagline">Saved sessions · stored only on this device</p>
          </div>
        </div>

        <div className="stats">
          <div className="stat">
            <span className="stat-num">{sessions?.length ?? 0}</span>
            <span className="stat-label">sessions</span>
          </div>
          <div className="stat">
            <span className="stat-num">{totalTabs}</span>
            <span className="stat-label">saved tabs</span>
          </div>
          <div className="stat" title="Space used in chrome.storage.local">
            <span className="stat-num">
              <HardDrive size={14} /> {formatBytes(bytes)}
            </span>
            <span className="stat-label">local storage</span>
          </div>
        </div>
      </header>

      <div className="toolbar">
        <div className="search">
          <Search size={16} className="search-icon" />
          <input
            ref={searchRef}
            className="input search-input"
            placeholder="Search session names, page titles and URLs  ( / )"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            aria-label="Search sessions"
          />
          {query && (
            <button className="icon-btn search-clear" onClick={() => setQuery('')} aria-label="Clear search">
              <X size={15} />
            </button>
          )}
        </div>

        <label className="select-wrap" title="Sort order">
          <ArrowDownWideNarrow size={15} />
          <select className="select" value={sort} onChange={(e) => setSort(e.target.value as SortOrder)}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </label>

        <div className="toolbar-actions">
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => setOrganizeOpen(true)}
            title="Use AI to group your currently open tabs into collections"
          >
            AI Organize
          </button>
          <button className="btn btn-ghost btn-sm" onClick={doExport} disabled={!sessions?.length} title="Download a JSON backup">
            <Download size={14} /> Export
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()} title="Import a JSON backup">
            <Upload size={14} /> Import
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) doImport(f);
            }}
          />
          <button
            className="btn btn-danger-ghost btn-sm"
            disabled={!sessions?.length}
            onClick={() => setConfirm({ kind: 'deleteAll' })}
          >
            <Trash2 size={14} /> Delete all
          </button>
        </div>
      </div>

      <form
        className="ai-key-bar"
        onSubmit={(e) => {
          e.preventDefault();
          const next: AiProviderConfig = {
            provider: 'gemini',
            model: modelDraft.trim() || DEFAULT_AI_CONFIG.model,
            apiKey: apiKeyDraft.trim(),
          };
          autoAttemptedRef.current.clear();
          setAiConfig(next);
          run(() => saveAiConfig(next), 'Gemini settings saved.');
        }}
      >
        <label htmlFor="tv-gemini-model">Gemini Model</label>
        <input
          id="tv-gemini-model"
          type="text"
          className="input input-sm"
          placeholder="gemini-2.5-flash-lite"
          value={modelDraft}
          onChange={(e) => setModelDraft(e.target.value)}
        />
        <label htmlFor="tv-api-key">API Key</label>
        <input
          id="tv-api-key"
          type="password"
          className="input input-sm"
          placeholder="Paste your Gemini API key…"
          value={apiKeyDraft}
          onChange={(e) => setApiKeyDraft(e.target.value)}
        />
        <button type="submit" className="btn btn-secondary btn-sm">
          Save
        </button>
      </form>

      {searching && (
        <p className="result-count">
          {plural(visible.length, 'session')} {visible.length === 1 ? 'matches' : 'match'} “{query.trim()}”
        </p>
      )}

      <main className="session-list">
        {sessions === null ? (
          <p className="empty">Loading…</p>
        ) : sessions.length === 0 ? (
          <div className="empty">
            <Logo size={48} />
            <h2>No saved sessions yet</h2>
            <p>
              Click the TabVault icon in the toolbar and choose <strong>Save &amp; Close All</strong> to
              stash your open tabs here.
            </p>
          </div>
        ) : visible.length === 0 ? (
          <div className="empty">
            <h2>No matches</h2>
            <p>Nothing matches “{query.trim()}”.</p>
          </div>
        ) : (
          visible.map(({ session, matchingTabs }) => (
            <SessionCard
              key={session.id}
              session={session}
              query={query.trim()}
              matchingTabs={matchingTabs}
              expanded={expanded.has(session.id) || (searching && matchingTabs !== null)}
              focused={focusedId === session.id}
              onToggle={() => {
                setFocusedId(null);
                toggle(session.id);
              }}
              onRename={(name) => run(() => renameSession(session.id, name), 'Session renamed.')}
              onDelete={() => setConfirm({ kind: 'delete', session })}
              onRestore={(tabs, target) => beginRestore(session, tabs, target)}
              onOpenTab={(tab) => run(() => openSingle(tab))}
              onRemoveTabs={(tabs) => setConfirm({ kind: 'removeTabs', session, tabs })}
              onAiSummary={() => setAiSessionId(session.id)}
            />
          ))
        )}
      </main>

      {organizeOpen && (
        <OrganizeTabsModal
          existingSessions={sessions ?? []}
          onApplied={(count) =>
            showToast({ kind: 'success', text: `Created ${plural(count, 'collection')} from open tabs.` })
          }
          onClose={() => setOrganizeOpen(false)}
        />
      )}

      {aiSessionId && (() => {
        const aiSession = sessions?.find((s) => s.id === aiSessionId);
        if (!aiSession) return null;
        return (
          <AiSummaryModal
            session={aiSession}
            onSave={(summary: AiSummaryMetadata, approvedName?: string) =>
              run(
                () => saveSessionAiSummary(aiSession.id, summary, approvedName),
                approvedName ? 'AI summary and collection name saved.' : 'AI summary saved.',
              )
            }
            onClose={() => setAiSessionId(null)}
          />
        );
      })()}

      {confirm?.kind === 'delete' && (
        <ConfirmDialog
          title="Delete session?"
          danger
          confirmLabel="Delete"
          message={
            <p>
              “{confirm.session.name}” and its {plural(confirm.session.tabs.length, 'saved tab')} will be
              permanently deleted. This cannot be undone.
            </p>
          }
          onConfirm={onConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm?.kind === 'deleteAll' && (
        <ConfirmDialog
          title="Delete all sessions?"
          danger
          confirmLabel="Delete everything"
          message={
            <p>
              All {plural(sessions?.length ?? 0, 'session')} ({plural(totalTabs, 'saved tab')}) will be
              permanently deleted. Consider exporting a backup first. This cannot be undone.
            </p>
          }
          onConfirm={onConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm?.kind === 'removeTabs' && (
        <ConfirmDialog
          title="Remove tabs from session?"
          danger
          confirmLabel="Remove"
          message={
            <p>
              {plural(confirm.tabs.length, 'tab')} will be permanently removed from “{confirm.session.name}”.
              {confirm.tabs.length >= confirm.session.tabs.length &&
                ' That is every tab, so the session itself will be deleted.'}
            </p>
          }
          onConfirm={onConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}

      {restorePlan && (
        <RestoreDialog
          plan={restorePlan}
          progress={progress}
          onCancel={() => setRestorePlan(null)}
          onConfirm={(tabs, target) => doRestore(tabs, target)}
        />
      )}

      {toast && (
        <div className={`toast toast-${toast.kind}`} role="status">
          {toast.kind === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span>{toast.text}</span>
          <button className="icon-btn" onClick={() => setToast(null)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
