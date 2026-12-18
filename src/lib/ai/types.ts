import type { StructuredStreamEvent } from './streamParser';

export type ProviderId = 'proxy' | 'gemini' | 'openai' | 'claude';

export interface AiProviderConfig {
  provider: ProviderId;
  model: string;
  /** Secure backend proxy URL (recommended) or custom API base URL. */
  endpoint?: string;
  /** Optional user-supplied key stored locally; never bundled in extension code. */
  apiKey?: string;
}

export type AiErrorKind =
  | 'network'
  | 'auth'
  | 'json_parse'
  | 'validation'
  | 'cancelled'
  | 'provider';

export class AiGenerationError extends Error {
  readonly kind: AiErrorKind;
  readonly details?: string[];

  constructor(kind: AiErrorKind, message: string, details?: string[]) {
    super(message);
    this.name = 'AiGenerationError';
    this.kind = kind;
    this.details = details;
  }
}

export interface StreamStructuredParams {
  prompt: string;
  schema: object;
  signal?: AbortSignal;
}

export interface LLMProviderAdapter {
  readonly id: ProviderId;
  readonly model: string;
  readonly supportsStreaming: boolean;
  streamStructured(params: StreamStructuredParams): AsyncIterable<StructuredStreamEvent>;
}
