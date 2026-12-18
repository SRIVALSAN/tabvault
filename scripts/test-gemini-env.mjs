import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function loadEnvKey(key) {
  const envPath = resolve(process.cwd(), '.env');
  const content = readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const k = trimmed.slice(0, eqIdx).trim();
    if (k !== key) continue;
    return trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
  }
  return '';
}

test('Gemini API is accessible with GEMINI_API_KEY from .env', async () => {
  const apiKey = loadEnvKey('GEMINI_API_KEY');
  assert.ok(apiKey, 'GEMINI_API_KEY must be set in .env');

  const model = 'gemini-2.5-flash-lite';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Reply with OK' }] }],
    }),
  });

  const body = await res.text();
  assert.equal(res.ok, true, `Expected HTTP 200, got ${res.status}: ${body.slice(0, 300)}`);
  const json = JSON.parse(body);
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  assert.ok(text.length > 0, 'Expected non-empty response text from Gemini');
});
