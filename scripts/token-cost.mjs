// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Reports how much context the tool definitions cost a model, from tool-surface.json.
// Without ANTHROPIC_API_KEY it prints an estimate (about 4 characters per token for JSON).
// With a key in the environment it asks the token-counting endpoint for an exact number.
// The key is never printed.

import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const surface = JSON.parse(readFileSync(new URL('tool-surface.json', root), 'utf8'));
const asSent = surface.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
const estimate = (s) => Math.ceil(s.length / 4);

const total = estimate(JSON.stringify(asSent)) + estimate(surface.instructions);
const readTools = surface.tools.filter((t) => t.annotations?.readOnlyHint && !t.name.endsWith('_preview'));
const readOnly = estimate(JSON.stringify(asSent.filter((t) => readTools.some((r) => r.name === t.name))));

console.log(`Tools: ${surface.tools.length} (${readTools.length} in read-only mode)`);
console.log(`Estimated tokens, all tools + instructions: ~${total}`);
console.log(`Estimated tokens, read-only tool set: ~${readOnly}`);
const rows = asSent.map((t) => [t.name, estimate(JSON.stringify(t))]).sort((a, b) => b[1] - a[1]);
for (const [name, n] of rows) console.log(`  ${String(n).padStart(5)}  ${name}`);

if (process.env.ANTHROPIC_API_KEY && process.argv.includes('--exact')) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic();
  const model = process.env.EVAL_MODEL || 'claude-sonnet-5-5';
  const withTools = await client.messages.countTokens({ model, system: surface.instructions, tools: asSent, messages: [{ role: 'user', content: 'hi' }] });
  const bare = await client.messages.countTokens({ model, messages: [{ role: 'user', content: 'hi' }] });
  console.log(`Exact (${model}): ${withTools.input_tokens - bare.input_tokens} tokens for tools + instructions`);
}
