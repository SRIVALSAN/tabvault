import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw, Settings2, Sparkles, X } from 'lucide-react';
import { Modal } from '../components/Modal';
import { createProviderAdapter } from '../lib/ai/providers/adapters';
import {
  DEFAULT_AI_CONFIG,
  generateCollectionSummary,
  getAiConfig,
  saveAiConfig,
} from '../lib/ai/service';
import type { StructuredStreamEvent } from '../lib/ai/streamParser';
import { AiGenerationError, type AiProviderConfig } from '../lib/ai/types';
import type { AiSummaryMetadata, Session } from '../lib/types';

type GenerationStatus = 'idle' | 'generating' | 'validating' | 'completed' | 'failed';

interface StreamPreview {
  suggestedCollectionName: string;
  summary: string;
  keyTopics: string[];
  tags: string[];
  contentType: string;
  confidence: number | null;
}

const EMPTY_PREVIEW: StreamPreview = {
  suggestedCollectionName: '',
  summary: '',
  keyTopics: [],
  tags: [],
  contentType: '',
  confidence: null,
};

interface Props {
  session: Session;
  onSave: (summary: AiSummaryMetadata, approvedName?: string) => Promise<void>;
  onClose: () => void;
}

export function AiSummaryModal({ session, onSave, onClose }: Props) {
  const existing = session.aiSummary;
  const [status, setStatus] = useState<GenerationStatus>(existing ? 'idle' : 'idle');
  const [attemptInfo, setAttemptInfo] = useState<{ attempt: number; max: number } | null>(null);
  const [preview, setPreview] = useState<StreamPreview>(() =>
    existing
      ? {
          suggestedCollectionName: existing.suggestedCollectionName ?? '',
          summary: existing.summary,
          keyTopics: existing.keyTopics,
          tags: existing.tags,
          contentType: existing.contentType,
          confidence: existing.confidence,
        }
      : EMPTY_PREVIEW,
  );
  const [validated, setValidated] = useState<AiSummaryMetadata | null>(null);
  const [applySuggestedName, setApplySuggestedName] = useState(false);
  const [editedSuggestedName, setEditedSuggestedName] = useState(
    existing?.suggestedCollectionName ?? '',
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [config, setConfig] = useState<AiProviderConfig>(DEFAULT_AI_CONFIG);
  const [showSettings, setShowSettings] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    getAiConfig().then((loaded) => {
      setConfig(loaded);
      if (!loaded.endpoint && !loaded.apiKey) {
        setShowSettings(true);
      } else if (!existing) {
        void startGenerationWith(loaded);
      }
    });
    return () => abortRef.current?.abort();
  }, []);

  const applyStreamEvent = (event: StructuredStreamEvent) => {
    if (event.type === 'field_delta') {
      setPreview((prev) => {
        if (event.field === 'suggested_collection_name') {
          const next = prev.suggestedCollectionName + event.value;
          setEditedSuggestedName(next);
          return { ...prev, suggestedCollectionName: next };
        }
        if (event.field === 'summary') {
          return { ...prev, summary: prev.summary + event.value };
        }
        if (event.field === 'content_type') {
          return { ...prev, contentType: prev.contentType + event.value };
        }
        return prev;
      });
    } else if (event.type === 'field_complete') {
      setPreview((prev) => {
        if (event.field === 'suggested_collection_name' && typeof event.value === 'string') {
          setEditedSuggestedName(event.value);
          return { ...prev, suggestedCollectionName: event.value };
        }
        if (event.field === 'summary' && typeof event.value === 'string') {
          return { ...prev, summary: event.value };
        }
        if (event.field === 'content_type' && typeof event.value === 'string') {
          return { ...prev, contentType: event.value };
        }
        if (event.field === 'key_topics' && Array.isArray(event.value)) {
          return { ...prev, keyTopics: event.value.map(String) };
        }
        if (event.field === 'tags' && Array.isArray(event.value)) {
          return { ...prev, tags: event.value.map(String) };
        }
        if (
          event.field === 'confidence' &&
          typeof event.value === 'number' &&
          Number.isFinite(event.value) &&
          event.value >= 0 &&
          event.value <= 1
        ) {
          return { ...prev, confidence: event.value };
        }
        return prev;
      });
    }
  };

  const startGeneration = async () => startGenerationWith(config);

  const startGenerationWith = async (activeConfig: AiProviderConfig) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    await saveAiConfig(activeConfig);
    const adapter = createProviderAdapter(activeConfig);

    setValidated(null);
    setErrorMsg(null);
    setApplySuggestedName(false);
    setStatus('generating');

    try {
      const result = await generateCollectionSummary(session, adapter, {
        signal: controller.signal,
        onAttemptStart: (attempt, max) => {
          setAttemptInfo({ attempt, max });
          setPreview(EMPTY_PREVIEW);
          setEditedSuggestedName('');
          setStatus('generating');
        },
        onEvent: applyStreamEvent,
        onValidating: () => setStatus('validating'),
      });

      const finalSuggested = editedSuggestedName.trim() || result.suggestedCollectionName || '';
      setEditedSuggestedName(finalSuggested);
      setValidated({ ...result, suggestedCollectionName: finalSuggested });
      setStatus('completed');
    } catch (err) {
      if (err instanceof AiGenerationError && err.kind === 'cancelled') {
        setStatus(existing ? 'idle' : 'failed');
        setErrorMsg('Generation cancelled.');
        return;
      }
      setStatus('failed');
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate AI summary.');
    }
  };

  const canSave =
    (status === 'completed' && validated !== null) ||
    (status === 'idle' &&
      Boolean(existing) &&
      (applySuggestedName ||
        editedSuggestedName.trim() !== (existing?.suggestedCollectionName ?? '')));

  const handleSave = async () => {
    const base = status === 'completed' ? validated : status === 'idle' ? existing : null;
    if (!canSave || !base) return;
    setSaving(true);
    try {
      const trimmedSuggested = editedSuggestedName.trim() || base.suggestedCollectionName;
      const toSave: AiSummaryMetadata = {
        ...base,
        suggestedCollectionName: trimmedSuggested,
      };
      const approvedName = applySuggestedName && trimmedSuggested ? trimmedSuggested : undefined;
      await onSave(toSave, approvedName);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const isBusy = status === 'generating' || status === 'validating';

  return (
    <Modal title={`AI Summary — ${session.name}`} onClose={onClose}>
      <div className="ai-modal">
        <div className="ai-toolbar">
          <span className={`ai-status ai-status-${status}`}>
            {status === 'idle' && (existing ? 'Saved summary' : 'Ready to generate')}
            {status === 'generating' &&
              `Generating${attemptInfo ? ` (Attempt ${attemptInfo.attempt}/${attemptInfo.max})` : ''}…`}
            {status === 'validating' && 'Validating…'}
            {status === 'completed' && 'Completed & Validated'}
            {status === 'failed' && 'Failed'}
          </span>

          <div className="ai-toolbar-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowSettings((s) => !s)}
              disabled={isBusy}
            >
              <Settings2 size={14} /> Settings
            </button>

            {isBusy ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => abortRef.current?.abort()}
              >
                <X size={14} /> Cancel Generation
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={startGeneration}>
                {existing || status === 'completed' || status === 'failed' ? (
                  <>
                    <RefreshCw size={14} /> {status === 'failed' ? 'Retry' : 'Regenerate'}
                  </>
                ) : (
                  <>
                    <Sparkles size={14} /> Generate Summary
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {showSettings && (
          <div className="ai-settings">
            <label className="ai-field">
              <span>Gemini Model</span>
              <input
                className="input input-sm"
                value={config.model}
                placeholder="gemini-2.5-flash-lite"
                onChange={(e) => setConfig({ ...config, provider: 'gemini', model: e.target.value })}
              />
            </label>
            <label className="ai-field">
              <span>API Key</span>
              <input
                type="password"
                className="input input-sm"
                value={config.apiKey ?? ''}
                placeholder="Paste your Gemini API key"
                onChange={(e) => setConfig({ ...config, provider: 'gemini', apiKey: e.target.value })}
              />
            </label>
          </div>
        )}

        {errorMsg && (
          <div className="ai-error" role="alert">
            <AlertTriangle size={15} />
            <span>{errorMsg}</span>
          </div>
        )}

        {(preview.summary || preview.suggestedCollectionName || preview.keyTopics.length > 0 || isBusy) && (
          <div className="ai-preview">
            <div className="ai-field">
              <label htmlFor="ai-suggested-name">Suggested Collection Name</label>
              <input
                id="ai-suggested-name"
                className="input input-sm"
                maxLength={80}
                value={editedSuggestedName}
                disabled={isBusy}
                onChange={(e) => setEditedSuggestedName(e.target.value)}
                placeholder="Generating name…"
              />
              <label className="checkbox-row ai-apply-name">
                <input
                  type="checkbox"
                  checked={
                    applySuggestedName &&
                    editedSuggestedName.trim().toLowerCase() !== session.name.trim().toLowerCase()
                  }
                  disabled={
                    isBusy ||
                    !editedSuggestedName.trim() ||
                    editedSuggestedName.trim().toLowerCase() === session.name.trim().toLowerCase()
                  }
                  onChange={(e) => setApplySuggestedName(e.target.checked)}
                />
                <span>
                  {editedSuggestedName.trim().toLowerCase() === session.name.trim().toLowerCase()
                    ? 'Suggested name matches current collection name'
                    : (
                      <>
                        Update collection name to suggested name (current: <strong>{session.name}</strong>)
                      </>
                    )}
                </span>
              </label>
            </div>

            <div className="ai-field">
              <span className="ai-label">Summary</span>
              <p className="ai-summary-text">{preview.summary || '…'}</p>
            </div>

            <div className="ai-meta-row">
              <div>
                <span className="ai-label">Content Type</span>
                <div className="ai-chip">{preview.contentType || '…'}</div>
              </div>
              {preview.confidence !== null && (
                <div>
                  <span className="ai-label">Confidence</span>
                  <div className="ai-chip">{Math.round(preview.confidence * 100)}%</div>
                </div>
              )}
            </div>

            {preview.keyTopics.length > 0 && (
              <div className="ai-field">
                <span className="ai-label">Key Topics</span>
                <div className="ai-chips">
                  {preview.keyTopics.map((t, i) => (
                    <span key={`${t}-${i}`} className="ai-chip">
                      {t}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {preview.tags.length > 0 && (
              <div className="ai-field">
                <span className="ai-label">Tags</span>
                <div className="ai-chips">
                  {preview.tags.map((t, i) => (
                    <span key={`${t}-${i}`} className="ai-chip ai-chip-tag">
                      #{t}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canSave || saving}
            onClick={handleSave}
          >
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
