import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function loadEnvKey(key) {
  const content = readFileSync(resolve(process.cwd(), '.env'), 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    if (trimmed.slice(0, eqIdx).trim() !== key) continue;
    return trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
  }
  return '';
}

const TASKS = [
  {
    name: 'Summary: ML Collection',
    prompt:
      'Return ONLY JSON with keys suggested_collection_name, summary, key_topics (array), tags (array), content_type, confidence (0-1) for tabs: [1] "Attention Is All You Need" (arxiv.org), [2] "PyTorch Tutorials" (pytorch.org).',
  },
  {
    name: 'Summary: Travel & Docs',
    prompt:
      'Return ONLY JSON with keys suggested_collection_name, summary, key_topics (array), tags (array), content_type, confidence (0-1) for tabs: [1] "Tokyo Rail Pass" (jreast.co.jp), [2] "Kyoto Hotel Booking" (booking.com).',
  },
  {
    name: 'Organize: Mixed Open Tabs',
    prompt:
      'Return ONLY JSON with keys groups (array of {group_id, suggested_collection_name, description, category, tab_ids, confidence, reasoning}), ungrouped_tab_ids, duplicate_candidates, needs_user_input, clarification_questions, analysis_summary for tabs: [101] "React Docs" (react.dev), [102] "Vite Guide" (vitejs.dev), [103] "Running Shoes" (nike.com).',
  },
];

const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite-preview'];

async function runModel(apiKey, model) {
  let success = 0;
  let validJson = 0;
  let totalMs = 0;
  let promptTokens = 0;
  let outputTokens = 0;

  for (const task of TASKS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const t0 = performance.now();
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: task.prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
        }),
      });
      const ms = performance.now() - t0;
      totalMs += ms;

      if (!res.ok) continue;
      const data = await res.json();
      const usage = data?.usageMetadata;
      if (usage) {
        promptTokens += usage.promptTokenCount ?? 0;
        outputTokens += usage.candidatesTokenCount ?? 0;
      }
      const parts = data?.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((p) => !p.thought && typeof p.text === 'string')
        .map((p) => p.text)
        .join('');
      if (!text) continue;
      JSON.parse(text);
      validJson++;
      success++;
    } catch {
      totalMs += performance.now() - t0;
    }
  }

  return {
    model,
    total: TASKS.length,
    success,
    validJson,
    avgLatencyMs: Math.round(totalMs / TASKS.length),
    promptTokens,
    outputTokens,
  };
}

const apiKey = loadEnvKey('GEMINI_API_KEY');
const results = [];
for (const m of MODELS) {
  results.push(await runModel(apiKey, m));
}
console.log(JSON.stringify(results, null, 2));
