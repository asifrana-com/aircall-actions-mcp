// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Live smoke test. Spawns the built server over stdio with your real Aircall credentials,
// runs every read tool and every preview, and commits (calls, texts, tags, notes) ONLY when
// SMOKE_COMMIT=1. See docs/testing-live.md before running it against a real account.
//
//   npm run smoke                  # real account, previews only
//   SMOKE_COMMIT=1 npm run smoke   # real account, also commits (contacts SMOKE_TO)
//   npm run smoke -- --mock        # against the local mock, commits included
//
// Credentials are read from the environment and never printed.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { MOCK_API_ID, MOCK_API_TOKEN } from '../mock/fixtures.js';
import { startMockServer } from '../mock/serve.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const useMock = process.argv.includes('--mock');
let stopMock: (() => void) | undefined;

const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined && (k.startsWith('AIRCALL_') || k === 'PATH' || k === 'HOME')) env[k] = v;

if (useMock) {
  const { server, url } = await startMockServer(0);
  stopMock = () => server.close();
  Object.assign(env, {
    AIRCALL_BASE_URL: url,
    AIRCALL_API_ID: MOCK_API_ID,
    AIRCALL_API_TOKEN: MOCK_API_TOKEN,
    AIRCALL_DEFAULT_NUMBER_ID: '1001',
    AIRCALL_DEFAULT_USER_ID: '2001',
  });
  process.env.SMOKE_TO ??= '+14155550142';
  process.env.SMOKE_CALL_ID ??= '6001';
  process.env.SMOKE_TAG ??= 'Callback done';
  process.env.SMOKE_WHATSAPP_NUMBER_ID ??= '1003';
  process.env.SMOKE_WHATSAPP_TO ??= '+442079460321';
  process.env.SMOKE_COMMIT ??= '1';
} else if (!env.AIRCALL_ACCESS_TOKEN && !(env.AIRCALL_API_ID && env.AIRCALL_API_TOKEN)) {
  console.error('Set AIRCALL_API_ID and AIRCALL_API_TOKEN (or AIRCALL_ACCESS_TOKEN), or run with --mock.');
  process.exit(2);
}

const commit = process.env.SMOKE_COMMIT === '1';
const to = process.env.SMOKE_TO;
const callId = process.env.SMOKE_CALL_ID ? Number(process.env.SMOKE_CALL_ID) : undefined;
const waNumber = process.env.SMOKE_WHATSAPP_NUMBER_ID ? Number(process.env.SMOKE_WHATSAPP_NUMBER_ID) : undefined;
const waTo = process.env.SMOKE_WHATSAPP_TO ?? to;
const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');

const client = new Client({ name: 'smoke', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, 'dist', 'index.js')],
    env: { ...env, AIRCALL_ENABLE_WRITES: 'true', LOG_LEVEL: 'warn' },
    stderr: 'inherit',
  }),
);

type Row = { step: string; outcome: 'ok' | 'skipped' | 'FAILED'; note: string };
const rows: Row[] = [];
const SKIP_CODES = /\((feature_unavailable|not_allowed)\)/;

async function run(step: string, name: string, args: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text?: string }>; structuredContent?: Record<string, unknown> };
  const text = r.content[0]?.text ?? '';
  if (r.isError) {
    const skipped = SKIP_CODES.test(text);
    rows.push({ step, outcome: skipped ? 'skipped' : 'FAILED', note: text.split('\n')[0]!.slice(0, 140) });
    return undefined;
  }
  rows.push({ step, outcome: 'ok', note: summarize(r.structuredContent ?? {}) });
  return r.structuredContent;
}

function summarize(d: Record<string, unknown>): string {
  for (const k of ['numbers', 'users', 'teams', 'calls', 'tags', 'contacts', 'templates']) {
    if (Array.isArray(d[k])) return `${(d[k] as unknown[]).length} ${k}`;
  }
  if ('ready' in d) return `ready=${d.ready}${(d.blockers as string[])?.length ? `; blockers: ${(d.blockers as string[]).join('; ')}` : ''}`;
  return Object.keys(d).slice(0, 4).join(', ');
}

const { tools } = await client.listTools();
rows.push({ step: 'tools/list', outcome: tools.length === 20 || tools.length === 17 ? 'ok' : 'FAILED', note: `${tools.length} tools` });

// Reads
await run('numbers', 'aircall_numbers_list', {});
await run('users', 'aircall_users_list', {});
await run('teams', 'aircall_teams_list', {});
await run('missed calls', 'aircall_calls_find', { missed_only: true, limit: 5 });
await run('tags', 'aircall_tags_list', {});
if (to) await run('contact lookup', 'aircall_contacts_search', { phone_number: to });
if (waNumber) await run('WhatsApp line', 'aircall_whatsapp_templates_list', { number_id: waNumber });

// Previews (never contact anyone)
const callPreview = to ? await run('call preview (dial)', 'aircall_call_start_preview', { to, mode: 'dial' }) : undefined;
const smsPreview = to ? await run('SMS preview', 'aircall_sms_send_preview', { to, text: `Test message from the aircall-actions-mcp smoke test (${stamp}). Please ignore.` }) : undefined;
const waPreview = waNumber && waTo
  ? await run('WhatsApp preview', 'aircall_whatsapp_send_preview', { to: waTo, number_id: waNumber, text: `Smoke test ${stamp}. Please ignore.` })
  : undefined;
if (!to) rows.push({ step: 'previews', outcome: 'skipped', note: 'Set SMOKE_TO to a phone you own.' });

// Commits: only with SMOKE_COMMIT=1
if (commit) {
  const go = async (step: string, name: string, p: Record<string, unknown> | undefined) => {
    if (p?.ready) await run(step, name, { ...(p.commit_arguments as object), confirmation_token: p.confirmation_token });
    else rows.push({ step, outcome: 'skipped', note: 'preview not ready' });
  };
  await go('call commit (dial)', 'aircall_call_start_commit', callPreview);
  await go('SMS commit', 'aircall_sms_send_commit', smsPreview);
  await go('WhatsApp commit', 'aircall_whatsapp_send_commit', waPreview);
  if (callId) {
    if (process.env.SMOKE_TAG) await run('tag call', 'aircall_call_tag', { call_id: callId, tags: [process.env.SMOKE_TAG] });
    await run('note on call', 'aircall_call_comment', { call_id: callId, text: `Smoke test note ${stamp}.` });
    const closed = await run('close conversation', 'aircall_conversation_status_set', { call_id: callId, status: 'closed' });
    if (closed) await run('reopen conversation', 'aircall_conversation_status_set', { call_id: callId, status: 'opened' });
  } else {
    rows.push({ step: 'call actions', outcome: 'skipped', note: 'Set SMOKE_CALL_ID to a test call to tag, note and close.' });
  }
} else {
  rows.push({ step: 'commits', outcome: 'skipped', note: 'Previews only. Set SMOKE_COMMIT=1 to send, call, tag and note.' });
}

await client.close();
stopMock?.();

const width = Math.max(...rows.map((r) => r.step.length));
for (const r of rows) console.log(`${r.outcome.padEnd(7)} ${r.step.padEnd(width)}  ${r.note}`);
const failed = rows.filter((r) => r.outcome === 'FAILED').length;
console.log(`\n${rows.length - failed}/${rows.length} steps passed or skipped${useMock ? ' (mock)' : ''}.`);
process.exit(failed ? 1 : 0);
