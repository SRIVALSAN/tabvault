import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  Info,
  Layers,
  ListChecks,
  Loader2,
  Pin,
  Save,
  Sparkles,
} from 'lucide-react';
import { Logo } from '../components/Logo';
import { openManager, requestSaveSession } from '../lib/messaging';
import { getSessions, onSessionsChanged } from '../lib/storage';
import { collectTabs } from '../lib/tabs';
import type { SaveScope, Session } from '../lib/types';
import { defaultSessionName, formatRelative, plural } from '../lib/util';

interface Counts {
  all: number;
  selected: number;
  selectedRaw: number;
  pinnedAll: number;
  pinnedSelected: number;
}

interface PendingAction {
  scope: SaveScope;
  close: boolean;
}

type Status = { kind: 'success' | 'error' | 'warning'; text: string } | null;

export function Popup() {
  const [windowId, setWindowId] = useState<number | null>(null);
  const [includePinned, setIncludePinned] = useState(false);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const nameRef = useRef<HTMLInputElement>(null);

  const refreshCounts = useCallback(async (winId: number, pinned: boolean) => {
    const [allSel, selSel, allWithPinned, selWithPinned] = await Promise.all([
      collectTabs(winId, 'all', pinned),
      collectTabs(winId, 'selected', pinned),
      collectTabs(winId, 'all', true),
      collectTabs(winId, 'selected', true),
    ]);
    setCounts({
      all: allSel.eligible.length,
      selected: selSel.eligible.length,
      selectedRaw: selWithPinned.all.filter((t) => t.highlighted).length,
      pinnedAll: allWithPinned.eligible.filter((t) => t.pinned).length,
      pinnedSelected: selWithPinned.eligible.filter((t) => t.pinned).length,
    });
  }, []);

  useEffect(() => {
    chrome.windows.getCurrent().then((w) => {
      if (w.id !== undefined) setWindowId(w.id);
    });
    getSessions().then(setSessions);
    return onSessionsChanged(setSessions);
  }, []);

  useEffect(() => {
    if (windowId !== null) refreshCounts(windowId, includePinned);
  }, [windowId, includePinned, refreshCounts]);

  useEffect(() => {
    if (pending) {
      nameRef.current?.focus();
      nameRef.current?.select();
    }
  }, [pending]);

  const recent = useMemo(
    () => [...sessions].sort((a, b) => b.createdAt - a.createdAt).slice(0, 3),
    [sessions],
  );
  const totalTabs = useMemo(() => sessions.reduce((n, s) => n + s.tabs.length, 0), [sessions]);

  const startAction = (scope: SaveScope, close: boolean) => {
    setStatus(null);
    setName(defaultSessionName());
    setPending({ scope, close });
  };

  const pendingCount = pending ? (pending.scope === 'all' ? counts?.all : counts?.selected) ?? 0 : 0;

  const confirm = async () => {
    if (!pending || windowId === null || busy) return;
    setBusy(true);
    setStatus(null);
    const res = await requestSaveSession({
      windowId,
      scope: pending.scope,
      name: name.trim() || defaultSessionName(),
      includePinned,
      close: pending.close,
    });
    setBusy(false);
    if (!res.ok) {
      setStatus({ kind: 'error', text: res.error });
      return;
    }
    setPending(null);
    const saved = plural(res.session.tabs.length, 'tab');
    setStatus(
      res.warning
        ? { kind: 'warning', text: res.warning }
        : {
            kind: 'success',
            text: pending.close
              ? `Saved ${saved} to “${res.session.name}” and closed ${res.closedCount}.`
              : `Saved ${saved} to “${res.session.name}”.`,
          },
    );
    refreshCounts(windowId, includePinned);
  };

  const pinnedInScope = pending?.scope === 'selected' ? counts?.pinnedSelected : counts?.pinnedAll;

  return (
    <div className="popup">
      <header className="popup-header">
        <div className="brand">
          <Logo size={22} />
          <span className="brand-name">TabVault</span>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => openManager().then(() => window.close())}>
          <Layers size={14} /> Sessions
        </button>
      </header>

      {!pending && (
        <>
          <p className="window-summary">
            {counts ? (
              <>
                <strong>{plural(counts.all, 'savable tab')}</strong> in this window
                {counts.selectedRaw > 1 && <> · {counts.selectedRaw} selected</>}
              </>
            ) : (
              'Reading tabs…'
            )}
          </p>

          <button
            className="btn btn-primary btn-block btn-lg"
            disabled={!counts || counts.all === 0}
            onClick={() => startAction('all', true)}
          >
            <Archive size={18} /> Save &amp; Close All
          </button>

          <div className="action-grid">
            <button
              className="btn btn-secondary"
              disabled={!counts || counts.all === 0}
              onClick={() => startAction('all', false)}
              title="Save every tab in this window and keep them open"
            >
              <Save size={15} /> Save All
            </button>
            <button
              className="btn btn-secondary"
              disabled={!counts || counts.selected === 0}
              onClick={() => startAction('selected', false)}
              title="Save the highlighted tabs and keep them open"
            >
              <ListChecks size={15} /> Save Selected
            </button>
            <button
              className="btn btn-secondary span-2"
              disabled={!counts || counts.selected === 0}
              onClick={() => startAction('selected', true)}
              title="Save the highlighted tabs, then close them"
            >
              <Archive size={15} /> Save &amp; Close Selected
              {counts && counts.selected > 0 && <span className="pill">{counts.selected}</span>}
            </button>
          </div>

          <label className="toggle">
            <input
              type="checkbox"
              checked={includePinned}
              onChange={(e) => setIncludePinned(e.target.checked)}
            />
            <span>
              <Pin size={13} /> Include pinned tabs
              {counts && counts.pinnedAll > 0 && <span className="muted"> ({counts.pinnedAll} here)</span>}
            </span>
          </label>

          {counts && counts.selectedRaw <= 1 && (
            <p className="hint">
              <Info size={12} /> Ctrl/Shift-click tabs in the tab strip to select several.
            </p>
          )}
        </>
      )}

      {pending && (
        <form
          className="save-panel"
          onSubmit={(e) => {
            e.preventDefault();
            confirm();
          }}
        >
          <h2 className="panel-title">
            {pending.close ? 'Save & close' : 'Save'} {pending.scope === 'all' ? 'all tabs' : 'selected tabs'}
          </h2>
          <label className="field">
            <span className="field-label">Session name</span>
            <input
              ref={nameRef}
              className="input"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
              disabled={busy}
            />
          </label>
          <p className="panel-summary">
            {pendingCount === 0 ? (
              'No eligible tabs.'
            ) : (
              <>
                {plural(pendingCount, 'tab')} will be saved
                {pending.close ? ' and then closed' : ''}.
              </>
            )}
            {!includePinned && !!pinnedInScope && (
              <span className="muted"> {plural(pinnedInScope, 'pinned tab')} will stay open.</span>
            )}
          </p>
          {status?.kind === 'error' && <StatusLine status={status} />}
          <div className="panel-actions">
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setPending(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => {
                chrome.tabs.create({ url: chrome.runtime.getURL('manager.html#organize') });
                window.close();
              }}
            >
              <Sparkles size={15} /> AI Organize
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || pendingCount === 0}>
              {busy ? <Loader2 size={15} className="spin" /> : <Save size={15} />}
              {pending.close ? 'Save & Close' : 'Save'}
            </button>
          </div>
        </form>
      )}

      {!pending && status && <StatusLine status={status} />}

      <section className="recent">
        <div className="recent-head">
          <span>Recent sessions</span>
          <span className="muted">
            {plural(sessions.length, 'session')} · {plural(totalTabs, 'tab')}
          </span>
        </div>
        {recent.length === 0 ? (
          <p className="empty-small">No saved sessions yet.</p>
        ) : (
          <ul className="recent-list">
            {recent.map((s) => (
              <li key={s.id}>
                <button className="recent-item" onClick={() => openManager(s.id).then(() => window.close())}>
                  <span className="recent-name">{s.name}</span>
                  <span className="recent-meta">
                    {plural(s.tabs.length, 'tab')} · {formatRelative(s.createdAt)}
                  </span>
                  <ChevronRight size={14} className="muted" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <button className="link-btn" onClick={() => openManager().then(() => window.close())}>
          Open session manager <ExternalLink size={12} />
        </button>
      </section>
    </div>
  );
}

function StatusLine({ status }: { status: NonNullable<Status> }) {
  const Icon = status.kind === 'success' ? CheckCircle2 : AlertTriangle;
  return (
    <div className={`status status-${status.kind}`} role="status">
      <Icon size={15} />
      <span>{status.text}</span>
    </div>
  );
}
