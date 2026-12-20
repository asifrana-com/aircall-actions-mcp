// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
import { afterEach, describe, expect, it } from 'vitest';
import { connect, MOCK_ENV, WRITE_ENV, type Harness } from '../helpers.js';

const READ_TOOLS = [
  'aircall_numbers_list',
  'aircall_users_list',
  'aircall_teams_list',
  'aircall_calls_find',
  'aircall_tags_list',
  'aircall_contacts_search',
  'aircall_whatsapp_templates_list',
];

let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

async function names(env: Record<string, string>) {
  h = await connect(env);
  return (await h.client.listTools()).tools.map((t) => t.name);
}

describe('tools/list', () => {
  it('is read-only by default', async () => {
    expect(await names(MOCK_ENV)).toEqual(READ_TOOLS);
  });

  it('READ_ONLY wins over AIRCALL_ENABLE_WRITES', async () => {
    expect(await names({ ...WRITE_ENV, READ_ONLY: 'true' })).toEqual(READ_TOOLS);
  });

  it('lists 20 tools with writes enabled', async () => {
    const list = await names(WRITE_ENV);
    expect(list).toHaveLength(20);
    expect(list.slice(0, 7)).toEqual(READ_TOOLS);
  });

  it('hides WhatsApp tools when AIRCALL_WHATSAPP=false', async () => {
    const list = await names({ ...WRITE_ENV, AIRCALL_WHATSAPP: 'false' });
    expect(list).toHaveLength(17);
    expect(list.some((n) => n.includes('whatsapp'))).toBe(false);
  });

  it('every tool follows the conventions', async () => {
    h = await connect(WRITE_ENV);
    const { tools } = await h.client.listTools();
    for (const t of tools) {
      expect(t.name, t.name).toMatch(/^aircall_[a-z]+(_[a-z]+)+$/);
      expect(t.title, t.name).toBeTruthy();
      const a = t.annotations ?? {};
      for (const k of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const) {
        expect(typeof a[k], `${t.name}.${k}`).toBe('boolean');
      }
      expect((t.inputSchema as { additionalProperties?: unknown }).additionalProperties, t.name).toBe(false);
      expect(t.outputSchema, t.name).toBeTruthy();
      const d = t.description ?? '';
      expect(d.length, t.name).toBeLessThan(4096);
      expect(d.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0).length, t.name).toBeGreaterThanOrEqual(3);
      expect(d, t.name).not.toMatch(/\b(official|certified|partner)\b/i);
      expect(d, t.name).not.toMatch(/asifrana|hola@|https?:\/\//i);
    }
  });

  it('marks customer-contacting commits as destructive and previews as read-only', async () => {
    h = await connect(WRITE_ENV);
    const { tools } = await h.client.listTools();
    const by = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    for (const n of ['aircall_call_start_commit', 'aircall_sms_send_commit', 'aircall_whatsapp_send_commit', 'aircall_call_transfer']) {
      expect(by[n]).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false });
    }
    for (const n of ['aircall_call_start_preview', 'aircall_sms_send_preview', 'aircall_whatsapp_send_preview', ...READ_TOOLS]) {
      expect(by[n]).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    }
  });

  it('sends a short domain primer as server instructions', async () => {
    h = await connect(MOCK_ENV);
    const instructions = h.client.getInstructions() ?? '';
    expect(instructions).toMatch(/cloud phone system/);
    expect(instructions).toMatch(/read-only/);
    expect(instructions).not.toMatch(/asifrana|hola@/);
  });
});
