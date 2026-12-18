import { beforeEach, describe, expect, it } from 'vitest';
import {
  AI_SUMMARY_JSON_SCHEMA,
  validateAiSummary,
  type AiSummaryPayload,
} from '../schema';
import { IncrementalJsonStreamParser } from '../streamParser';
import { generateStructuredResponse } from '../service';
import type { LLMProviderAdapter, ProviderId } from '../types';
import {
  addSessionVerified,
  getSession,
  removeTabsFromSession,
  saveSessionAiSummary,
  STORAGE_KEY,
} from '../../storage';
import type { Session } from '../../types';

const VALID_PAYLOAD: AiSummaryPayload = {
  suggested_collection_name: 'Machine Learning Resources',
  summary: 'A collection covering machine learning concepts, algorithms and practical implementations.',
  key_topics: ['Machine Learning', 'Neural Networks', 'Model Evaluation'],
  tags: ['AI', 'ML', 'Technology'],
  content_type: 'Technical Learning',
  confidence: 0.94,
};

function makeMockAdapter(
  id: ProviderId,
  chunksPerAttempt: string[][],
): { adapter: LLMProviderAdapter; attempts: number } {
  const state: { adapter: LLMProviderAdapter; attempts: number } = {
    attempts: 0,
    adapter: {
      id,
      model: `${id}-test-model`,
      supportsStreaming: true,
      async *streamStructured() {
        const idx = state.attempts++;
        const chunks = chunksPerAttempt[idx] ?? chunksPerAttempt[chunksPerAttempt.length - 1];
        const parser = new IncrementalJsonStreamParser();
        for (const c of chunks) {
          for (const ev of parser.push(c)) {
            yield ev;
          }
        }
        yield parser.finish();
      },
    } satisfies LLMProviderAdapter,
  };
  return state;
}

describe('validateAiSummary', () => {
  it('accepts a valid payload', () => {
    const res = validateAiSummary(VALID_PAYLOAD);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.suggested_collection_name).toBe('Machine Learning Resources');
      expect(res.data.confidence).toBe(0.94);
    }
  });

  it('rejects missing fields, wrong types, and out-of-range values', () => {
    const res = validateAiSummary({
      suggested_collection_name: 'x'.repeat(81),
      summary: '',
      key_topics: Array.from({ length: 11 }, (_, i) => `topic-${i}`),
      tags: ['ok', 123],
      content_type: '',
      confidence: 1.5,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.length).toBeGreaterThanOrEqual(5);
    }
  });
});

describe('IncrementalJsonStreamParser', () => {
  it('handles chunks splitting keys, strings, arrays, and escaped characters', () => {
    const json = JSON.stringify({
      ...VALID_PAYLOAD,
      summary: 'Line 1\\n"Quoted" \\u0041',
    });
    // Split into tiny 3-character chunks
    const chunks: string[] = [];
    for (let i = 0; i < json.length; i += 3) {
      chunks.push(json.slice(i, i + 3));
    }

    const parser = new IncrementalJsonStreamParser();
    const events = chunks.flatMap((c) => parser.push(c));
    const final = parser.finish();

    expect(final.type).toBe('completed');
    const summaryComplete = events.find(
      (e) => e.type === 'field_complete' && e.field === 'summary',
    );
    expect(summaryComplete).toBeDefined();
    const confidenceComplete = events.find(
      (e) => e.type === 'field_complete' && e.field === 'confidence',
    );
    expect(confidenceComplete).toEqual({
      type: 'field_complete',
      field: 'confidence',
      value: 0.94,
    });
  });

  it('reports error on incomplete/interrupted stream', () => {
    const parser = new IncrementalJsonStreamParser();
    parser.push('{"suggested_collection_name":"Partial');
    const final = parser.finish();
    expect(final.type).toBe('error');
  });
});

describe('generateStructuredResponse retry & provider independence', () => {
  it('succeeds on first attempt when valid', async () => {
    const mock = makeMockAdapter('gemini', [[JSON.stringify(VALID_PAYLOAD)]]);
    const res = await generateStructuredResponse({
      adapter: mock.adapter,
      prompt: 'test',
      schema: AI_SUMMARY_JSON_SCHEMA,
      validator: validateAiSummary,
      maxAttempts: 3,
    });
    expect(res).toEqual(VALID_PAYLOAD);
    expect(mock.attempts).toBe(1);
  });

  it('retries up to 3 attempts when invalid JSON or schema errors occur, then succeeds', async () => {
    const invalidJson = '{"suggested_collection_name": "Bad"';
    const invalidSchema = JSON.stringify({ ...VALID_PAYLOAD, confidence: 2.0 });
    const valid = JSON.stringify(VALID_PAYLOAD);

    const mock = makeMockAdapter('openai', [[invalidJson], [invalidSchema], [valid]]);
    const attemptStarts: number[] = [];

    const res = await generateStructuredResponse({
      adapter: mock.adapter,
      prompt: 'test',
      schema: AI_SUMMARY_JSON_SCHEMA,
      validator: validateAiSummary,
      maxAttempts: 3,
      onAttemptStart: (a) => attemptStarts.push(a),
    });

    expect(res).toEqual(VALID_PAYLOAD);
    expect(mock.attempts).toBe(3);
    expect(attemptStarts).toEqual([1, 2, 3]);
  });

  it('fails after exactly 3 attempts when all attempts are invalid', async () => {
    const bad = JSON.stringify({ ...VALID_PAYLOAD, confidence: -1 });
    const mock = makeMockAdapter('claude', [[bad], [bad], [bad], [JSON.stringify(VALID_PAYLOAD)]]);

    await expect(
      generateStructuredResponse({
        adapter: mock.adapter,
        prompt: 'test',
        schema: AI_SUMMARY_JSON_SCHEMA,
        validator: validateAiSummary,
        maxAttempts: 3,
      }),
    ).rejects.toThrow(/Schema validation failed/);

    expect(mock.attempts).toBe(3);
  });
});

describe('Collection names & chrome.storage.local persistence', () => {
  beforeEach(() => {
    const store: Record<string, unknown> = {};
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          async get(key: string) {
            return { [key]: store[key] };
          },
          async set(obj: Record<string, unknown>) {
            Object.assign(store, obj);
          },
          async getBytesInUse() {
            return JSON.stringify(store[STORAGE_KEY] ?? {}).length;
          },
        },
        onChanged: {
          addListener() {},
          removeListener() {},
        },
      },
    };
  });

  it('preserves approved collection name unless explicitly accepted, and marks stale on tab removal', async () => {
    const session: Session = {
      id: 's1',
      name: 'My Approved Name',
      createdAt: 1000,
      updatedAt: 1000,
      source: 'all',
      tabs: [
        { id: 't1', title: 'Docs', url: 'https://example.com/docs', index: 0, pinned: false },
        { id: 't2', title: 'Blog', url: 'https://example.com/blog', index: 1, pinned: false },
      ],
    };

    await addSessionVerified(session);

    await saveSessionAiSummary('s1', {
      suggestedCollectionName: 'AI Suggested Name',
      summary: VALID_PAYLOAD.summary,
      keyTopics: VALID_PAYLOAD.key_topics,
      tags: VALID_PAYLOAD.tags,
      contentType: VALID_PAYLOAD.content_type,
      confidence: VALID_PAYLOAD.confidence,
      generatedAt: new Date().toISOString(),
      model: 'gemini-2.5-flash-lite',
      schemaVersion: '1.0.0',
    });

    let stored = await getSession('s1');
    expect(stored?.name).toBe('My Approved Name');
    expect(stored?.aiSummary?.suggestedCollectionName).toBe('AI Suggested Name');
    expect(stored?.aiSummary?.stale).toBe(false);

    // Modifying tabs marks summary stale without changing approved name
    await removeTabsFromSession('s1', ['t2']);
    stored = await getSession('s1');
    expect(stored?.aiSummary?.stale).toBe(true);
    expect(stored?.name).toBe('My Approved Name');

    // Explicit acceptance updates approved name
    await saveSessionAiSummary('s1', stored!.aiSummary!, 'User Accepted Name');
    stored = await getSession('s1');
    expect(stored?.name).toBe('User Accepted Name');
    expect(stored?.aiSummary?.stale).toBe(false);
  });
});
