import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  Check,
  ChevronDown,
  ExternalLink,
  MoreVertical,
  Pencil,
  Pin,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Favicon } from '../components/Favicon';
import { Highlight } from '../components/Highlight';
import type { RestoreTarget } from '../lib/restore';
import type { SavedTab, Session } from '../lib/types';
import { formatDateTime, formatRelative, hostnameOf, plural } from '../lib/util';

interface Props {
  session: Session;
  query: string;
  /** Tabs matching the search, or null when the search is empty / the name matched. */
  matchingTabs: SavedTab[] | null;
  expanded: boolean;
  focused: boolean;
  onToggle: () => void;
  onRename: (name: string) => Promise<void>;
  onDelete: () => void;
  onRestore: (tabs: SavedTab[], target: RestoreTarget) => void;
  onOpenTab: (tab: SavedTab) => void;
  onRemoveTabs: (tabs: SavedTab[]) => void;
  onAiSummary: () => void;
}

export function SessionCard(props: Props) {
  const { session, query, matchingTabs, expanded, focused } = props;
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(session.name);
  const [menuOpen, setMenuOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const ordered = useMemo(() => [...session.tabs].sort((a, b) => a.index - b.index), [session.tabs]);
  const filtering = matchingTabs !== null && !showAll;
  const visibleTabs = filtering ? matchingTabs! : ordered;

  // Drop selections for tabs that no longer exist.
  useEffect(() => {
    setSelected((prev) => {
      const ids = new Set(session.tabs.map((t) => t.id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [session.tabs]);

  useEffect(() => {
    if (focused) cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [focused]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const selectedTabs = ordered.filter((t) => selected.has(t.id));
  const allVisibleSelected = visibleTabs.length > 0 && visibleTabs.every((t) => selected.has(t.id));

  const toggleOne = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAllVisible = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleTabs.forEach((t) => next.delete(t.id));
      else visibleTabs.forEach((t) => next.add(t.id));
      return next;
    });

  const commitRename = async () => {
    const name = draft.trim();
    if (name && name !== session.name) await props.onRename(name);
    setRenaming(false);
  };

  const menuItem = (label: string, Icon: typeof Pencil, action: () => void, danger = false) => (
    <button
      role="menuitem"
      className={`menu-item ${danger ? 'menu-item-danger' : ''}`}
      onClick={() => {
        setMenuOpen(false);
        action();
      }}
    >
      <Icon size={14} /> {label}
    </button>
  );

  return (
    <article ref={cardRef} className={`card ${expanded ? 'card-expanded' : ''} ${focused ? 'card-focused' : ''}`}>
      <header className="card-head">
        <button
          className="expand-btn"
          onClick={props.onToggle}
          aria-expanded={expanded}
          aria-label={expanded ? 'Collapse session' : 'Expand session'}
        >
          <ChevronDown size={18} className={`chev ${expanded ? 'chev-open' : ''}`} />
        </button>

        <div className="card-title-wrap">
          {renaming ? (
            <form
              className="rename-form"
              onSubmit={(e) => {
                e.preventDefault();
                commitRename();
              }}
            >
              <input
                className="input input-sm"
                value={draft}
                autoFocus
                maxLength={120}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setRenaming(false);
                  }
                }}
                aria-label="Session name"
              />
              <button type="submit" className="icon-btn" title="Save name">
                <Check size={16} />
              </button>
              <button type="button" className="icon-btn" title="Cancel" onClick={() => setRenaming(false)}>
                <X size={16} />
              </button>
            </form>
          ) : (
            <h3 className="card-title" onDoubleClick={() => (setDraft(session.name), setRenaming(true))}>
              <Highlight text={session.name} query={query} />
            </h3>
          )}
          <div className="card-meta">
            <span title={formatDateTime(session.createdAt)}>{formatDateTime(session.createdAt)}</span>
            <span className="dot">·</span>
            <span>{plural(session.tabs.length, 'tab')}</span>
            <span className="dot">·</span>
            <span className="muted">{formatRelative(session.createdAt)}</span>
            {matchingTabs && matchingTabs.length > 0 && (
              <span className="badge badge-accent">{plural(matchingTabs.length, 'match', 'matches')}</span>
            )}
            {session.aiSummary && (
              <span
                className={`badge ${session.aiSummary.stale ? 'badge-warn' : 'badge-accent'} ai-hover-anchor`}
              >
                {session.aiSummary.stale ? 'AI Summary (Stale)' : 'AI Summary'}
                <div className="ai-hover-card" role="tooltip">
                  <div className="ai-hover-title">{session.aiSummary.contentType}</div>
                  <p className="ai-hover-summary">{session.aiSummary.summary}</p>
                  {session.aiSummary.tags.length > 0 && (
                    <div className="ai-chips">
                      {session.aiSummary.tags.slice(0, 5).map((t, i) => (
                        <span key={`${t}-${i}`} className="ai-chip ai-chip-tag">
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </span>
            )}
          </div>
        </div>

        <div className="card-actions">
          <button
            className="btn btn-secondary btn-sm"
            onClick={props.onAiSummary}
            title={session.aiSummary ? 'View or regenerate AI summary' : 'Generate AI summary'}
          >
            <Sparkles size={14} /> AI Summary
          </button>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => props.onRestore(ordered, 'current')}
            title="Open all tabs in this window"
          >
            <RotateCcw size={14} /> Restore all
          </button>
          <div className="menu-wrap" ref={menuRef}>
            <button
              className="icon-btn"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="Session actions"
              onClick={() => setMenuOpen((v) => !v)}
            >
              <MoreVertical size={18} />
            </button>
            {menuOpen && (
              <div className="menu" role="menu">
                {menuItem('Restore all here', RotateCcw, () => props.onRestore(ordered, 'current'))}
                {menuItem('Restore all in new window', AppWindow, () => props.onRestore(ordered, 'new'))}
                {menuItem('Restore selected…', ChevronDown, () => !expanded && props.onToggle())}
                {menuItem('Rename', Pencil, () => {
                  setDraft(session.name);
                  setRenaming(true);
                })}
                <div className="menu-sep" />
                {menuItem('Delete session', Trash2, props.onDelete, true)}
              </div>
            )}
          </div>
        </div>
      </header>

      {!expanded && (
        <ul className="preview">
          {ordered.slice(0, 4).map((t) => (
            <li key={t.id} className="preview-item" title={t.url}>
              <Favicon url={t.url} size={14} />
              <span className="truncate">{t.title}</span>
            </li>
          ))}
          {ordered.length > 4 && <li className="preview-more">+{ordered.length - 4} more</li>}
        </ul>
      )}

      {expanded && (
        <div className="tabs-panel">
          <div className="tabs-toolbar">
            <label className="check">
              <input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} />
              <span>{allVisibleSelected ? 'Deselect all' : 'Select all'}</span>
            </label>
            <span className="muted small">{selected.size > 0 && `${selected.size} selected`}</span>
            <div className="spacer" />
            {matchingTabs !== null && (
              <button className="link-btn" onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show matches only' : `Show all ${session.tabs.length} tabs`}
              </button>
            )}
            <button
              className="btn btn-primary btn-sm"
              disabled={selected.size === 0}
              onClick={() => props.onRestore(selectedTabs, 'current')}
            >
              <RotateCcw size={14} /> Restore selected
            </button>
            <button
              className="btn btn-secondary btn-sm"
              disabled={selected.size === 0}
              onClick={() => props.onRestore(selectedTabs, 'new')}
              title="Restore selected tabs in a new window"
            >
              <AppWindow size={14} /> New window
            </button>
            <button
              className="icon-btn icon-btn-danger"
              disabled={selected.size === 0}
              onClick={() => props.onRemoveTabs(selectedTabs)}
              title="Remove selected tabs from this session"
              aria-label="Remove selected tabs from this session"
            >
              <Trash2 size={16} />
            </button>
          </div>

          <ul className="tab-list">
            {visibleTabs.map((t) => (
              <li key={t.id} className={`tab-row ${selected.has(t.id) ? 'tab-row-selected' : ''}`}>
                <input
                  type="checkbox"
                  checked={selected.has(t.id)}
                  onChange={() => toggleOne(t.id)}
                  aria-label={`Select ${t.title}`}
                />
                <Favicon url={t.url} size={16} />
                <div className="tab-text">
                  <button className="tab-title" onClick={() => props.onOpenTab(t)} title={`Open ${t.url}`}>
                    <Highlight text={t.title} query={query} />
                  </button>
                  <span className="tab-url" title={t.url}>
                    <Highlight text={query ? t.url : hostnameOf(t.url)} query={query} />
                  </span>
                </div>
                {t.pinned && (
                  <span className="badge" title="Was pinned">
                    <Pin size={11} /> pinned
                  </span>
                )}
                <button className="icon-btn" onClick={() => props.onOpenTab(t)} title="Open this page" aria-label="Open this page">
                  <ExternalLink size={15} />
                </button>
              </li>
            ))}
            {visibleTabs.length === 0 && <li className="empty-small">No tabs in this session.</li>}
          </ul>
        </div>
      )}
    </article>
  );
}
