import { IncrementalJsonStreamParser, type StructuredStreamEvent } from '../streamParser';
import { AiGenerationError, type AiProviderConfig, type LLMProviderAdapter, type StreamStructuredParams } from '../types';
import { readSseDataLines } from './sse';

async function fetchOrThrow(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new AiGenerationError('cancelled', 'Generation was cancelled.');
    }
    throw new AiGenerationError(
      'network',
      err instanceof Error ? `Network error: ${err.message}` : 'Network request failed.',
    );
  }

  if (res.status === 401 || res.status === 403) {
    throw new AiGenerationError('auth', `Authentication failed (HTTP ${res.status}). Check your API credentials.`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new AiGenerationError(
      'provider',
      `Provider returned HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`,
    );
  }
  return res;
}

async function* streamWithParser(
  body: ReadableStream<Uint8Array>,
  extractDelta: (sseJson: unknown) => string,
  signal?: AbortSignal,
): AsyncIterable<StructuredStreamEvent> {
  const parser = new IncrementalJsonStreamParser();
  try {
    for await (const line of readSseDataLines(body, signal)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      const delta = extractDelta(parsed);
      if (!delta) continue;
      for (const ev of parser.push(delta)) {
        yield ev;
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new AiGenerationError('cancelled', 'Generation was cancelled.');
    }
    if (err instanceof AiGenerationError) throw err;
    throw new AiGenerationError(
      'network',
      err instanceof Error ? `Stream interrupted: ${err.message}` : 'Stream interrupted.',
    );
  }
  yield parser.finish();
}

function stripAdditionalProperties(schema: object): object {
  const { additionalProperties: _, ...rest } = schema as Record<string, unknown>;
  return rest;
}

export function createGeminiAdapter(config: AiProviderConfig): LLMProviderAdapter {
  const model = config.model || 'gemini-2.5-flash-lite';
  const baseUrl = (config.endpoint || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');

  return {
    id: 'gemini',
    model,
    supportsStreaming: true,
    async *streamStructured({ prompt, schema, signal }: StreamStructuredParams) {
      if (!config.apiKey) {
        throw new AiGenerationError('auth', 'Gemini API key is not configured.');
      }
      const url = `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(config.apiKey)}`;
      const res = await fetchOrThrow(url, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: stripAdditionalProperties(schema),
            temperature: 0.2,
          },
        }),
      });
      if (!res.body) throw new AiGenerationError('provider', 'Gemini response had no body.');
      yield* streamWithParser(
        res.body,
        (json) => {
          const obj = json as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string; thought?: boolean }> };
            }>;
          };
          const parts = obj.candidates?.[0]?.content?.parts ?? [];
          return parts
            .filter((p) => !p.thought && typeof p.text === 'string')
            .map((p) => p.text)
            .join('');
        },
        signal,
      );
    },
  };
}

export function createOpenAiAdapter(config: AiProviderConfig): LLMProviderAdapter {
  const model = config.model || 'gpt-4o-mini';
  const baseUrl = (config.endpoint || 'https://api.openai.com').replace(/\/$/, '');

  return {
    id: 'openai',
    model,
    supportsStreaming: true,
    async *streamStructured({ prompt, schema, signal }: StreamStructuredParams) {
      if (!config.apiKey) {
        throw new AiGenerationError('auth', 'OpenAI API key is not configured.');
      }
      const res = await fetchOrThrow(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model,
          stream: true,
          temperature: 0.2,
          messages: [{ role: 'user', content: prompt }],
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'tabvault_collection_summary',
              strict: true,
              schema,
            },
          },
        }),
      });
      if (!res.body) throw new AiGenerationError('provider', 'OpenAI response had no body.');
      yield* streamWithParser(
        res.body,
        (json) => {
          const obj = json as { choices?: Array<{ delta?: { content?: string } }> };
          return obj.choices?.[0]?.delta?.content ?? '';
        },
        signal,
      );
    },
  };
}

export function createClaudeAdapter(config: AiProviderConfig): LLMProviderAdapter {
  const model = config.model || 'claude-3-5-haiku-latest';
  const baseUrl = (config.endpoint || 'https://api.anthropic.com').replace(/\/$/, '');

  return {
    id: 'claude',
    model,
    supportsStreaming: true,
    async *streamStructured({ prompt, schema, signal }: StreamStructuredParams) {
      if (!config.apiKey) {
        throw new AiGenerationError('auth', 'Claude API key is not configured.');
      }
      const res = await fetchOrThrow(`${baseUrl}/v1/messages`, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': config.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 1024,
          stream: true,
          system: `Respond with valid JSON only, matching this JSON Schema:\n${JSON.stringify(schema)}`,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!res.body) throw new AiGenerationError('provider', 'Claude response had no body.');
      yield* streamWithParser(
        res.body,
        (json) => {
          const obj = json as { type?: string; delta?: { type?: string; text?: string } };
          if (obj.type === 'content_block_delta' && obj.delta?.type === 'text_delta') {
            return obj.delta.text ?? '';
          }
          return '';
        },
        signal,
      );
    },
  };
}

export function createProxyAdapter(config: AiProviderConfig): LLMProviderAdapter {
  const model = config.model || 'default';
  const endpoint = config.endpoint?.trim() || '';

  return {
    id: 'proxy',
    model,
    supportsStreaming: true,
    async *streamStructured({ prompt, schema, signal }: StreamStructuredParams) {
      if (!endpoint) {
        throw new AiGenerationError('auth', 'Backend proxy endpoint URL is not configured.');
      }
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

      const res = await fetchOrThrow(endpoint, {
        method: 'POST',
        signal,
        headers,
        body: JSON.stringify({ prompt, schema, model, stream: true }),
      });

      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('text/event-stream') && res.body) {
        yield* streamWithParser(
          res.body,
          (json) => {
            const obj = json as { delta?: string; text?: string };
            return obj.delta ?? obj.text ?? '';
          },
          signal,
        );
        return;
      }

      // Non-streaming JSON fallback
      const rawText = await res.text();
      const parser = new IncrementalJsonStreamParser();
      for (const ev of parser.push(rawText)) {
        yield ev;
      }
      yield parser.finish();
    },
  };
}

export function createProviderAdapter(config: AiProviderConfig): LLMProviderAdapter {
  switch (config.provider) {
    case 'gemini':
      return createGeminiAdapter(config);
    case 'openai':
      return createOpenAiAdapter(config);
    case 'claude':
      return createClaudeAdapter(config);
    case 'proxy':
    default:
      return createProxyAdapter(config);
  }
}
