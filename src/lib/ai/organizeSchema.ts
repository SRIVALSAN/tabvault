import type { ValidationResult } from './schema';

export type SimilarityType = 'exact' | 'tracking_params' | 'near_duplicate' | 'semantic';

export interface TabGroupSuggestion {
  group_id: string;
  suggested_collection_name: string;
  description: string;
  category: string;
  tab_ids: number[];
  confidence: number;
  reasoning: string;
}

export interface DuplicateCandidate {
  tab_ids: number[];
  similarity_type: SimilarityType;
  explanation: string;
  confidence: number;
}

export interface TabOrganizationPayload {
  groups: TabGroupSuggestion[];
  ungrouped_tab_ids: number[];
  duplicate_candidates: DuplicateCandidate[];
  needs_user_input: boolean;
  clarification_questions: string[];
  analysis_summary: string;
}

const VALID_SIMILARITY_TYPES = new Set<SimilarityType>([
  'exact',
  'tracking_params',
  'near_duplicate',
  'semantic',
]);

export const TAB_ORGANIZATION_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'groups',
    'ungrouped_tab_ids',
    'duplicate_candidates',
    'needs_user_input',
    'clarification_questions',
    'analysis_summary',
  ],
  properties: {
    groups: {
      type: 'array',
      items: {
        type: 'object',
        required: [
          'group_id',
          'suggested_collection_name',
          'description',
          'category',
          'tab_ids',
          'confidence',
          'reasoning',
        ],
        properties: {
          group_id: { type: 'string', minLength: 1 },
          suggested_collection_name: { type: 'string', minLength: 1, maxLength: 80 },
          description: { type: 'string', minLength: 1, maxLength: 300 },
          category: { type: 'string', minLength: 1 },
          tab_ids: { type: 'array', items: { type: 'integer' } },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          reasoning: { type: 'string', minLength: 1 },
        },
      },
    },
    ungrouped_tab_ids: {
      type: 'array',
      items: { type: 'integer' },
    },
    duplicate_candidates: {
      type: 'array',
      items: {
        type: 'object',
        required: ['tab_ids', 'similarity_type', 'explanation', 'confidence'],
        properties: {
          tab_ids: { type: 'array', items: { type: 'integer' } },
          similarity_type: {
            type: 'string',
            enum: ['exact', 'tracking_params', 'near_duplicate', 'semantic'],
          },
          explanation: { type: 'string', minLength: 1 },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
        },
      },
    },
    needs_user_input: { type: 'boolean' },
    clarification_questions: {
      type: 'array',
      items: { type: 'string', minLength: 1 },
    },
    analysis_summary: { type: 'string', minLength: 1 },
  },
} as const;

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function isValidConfidence(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
}

/**
 * Validates a tab organization response against the schema and input tab IDs.
 */
export function validateTabOrganization(
  data: unknown,
  inputTabIds: number[],
): ValidationResult<TabOrganizationPayload> {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, errors: ['Response must be a JSON object.'] };
  }

  const obj = data as Record<string, unknown>;
  const errors: string[] = [];
  const inputSet = new Set(inputTabIds);
  const seenGroupIds = new Set<string>();
  const assignedTabIds = new Set<number>();

  // groups
  const groups: TabGroupSuggestion[] = [];
  if (!Array.isArray(obj.groups)) {
    errors.push('"groups" must be an array.');
  } else {
    for (let i = 0; i < obj.groups.length; i++) {
      const g = obj.groups[i] as Record<string, unknown> | null;
      if (!g || typeof g !== 'object' || Array.isArray(g)) {
        errors.push(`"groups[${i}]" must be an object.`);
        continue;
      }
      if (!isNonEmptyString(g.group_id)) errors.push(`"groups[${i}].group_id" must be a non-empty string.`);
      else if (seenGroupIds.has(g.group_id.trim())) {
        errors.push(`Duplicate group_id "${g.group_id}".`);
      } else {
        seenGroupIds.add(g.group_id.trim());
      }

      if (!isNonEmptyString(g.suggested_collection_name)) {
        errors.push(`"groups[${i}].suggested_collection_name" must be a non-empty string.`);
      }
      if (!isNonEmptyString(g.description)) {
        errors.push(`"groups[${i}].description" must be a non-empty string.`);
      }
      if (!isNonEmptyString(g.category)) {
        errors.push(`"groups[${i}].category" must be a non-empty string.`);
      }
      if (!isNonEmptyString(g.reasoning)) {
        errors.push(`"groups[${i}].reasoning" must be a non-empty string.`);
      }
      if (!isValidConfidence(g.confidence)) {
        errors.push(`"groups[${i}].confidence" must be a number between 0 and 1.`);
      }

      const tabIds: number[] = [];
      if (!Array.isArray(g.tab_ids) || g.tab_ids.length === 0) {
        errors.push(`"groups[${i}].tab_ids" must be a non-empty array of tab IDs.`);
      } else {
        for (const tid of g.tab_ids) {
          if (typeof tid !== 'number' || !Number.isInteger(tid)) {
            errors.push(`"groups[${i}].tab_ids" contains non-integer "${String(tid)}".`);
          } else if (!inputSet.has(tid)) {
            errors.push(`"groups[${i}].tab_ids" references unknown tab ID ${tid}.`);
          } else if (assignedTabIds.has(tid)) {
            errors.push(`Tab ID ${tid} is assigned to multiple groups.`);
          } else {
            assignedTabIds.add(tid);
            tabIds.push(tid);
          }
        }
      }

      groups.push({
        group_id: String(g.group_id ?? '').trim(),
        suggested_collection_name: String(g.suggested_collection_name ?? '').trim(),
        description: String(g.description ?? '').trim(),
        category: String(g.category ?? '').trim(),
        tab_ids: tabIds,
        confidence: typeof g.confidence === 'number' ? g.confidence : 0,
        reasoning: String(g.reasoning ?? '').trim(),
      });
    }
  }

  // ungrouped_tab_ids
  const ungrouped: number[] = [];
  if (!Array.isArray(obj.ungrouped_tab_ids)) {
    errors.push('"ungrouped_tab_ids" must be an array.');
  } else {
    for (const tid of obj.ungrouped_tab_ids) {
      if (typeof tid !== 'number' || !Number.isInteger(tid)) {
        errors.push(`"ungrouped_tab_ids" contains non-integer "${String(tid)}".`);
      } else if (!inputSet.has(tid)) {
        errors.push(`"ungrouped_tab_ids" references unknown tab ID ${tid}.`);
      } else if (assignedTabIds.has(tid)) {
        errors.push(`Tab ID ${tid} appears in both groups and ungrouped_tab_ids.`);
      } else {
        assignedTabIds.add(tid);
        ungrouped.push(tid);
      }
    }
  }

  // Ensure every input tab is accounted for
  for (const tid of inputTabIds) {
    if (!assignedTabIds.has(tid)) {
      errors.push(`Input tab ID ${tid} is missing from both groups and ungrouped_tab_ids.`);
    }
  }

  // duplicate_candidates
  const duplicates: DuplicateCandidate[] = [];
  if (!Array.isArray(obj.duplicate_candidates)) {
    errors.push('"duplicate_candidates" must be an array.');
  } else {
    for (let i = 0; i < obj.duplicate_candidates.length; i++) {
      const d = obj.duplicate_candidates[i] as Record<string, unknown> | null;
      if (!d || typeof d !== 'object' || Array.isArray(d)) {
        errors.push(`"duplicate_candidates[${i}]" must be an object.`);
        continue;
      }
      const tabIds: number[] = [];
      if (!Array.isArray(d.tab_ids) || d.tab_ids.length < 2) {
        errors.push(`"duplicate_candidates[${i}].tab_ids" must contain at least 2 tab IDs.`);
      } else {
        for (const tid of d.tab_ids) {
          if (typeof tid !== 'number' || !Number.isInteger(tid) || !inputSet.has(tid)) {
            errors.push(`"duplicate_candidates[${i}].tab_ids" has invalid tab ID ${String(tid)}.`);
          } else {
            tabIds.push(tid);
          }
        }
      }
      if (!isNonEmptyString(d.similarity_type) || !VALID_SIMILARITY_TYPES.has(d.similarity_type as SimilarityType)) {
        errors.push(`"duplicate_candidates[${i}].similarity_type" is invalid.`);
      }
      if (!isNonEmptyString(d.explanation)) {
        errors.push(`"duplicate_candidates[${i}].explanation" must be a non-empty string.`);
      }
      if (!isValidConfidence(d.confidence)) {
        errors.push(`"duplicate_candidates[${i}].confidence" must be a number between 0 and 1.`);
      }

      duplicates.push({
        tab_ids: tabIds,
        similarity_type: d.similarity_type as SimilarityType,
        explanation: String(d.explanation ?? '').trim(),
        confidence: typeof d.confidence === 'number' ? d.confidence : 0,
      });
    }
  }

  if (typeof obj.needs_user_input !== 'boolean') {
    errors.push('"needs_user_input" must be a boolean.');
  }

  const questions: string[] = [];
  if (!Array.isArray(obj.clarification_questions)) {
    errors.push('"clarification_questions" must be an array of strings.');
  } else {
    for (let i = 0; i < obj.clarification_questions.length; i++) {
      if (!isNonEmptyString(obj.clarification_questions[i])) {
        errors.push(`"clarification_questions[${i}]" must be a non-empty string.`);
      } else {
        questions.push(String(obj.clarification_questions[i]).trim());
      }
    }
  }

  if (!isNonEmptyString(obj.analysis_summary)) {
    errors.push('"analysis_summary" must be a non-empty string.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      groups,
      ungrouped_tab_ids: ungrouped,
      duplicate_candidates: duplicates,
      needs_user_input: obj.needs_user_input as boolean,
      clarification_questions: questions,
      analysis_summary: String(obj.analysis_summary).trim(),
    },
  };
}
