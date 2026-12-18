import type { AiSummaryMetadata, Session } from '../types';
import { hostnameOf } from '../util';
import {
  AI_SUMMARY_JSON_SCHEMA,
  AI_SUMMARY_SCHEMA_VERSION,
  validateAiSummary,
  type ValidationResult,
} from './schema';
import type { StructuredStreamEvent } from './streamParser';
import { AiGenerationError, type AiProviderConfig, type LLMProviderAdapter } from './types';

export const AI_CONFIG_STORAGE_KEY = 'tabvault:aiConfig';

export const DEFAULT_AI_CONFIG: AiProviderConfig = {
  provider: 'gemini',
  model: 'gemini-2.5-flash-lite',
  apiKey: '',
};

export async function getAiConfig(): Promise<AiProviderConfig> {
  try {
    const raw = await chrome.storage.local.get(AI_CONFIG_STORAGE_KEY);
    const saved = raw[AI_CONFIG_STORAGE_KEY] as Partial<AiProviderConfig> | undefined;
    return { ...DEFAULT_AI_CONFIG, ...saved };
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

export async function saveAiConfig(config: AiProviderConfig): Promise<void> {
  await chrome.storage.local.set({ [AI_CONFIG_STORAGE_KEY]: config });
}

/**
 * Builds a prompt containing only the selected collection's saved tab metadata.
 * Never includes unrelated browsing history or other collections.
 */
export function buildCollectionPrompt(session: Session): string {
  const seenUrls = new Set<string>();
  const lines: string[] = [];

  for (const tab of session.tabs) {
    const url = (tab.url || '').trim();
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    const title = (tab.title || 'Untitled page').trim();
    const domain = hostnameOf(url) || 'unknown';
    lines.push(`- Title: ${title} | Domain: ${domain} | URL: ${url}`);
  }

  const tabBlock = lines.length > 0 ? lines.join('\n') : '(No saved tabs in this collection)';

  return [
    'Analyze this saved browser tab collection and return a JSON object matching the required schema.',
    `Current collection name: "${session.name}"`,
    `Tab count: ${session.tabs.length}`,
    'Tabs:',
    tabBlock,
    '',
    'Requirements:',
    '- Return ONLY valid JSON matching the schema.',
    '- suggested_collection_name: concise, descriptive, max 80 chars.',
    '- summary: clear 1-2 sentence summary, max 500 chars.',
    '- key_topics: up to 10 concise topic strings.',
    '- tags: up to 10 short tag strings.',
    '- content_type: primary category string (e.g. "Technical Learning", "Research", "Shopping").',
    '- confidence: number between 0 and 1.',
  ].join('\n');
}

export interface GenerateStructuredOptions<T> {
  adapter: LLMProviderAdapter;
  prompt: string;
  schema: object;
  validator: (data: unknown) => ValidationResult<T>;
  maxAttempts?: number;
  signal?: AbortSignal;
  onAttemptStart?: (attempt: number, maxAttempts: number) => void;
  onEvent?: (event: StructuredStreamEvent) => void;
  onValidating?: () => void;
}

/**
 * Provider-independent structured generation with streaming and up to `maxAttempts` (default 3)
 * total attempts. Invalid JSON or schema failures feed exact errors back to the LLM on retry.
 */
export async function generateStructuredResponse<T>(
  options: GenerateStructuredOptions<T>,
): Promise<T> {
  const {
    adapter,
    prompt,
    schema,
    validator,
    maxAttempts = 3,
    signal,
    onAttemptStart,
    onEvent,
    onValidating,
  } = options;

  let currentPrompt = prompt;
  let lastError: AiGenerationError | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new AiGenerationError('cancelled', 'Generation was cancelled.');
    }

    onAttemptStart?.(attempt, maxAttempts);

    let rawResponse = '';
    let streamError: string | null = null;

    try {
      for await (const event of adapter.streamStructured({ prompt: currentPrompt, schema, signal })) {
        if (signal?.aborted) {
          throw new AiGenerationError('cancelled', 'Generation was cancelled.');
        }
        onEvent?.(event);
        if (event.type === 'completed') {
          rawResponse = event.rawResponse;
        } else if (event.type === 'error') {
          streamError = event.message;
        }
      }
    } catch (err) {
      if (err instanceof AiGenerationError) {
        if (err.kind === 'cancelled' || err.kind === 'auth') throw err;
        lastError = err;
        if (attempt < maxAttempts) continue;
        throw err;
      }
      throw new AiGenerationError(
        'network',
        err instanceof Error ? err.message : 'Unexpected streaming error.',
      );
    }

    if (streamError && !rawResponse) {
      lastError = new AiGenerationError('json_parse', streamError);
      if (attempt < maxAttempts) {
        currentPrompt = buildRetryPrompt(prompt, schema, rawResponse, [streamError]);
        continue;
      }
      throw lastError;
    }

    onValidating?.();

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawResponse);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Malformed JSON.';
      lastError = new AiGenerationError('json_parse', `Invalid JSON response: ${msg}`);
      if (attempt < maxAttempts) {
        currentPrompt = buildRetryPrompt(prompt, schema, rawResponse, [lastError.message]);
        continue;
      }
      throw lastError;
    }

    const validation = validator(parsed);
    if (validation.ok) {
      return validation.data;
    }

    lastError = new AiGenerationError(
      'validation',
      `Schema validation failed: ${validation.errors.join(' ')}`,
      validation.errors,
    );
    if (attempt < maxAttempts) {
      currentPrompt = buildRetryPrompt(prompt, schema, rawResponse, validation.errors);
      continue;
    }
    throw lastError;
  }

  throw lastError ?? new AiGenerationError('provider', 'Failed to generate a valid response.');
}

function buildRetryPrompt(
  originalPrompt: string,
  schema: object,
  invalidResponse: string,
  errors: string[],
): string {
  return [
    originalPrompt,
    '',
    'Your previous response was invalid and must be corrected.',
    `Errors:\n- ${errors.join('\n- ')}`,
    `Previous invalid response:\n${invalidResponse || '(empty)'}`,
    `Required JSON Schema:\n${JSON.stringify(schema)}`,
    'Return ONLY a valid JSON object that satisfies every schema constraint.',
  ].join('\n');
}

export interface GenerateCollectionSummaryCallbacks {
  signal?: AbortSignal;
  onAttemptStart?: (attempt: number, maxAttempts: number) => void;
  onEvent?: (event: StructuredStreamEvent) => void;
  onValidating?: () => void;
}

export async function generateCollectionSummary(
  session: Session,
  adapter: LLMProviderAdapter,
  callbacks: GenerateCollectionSummaryCallbacks = {},
): Promise<AiSummaryMetadata> {
  const prompt = buildCollectionPrompt(session);
  const payload = await generateStructuredResponse({
    adapter,
    prompt,
    schema: AI_SUMMARY_JSON_SCHEMA,
    validator: validateAiSummary,
    maxAttempts: 3,
    ...callbacks,
  });

  return {
    suggestedCollectionName: payload.suggested_collection_name,
    summary: payload.summary,
    keyTopics: payload.key_topics,
    tags: payload.tags,
    contentType: payload.content_type,
    confidence: payload.confidence,
    generatedAt: new Date().toISOString(),
    model: adapter.model,
    schemaVersion: AI_SUMMARY_SCHEMA_VERSION,
    stale: false,
  };
}
