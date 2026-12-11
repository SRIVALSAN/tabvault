import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Favicon } from '../components/Favicon';
import { Modal } from '../components/Modal';
import type { RestoreTarget } from '../lib/restore';
import type { SavedTab } from '../lib/types';
import { plural } from '../lib/util';

export interface RestorePlan {
  sessionName: string;
  tabs: SavedTab[];
  target: RestoreTarget;
  /** Tabs from `tabs` whose URL is already open somewhere. */
  alreadyOpen: SavedTab[];
}

interface Props {
  plan: RestorePlan;
  progress: { done: number; total: number } | null;
  onCancel: () => void;
  onConfirm: (tabs: SavedTab[], target: RestoreTarget) => void;
}

/** Shown before a restore when some tabs are already open or many tabs would open. */
export function RestoreDialog({ plan, progress, onCancel, onConfirm }: Props) {
  const [target, setTarget] = useState<RestoreTarget>(plan.target);
  const [skipOpen, setSkipOpen] = useState(true);
  const dupIds = new Set(plan.alreadyOpen.map((t) => t.id));
  const toOpen = skipOpen ? plan.tabs.filter((t) => !dupIds.has(t.id)) : plan.tabs;
  const running = progress !== null;

  return (
    <Modal
      title={running ? 'Restoring tabs…' : `Restore from “${plan.sessionName}”`}
      onClose={onCancel}
      locked={running}
      footer={
        running ? null : (
          <>
            <button className="btn btn-ghost" onClick={onCancel}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              disabled={toOpen.length === 0}
              onClick={() => onConfirm(toOpen, target)}
            >
              Open {plural(toOpen.length, 'tab')}
            </button>
          </>
        )
      }
    >
      {running ? (
        <div className="progress-wrap">
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
            <div className="progress-bar" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
          </div>
          <p className="muted">
            {progress.done} of {progress.total} tabs opened
          </p>
        </div>
      ) : (
        <>
          <p>
            You are about to open <strong>{plural(toOpen.length, 'tab')}</strong>.
          </p>

          <fieldset className="radio-group">
            <legend>Open in</legend>
            <label>
              <input type="radio" checked={target === 'current'} onChange={() => setTarget('current')} />
              This window
            </label>
            <label>
              <input type="radio" checked={target === 'new'} onChange={() => setTarget('new')} />
              A new window
            </label>
          </fieldset>

          {plan.alreadyOpen.length > 0 && (
            <div className="dupes">
              <p className="dupes-head">
                <AlertTriangle size={15} /> {plural(plan.alreadyOpen.length, 'page is', 'pages are')} already open
              </p>
              <ul className="dupes-list">
                {plan.alreadyOpen.slice(0, 5).map((t) => (
                  <li key={t.id}>
                    <Favicon url={t.url} size={14} />
                    <span className="truncate">{t.title}</span>
                  </li>
                ))}
                {plan.alreadyOpen.length > 5 && (
                  <li className="muted">and {plan.alreadyOpen.length - 5} more…</li>
                )}
              </ul>
              <fieldset className="radio-group">
                <label>
                  <input type="radio" checked={skipOpen} onChange={() => setSkipOpen(true)} />
                  Skip pages that are already open
                </label>
                <label>
                  <input type="radio" checked={!skipOpen} onChange={() => setSkipOpen(false)} />
                  Open another copy anyway
                </label>
              </fieldset>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
