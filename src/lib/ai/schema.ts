export const AI_SUMMARY_SCHEMA_VERSION = '1.0.0';

export interface AiSummaryPayload {
  suggested_collection_name: string;
  summary: string;
  key_topics: string[];
  tags: string[];
  content_type: string;
  confidence: number;
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

export const AI_SUMMARY_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'suggested_collection_name',
    'summary',
    'key_topics',
    'tags',
    'content_type',
    'confidence',
  ],
  properties: {
    suggested_collection_name: {
      type: 'string',
      minLength: 1,
      maxLength: 80,
      description: 'Concise, descriptive name for the tab collection.',
    },
    summary: {
      type: 'string',
      minLength: 1,
      maxLength: 500,
      description: 'Clear summary of what the collection covers.',
    },
    key_topics: {
      type: 'array',
      maxItems: 10,
      items: { type: 'string', minLength: 1 },
      description: 'Up to 10 key topics covered in the collection.',
    },
    tags: {
      type: 'array',
      maxItems: 10,
      items: { type: 'string', minLength: 1 },
      description: 'Up to 10 short categorization tags.',
    },
    content_type: {
      type: 'string',
      minLength: 1,
      description: 'Primary category or content type of the collection.',
    },
    confidence: {
      type: 'number',
      minimum: 0,
      maximum: 1,
      description: 'Confidence score between 0 and 1.',
    },
  },
} as const;

function validateStringField(
  obj: Record<string, unknown>,
  field: string,
  errors: string[],
  maxLength?: number,
): string {
  const val = obj[field];
  if (typeof val !== 'string') {
    errors.push(`"${field}" must be a string.`);
    return '';
  }
  const trimmed = val.trim();
  if (!trimmed) {
    errors.push(`"${field}" must be a non-empty string.`);
    return '';
  }
  if (maxLength !== undefined && trimmed.length > maxLength) {
    errors.push(`"${field}" must be at most ${maxLength} characters (got ${trimmed.length}).`);
  }
  return trimmed;
}

function validateStringArrayField(
  obj: Record<string, unknown>,
  field: string,
  errors: string[],
  maxItems: number,
): string[] {
  const val = obj[field];
  if (!Array.isArray(val)) {
    errors.push(`"${field}" must be an array of strings.`);
    return [];
  }
  if (val.length > maxItems) {
    errors.push(`"${field}" must contain at most ${maxItems} items (got ${val.length}).`);
  }
  const out: string[] = [];
  for (let i = 0; i < val.length; i++) {
    if (typeof val[i] !== 'string' || !val[i].trim()) {
      errors.push(`"${field}[${i}]" must be a non-empty string.`);
    } else {
      out.push(val[i].trim());
    }
  }
  return out;
}

/**
 * Provider-independent validator for structured AI summary responses.
 */
export function validateAiSummary(data: unknown): ValidationResult<AiSummaryPayload> {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, errors: ['Response must be a JSON object.'] };
  }

  const obj = data as Record<string, unknown>;
  const errors: string[] = [];

  const suggested_collection_name = validateStringField(obj, 'suggested_collection_name', errors, 80);
  const summary = validateStringField(obj, 'summary', errors, 500);
  const key_topics = validateStringArrayField(obj, 'key_topics', errors, 10);
  const tags = validateStringArrayField(obj, 'tags', errors, 10);
  const content_type = validateStringField(obj, 'content_type', errors);

  const rawConfidence = obj.confidence;
  let confidence = 0;
  if (typeof rawConfidence !== 'number' || !Number.isFinite(rawConfidence)) {
    errors.push('"confidence" must be a finite number.');
  } else if (rawConfidence < 0 || rawConfidence > 1) {
    errors.push(`"confidence" must be between 0 and 1 (got ${rawConfidence}).`);
  } else {
    confidence = rawConfidence;
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      suggested_collection_name,
      summary,
      key_topics,
      tags,
      content_type,
      confidence,
    },
  };
}
