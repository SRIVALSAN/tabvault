import { hostnameOf } from '../util';
import {
  TAB_ORGANIZATION_JSON_SCHEMA,
  validateTabOrganization,
  type TabOrganizationPayload,
} from './organizeSchema';
import { generateStructuredResponse, type GenerateCollectionSummaryCallbacks } from './service';
import type { LLMProviderAdapter } from './types';

export interface OrganizableTab {
  tabId: number;
  title: string;
  url: string;
  domain: string;
}

export function toOrganizableTabs(
  tabs: Array<{ id?: number; title?: string; url?: string; pendingUrl?: string }>,
): OrganizableTab[] {
  const out: OrganizableTab[] = [];
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    const url = (t.url || t.pendingUrl || '').trim();
    if (!url) continue;
    out.push({
      tabId: typeof t.id === 'number' ? t.id : i + 1,
      title: (t.title || url).trim(),
      url,
      domain: hostnameOf(url) || 'unknown',
    });
  }
  return out;
}

export function buildOrganizationPrompt(
  tabs: OrganizableTab[],
  existingCollectionNames: string[] = [],
  clarification?: { previousSummary: string; userAnswer: string },
): string {
  const tabLines = tabs.map(
    (t) => `- [tab_id=${t.tabId}] Title: ${t.title} | Domain: ${t.domain} | URL: ${t.url}`,
  );

  const parts = [
    'Analyze the following browser tabs and organize them into meaningful collections.',
    'Rules:',
    '- Group by shared topic, project, objective, or contextual relationship—NOT merely by domain.',
    '- Generate concise, meaningful collection names (2-5 words), short descriptions, and categories.',
    '- Identify duplicate or near-duplicate tabs in duplicate_candidates (exact, tracking_params, near_duplicate, semantic).',
    '- Every input tab_id must appear either in exactly one group.tab_ids OR in ungrouped_tab_ids.',
    '- If you cannot confidently group some tabs (e.g. ambiguous project vs personal, insufficient title), DO NOT force them into a group: put them in ungrouped_tab_ids, set needs_user_input=true, and ask clear clarification_questions.',
    '',
    existingCollectionNames.length > 0
      ? `Existing saved collections: ${existingCollectionNames.join(', ')}`
      : '',
    `Input tabs (${tabs.length}):`,
    ...tabLines,
  ].filter(Boolean);

  if (clarification) {
    parts.push(
      '',
      'User clarification provided:',
      `Previous analysis: ${clarification.previousSummary}`,
      `User answer: ${clarification.userAnswer}`,
      'Update the organization proposal incorporating this clarification.',
    );
  }

  return parts.join('\n');
}

export interface OrganizeTabsOptions extends GenerateCollectionSummaryCallbacks {
  existingCollectionNames?: string[];
  clarification?: { previousSummary: string; userAnswer: string };
}

export async function generateTabOrganization(
  tabs: OrganizableTab[],
  adapter: LLMProviderAdapter,
  options: OrganizeTabsOptions = {},
): Promise<TabOrganizationPayload> {
  const { existingCollectionNames, clarification, ...callbacks } = options;
  const inputTabIds = tabs.map((t) => t.tabId);
  const prompt = buildOrganizationPrompt(tabs, existingCollectionNames, clarification);

  return generateStructuredResponse({
    adapter,
    prompt,
    schema: TAB_ORGANIZATION_JSON_SCHEMA,
    validator: (data) => validateTabOrganization(data, inputTabIds),
    maxAttempts: 3,
    ...callbacks,
  });
}
