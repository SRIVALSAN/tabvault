import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle, Layers, RefreshCw, Sparkles, X } from 'lucide-react';
import { Modal } from '../components/Modal';
import { createProviderAdapter } from '../lib/ai/providers/adapters';
import type {
  DuplicateCandidate,
  TabGroupSuggestion,
  TabOrganizationPayload,
} from '../lib/ai/organizeSchema';
import {
  generateTabOrganization,
  toOrganizableTabs,
  type OrganizableTab,
} from '../lib/ai/organizeService';
import { getAiConfig } from '../lib/ai/service';
import type { StructuredStreamEvent } from '../lib/ai/streamParser';
import { AiGenerationError } from '../lib/ai/types';
import { addSessionVerified } from '../lib/storage';
import { isSavableUrl } from '../lib/urls';
import type { Session } from '../lib/types';
import { uid } from '../lib/util';

type OrganizeStatus = 'idle' | 'generating' | 'validating' | 'completed' | 'failed';

interface OrganizePreview {
  groups: TabGroupSuggestion[];
  ungroupedTabIds: number[];
  duplicates: DuplicateCandidate[];
  needsUserInput: boolean;
  clarificationQuestions: string[];
  analysisSummary: string;
}

const EMPTY_PREVIEW: OrganizePreview = {
  groups: [],
  ungroupedTabIds: [],
  duplicates: [],
  needsUserInput: false,
  clarificationQuestions: [],
  analysisSummary: '',
};

interface Props {
  existingSessions: Session[];
  onApplied: (createdCount: number) => void;
  onClose: () => void;
}

export function OrganizeTabsModal({ existingSessions, onApplied, onClose }: Props) {
  const [tabs, setTabs] = useState<OrganizableTab[]>([]);
  const [status, setStatus] = useState<OrganizeStatus>('idle');
  const [preview, setPreview] = useState<OrganizePreview>(EMPTY_PREVIEW);
  const [validated, setValidated] = useState<TabOrganizationPayload | null>(null);
  const [clarificationAnswer, setClarificationAnswer] = useState('');
  const [groupNames, setGroupNames] = useState<Record<string, string>>({});
  const [duplicateChoices, setDuplicateChoices] = useState<Record<number, 'duplicate' | 'skip'>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    chrome.tabs
      .query({ currentWindow: true })
      .then((raw) => {
        const eligible = raw.filter((t) => isSavableUrl(t.url || t.pendingUrl));
        const mapped = toOrganizableTabs(eligible);
        setTabs(mapped);
        if (mapped.length > 0) {
          void runOrganization(mapped);
        }
      })
      .catch(() => setErrorMsg('Could not read open tabs.'));

    return () => abortRef.current?.abort();
  }, []);

  const applyStreamEvent = (event: StructuredStreamEvent) => {
    if (event.type === 'field_delta' && event.field === 'analysis_summary') {
      setPreview((prev) => ({ ...prev, analysisSummary: prev.analysisSummary + event.value }));
    } else if (event.type === 'field_complete') {
      setPreview((prev) => {
        if (event.field === 'groups' && Array.isArray(event.value)) {
          return { ...prev, groups: event.value as TabGroupSuggestion[] };
        }
        if (event.field === 'ungrouped_tab_ids' && Array.isArray(event.value)) {
          return { ...prev, ungroupedTabIds: event.value as number[] };
        }
        if (event.field === 'duplicate_candidates' && Array.isArray(event.value)) {
          return { ...prev, duplicates: event.value as DuplicateCandidate[] };
        }
        if (event.field === 'needs_user_input' && typeof event.value === 'boolean') {
          return { ...prev, needsUserInput: event.value };
        }
        if (event.field === 'clarification_questions' && Array.isArray(event.value)) {
          return { ...prev, clarificationQuestions: event.value.map(String) };
        }
        if (event.field === 'analysis_summary' && typeof event.value === 'string') {
          return { ...prev, analysisSummary: event.value };
        }
        return prev;
      });
    }
  };

  const runOrganization = async (
    targetTabs: OrganizableTab[],
    clarification?: { previousSummary: string; userAnswer: string },
  ) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const config = await getAiConfig();
    if (!config.apiKey && !config.endpoint) {
      setStatus('failed');
      setErrorMsg('Please save your Gemini API key in the top bar first.');
      return;
    }

    const adapter = createProviderAdapter(config);
    setValidated(null);
    setErrorMsg(null);
    setStatus('generating');

    try {
      const result = await generateTabOrganization(targetTabs, adapter, {
        existingCollectionNames: existingSessions.map((s) => s.name),
        clarification,
        signal: controller.signal,
        onAttemptStart: () => {
          setPreview(EMPTY_PREVIEW);
          setGroupNames({});
          setStatus('generating');
        },
        onEvent: applyStreamEvent,
        onValidating: () => setStatus('validating'),
      });
      setValidated(result);
      setStatus('completed');
    } catch (err) {
      if (err instanceof AiGenerationError && err.kind === 'cancelled') {
        setStatus('failed');
        setErrorMsg('Organization cancelled.');
        return;
      }
      setStatus('failed');
      setErrorMsg(err instanceof Error ? err.message : 'Failed to organize tabs.');
    }
  };

  const handleApply = async () => {
    if (status !== 'completed' || !validated) return;
    setApplying(true);
    try {
      const tabMap = new Map(tabs.map((t) => [t.tabId, t]));
      const now = Date.now();
      let created = 0;

      for (let i = 0; i < validated.groups.length; i++) {
        const group = validated.groups[i];
        const key = group.group_id || String(i);
        const finalName = (groupNames[key] ?? group.suggested_collection_name).trim() || group.suggested_collection_name;
        const groupTabs = group.tab_ids
          .filter((id) => duplicateChoices[id] !== 'skip')
          .map((id, idx) => {
            const t = tabMap.get(id);
            if (!t) return null;
            return {
              id: uid(),
              title: t.title,
              url: t.url,
              index: idx,
              pinned: false,
            };
          })
          .filter((t): t is NonNullable<typeof t> => t !== null);

        if (groupTabs.length === 0) continue;

        await addSessionVerified({
          id: uid(),
          name: finalName,
          createdAt: now,
          updatedAt: now,
          source: 'all',
          tabs: groupTabs,
        });
        created++;
      }

      onApplied(created);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save organized collections.');
    } finally {
      setApplying(false);
    }
  };

  const tabById = new Map(tabs.map((t) => [t.tabId, t]));
  const existingUrlToSession = new Map<string, string>();
  for (const s of existingSessions) {
    for (const t of s.tabs) {
      if (!existingUrlToSession.has(t.url)) existingUrlToSession.set(t.url, s.name);
    }
  }
  const existingConflicts = (validated?.groups ?? []).flatMap((g) =>
    g.tab_ids
      .map((id) => {
        const tab = tabById.get(id);
        const existingName = tab ? existingUrlToSession.get(tab.url) : undefined;
        return tab && existingName ? { tabId: id, title: tab.title, existingName, newGroup: g.suggested_collection_name } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
  );
  const isBusy = status === 'generating' || status === 'validating';

  return (
    <Modal title={`AI Organize Open Tabs (${tabs.length})`} onClose={onClose}>
      <div className="ai-modal">
        <div className="ai-toolbar">
          <span className={`ai-status ai-status-${status}`}>
            {status === 'idle' && 'Ready'}
            {status === 'generating' && 'Organizing tabs…'}
            {status === 'validating' && 'Validating…'}
            {status === 'completed' && 'Ready to apply'}
            {status === 'failed' && 'Failed'}
          </span>
          <div className="ai-toolbar-actions">
            {isBusy ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => abortRef.current?.abort()}
              >
                <X size={14} /> Cancel
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={tabs.length === 0}
                onClick={() => runOrganization(tabs)}
              >
                <RefreshCw size={14} /> Re-analyze
              </button>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="ai-error" role="alert">
            <AlertTriangle size={15} />
            <span>{errorMsg}</span>
          </div>
        )}

        {preview.analysisSummary && <p className="ai-summary-text">{preview.analysisSummary}</p>}

        {preview.groups.length > 0 && (
          <div className="ai-preview">
            {preview.groups.map((g, i) => {
              const key = g.group_id || String(i);
              return (
              <div key={key} className="org-group">
                <div className="org-group-head">
                  <div className="org-group-name-wrap">
                    <Layers size={14} />
                    <input
                      className="input input-sm"
                      maxLength={80}
                      disabled={isBusy}
                      value={groupNames[key] ?? g.suggested_collection_name}
                      onChange={(e) =>
                        setGroupNames((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      aria-label="Collection name"
                    />
                  </div>
                  <span className="ai-chip">{g.category}</span>
                </div>
                <p className="ai-summary-text">{g.description}</p>
                <ul className="org-tab-list">
                  {g.tab_ids.map((id) => (
                    <li key={id} className="truncate">
                      {tabById.get(id)?.title ?? `Tab #${id}`}
                    </li>
                  ))}
                </ul>
              </div>
              );
            })}
          </div>
        )}

        {preview.duplicates.length > 0 && (
          <div className="ai-preview">
            <span className="ai-label">Duplicate Candidates (kept safe, not deleted)</span>
            {preview.duplicates.map((d, i) => (
              <div key={i} className="org-dup">
                <span className="ai-chip">{d.similarity_type}</span>
                <span>{d.explanation}</span>
              </div>
            ))}
          </div>
        )}

        {(preview.needsUserInput || preview.clarificationQuestions.length > 0) && (
          <div className="ai-preview org-clarify">
            <span className="ai-label">
              <HelpCircle size={13} /> Clarification Needed
            </span>
            {preview.clarificationQuestions.map((q, i) => (
              <p key={i} className="ai-summary-text">
                {q}
              </p>
            ))}
            {preview.ungroupedTabIds.length > 0 && (
              <ul className="org-tab-list">
                {preview.ungroupedTabIds.map((id) => (
                  <li key={id} className="truncate">
                    {tabById.get(id)?.title ?? `Tab #${id}`}
                  </li>
                ))}
              </ul>
            )}
            <div className="org-clarify-row">
              <input
                className="input input-sm"
                placeholder="Answer the question or specify how to group these tabs…"
                value={clarificationAnswer}
                disabled={isBusy}
                onChange={(e) => setClarificationAnswer(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={isBusy || !clarificationAnswer.trim()}
                onClick={() => {
                  const answer = clarificationAnswer.trim();
                  setClarificationAnswer('');
                  void runOrganization(tabs, {
                    previousSummary: preview.analysisSummary,
                    userAnswer: answer,
                  });
                }}
              >
                <Sparkles size={14} /> Update Proposal
              </button>
            </div>
          </div>
        )}

        {existingConflicts.length > 0 && (
          <div className="ai-preview">
            <span className="ai-label">Already in Existing Collections</span>
            {existingConflicts.map((c) => (
              <div key={c.tabId} className="org-dup">
                <span className="truncate" style={{ flex: 1 }}>
                  <strong>{c.title}</strong> (in <em>{c.existingName}</em>)
                </span>
                <select
                  className="input input-sm"
                  value={duplicateChoices[c.tabId] ?? 'duplicate'}
                  onChange={(e) =>
                    setDuplicateChoices((prev) => ({
                      ...prev,
                      [c.tabId]: e.target.value as 'duplicate' | 'skip',
                    }))
                  }
                >
                  <option value="duplicate">Add to new collection (&quot;{c.newGroup}&quot;)</option>
                  <option value="skip">Manage in same collection (&quot;{c.existingName}&quot;)</option>
                </select>
              </div>
            ))}
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={status !== 'completed' || !validated || applying || validated.groups.length === 0}
            onClick={handleApply}
          >
            {applying ? 'Applying…' : 'Apply Organization'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
