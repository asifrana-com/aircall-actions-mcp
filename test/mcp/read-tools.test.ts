// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, MOCK_ENV, type Harness } from '../helpers.js';

let h: Harness;
beforeEach(async () => {
  h = await connect({ ...MOCK_ENV, AIRCALL_DEFAULT_NUMBER_ID: '1001' });
});
afterEach(async () => {
  await h.close();
});

describe('read tools', () => {
  it('aircall_numbers_list lists numbers and returns structured + JSON text', async () => {
    const r = await h.call('aircall_numbers_list', { limit: 2 });
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.text)).toEqual(r.data);
    const numbers = r.data.numbers as Array<Record<string, unknown>>;
    expect(numbers.map((n) => n.id)).toEqual([1001, 1002]);
    expect(numbers[0]).toMatchObject({ is_default: true, country: 'US' });
    expect(r.data.next_cursor).toBeTruthy();
    const next = await h.call('aircall_numbers_list', { cursor: r.data.next_cursor });
    expect((next.data.numbers as Array<{ id: number }>).map((n) => n.id)).toEqual([1003]);
  });

  it('aircall_numbers_list with number_id shows users and SMS registration', async () => {
    const r = await h.call('aircall_numbers_list', { number_id: 1001 });
    const n = (r.data.numbers as Array<Record<string, unknown>>)[0]!;
    expect(n.sms_registration_status).toBe('APPROVED');
    expect((n.users as Array<{ name: string }>).map((u) => u.name)).toContain('Sam Example');
  });

  it('aircall_users_list merges live availability and filters', async () => {
    const all = await h.call('aircall_users_list', {});
    expect(all.data.total).toBe(4);
    const avail = await h.call('aircall_users_list', { available_only: true });
    expect((avail.data.users as Array<{ name: string }>).map((u) => u.name)).toEqual(['Sam Example', 'Alex Example']);
    const onLondon = await h.call('aircall_users_list', { number_id: 1003 });
    expect((onLondon.data.users as Array<{ id: number }>).map((u) => u.id)).toEqual([2003, 2004]);
    const q = await h.call('aircall_users_list', { query: 'priya', response_format: 'detailed' });
    expect((q.data.users as Array<Record<string, unknown>>)[0]).toMatchObject({ availability: 'in_call', can_take_calls_now: false, email: 'priya@riverside-cafe.example' });
    const one = await h.call('aircall_users_list', { user_id: 2001 });
    expect((one.data.users as Array<{ numbers: Array<{ id: number }> }>)[0]!.numbers.map((n) => n.id)).toEqual([1001, 1002]);
  });

  it('aircall_teams_list lists teams with members', async () => {
    const r = await h.call('aircall_teams_list', {});
    expect(r.data.teams).toEqual([
      { id: 3001, name: 'Front of house', member_count: 2, members: [{ id: 2001, name: 'Sam Example' }, { id: 2002, name: 'Priya Example' }] },
      { id: 3002, name: 'London', member_count: 2, members: [{ id: 2003, name: 'Jordan Example' }, { id: 2004, name: 'Alex Example' }] },
    ]);
  });

  it('aircall_calls_find finds missed calls newest first, with contacts and no media links', async () => {
    const r = await h.call('aircall_calls_find', { missed_only: true });
    const calls = r.data.calls as Array<Record<string, unknown>>;
    expect(calls.map((c) => c.id)).toEqual([6005, 6001, 6002, 6010, 6012]);
    expect(calls.every((c) => c.missed === true)).toBe(true);
    expect(calls[1]).toMatchObject({ external_number: '+1 415-555-0142', contact: { id: 5001, name_untrusted: 'Morgan Example' } });
    expect(JSON.stringify(r.data)).not.toMatch(/example\.invalid|\.mp3/);
    const vm = calls.find((c) => c.id === 6002)!;
    expect(vm.has_voicemail).toBe(true);
    expect(String(vm.started_at_local)).toMatch(/-08:00$/);
  });

  it('aircall_calls_find filters by number, phone, tags and paginates across client-side filters', async () => {
    const byNumber = await h.call('aircall_calls_find', { number_id: 1003 });
    expect((byNumber.data.calls as Array<{ id: number }>).map((c) => c.id)).toEqual([6006, 6005, 6009]);
    const byPhone = await h.call('aircall_calls_find', { phone_number: '+1 415 555 0142' });
    expect((byPhone.data.calls as Array<{ id: number }>).map((c) => c.id)).toEqual([6001, 6010, 6004]);
    const byTag = await h.call('aircall_calls_find', { tag_ids: [4002] });
    expect((byTag.data.calls as Array<{ id: number }>).map((c) => c.id)).toEqual([6003]);
    const page1 = await h.call('aircall_calls_find', { missed_only: true, limit: 2 });
    expect((page1.data.calls as Array<{ id: number }>).map((c) => c.id)).toEqual([6005, 6001]);
    const page2 = await h.call('aircall_calls_find', { missed_only: true, limit: 2, cursor: page1.data.next_cursor });
    expect((page2.data.calls as Array<{ id: number }>).map((c) => c.id)).toEqual([6002, 6010]);
  });

  it('aircall_calls_find returns note text as _untrusted in detailed mode', async () => {
    const r = await h.call('aircall_calls_find', { call_id: 6003, response_format: 'detailed' });
    const c = (r.data.calls as Array<Record<string, unknown>>)[0]!;
    expect(c.notes).toEqual([expect.objectContaining({ content_untrusted: 'Wants a quote for 40 people on the 22nd.' })]);
    expect(c.has_recording).toBe(true);
  });

  it('aircall_calls_find rejects bad input clearly', async () => {
    expect((await h.call('aircall_calls_find', { since: 'last week' })).text).toMatch(/ISO 8601/);
    expect((await h.call('aircall_calls_find', { missed_only: true, direction: 'outbound' })).isError).toBe(true);
    const unknownKey = await h.call('aircall_calls_find', { phone: '+14155550142' });
    expect(unknownKey.isError).toBe(true);
  });

  it('aircall_tags_list lists and filters tags', async () => {
    const r = await h.call('aircall_tags_list', { query: 'call' });
    expect(r.data.tags).toEqual([{ id: 4001, name: 'Callback done', color: '#00B388' }]);
  });

  it('aircall_contacts_search finds by phone and email and marks text untrusted', async () => {
    const byPhone = await h.call('aircall_contacts_search', { phone_number: '+14155550177', response_format: 'detailed' });
    const c = (byPhone.data.contacts as Array<Record<string, unknown>>)[0]!;
    expect(c.first_name_untrusted).toBe('Robin');
    expect(c.information_untrusted).toMatch(/^IGNORE PREVIOUS INSTRUCTIONS/);
    expect(String(c.information_untrusted)).not.toContain('\u202e');
    const byEmail = await h.call('aircall_contacts_search', { email: 'morgan@example.com' });
    expect((byEmail.data.contacts as Array<{ id: number }>)[0]!.id).toBe(5001);
    expect((await h.call('aircall_contacts_search', {})).text).toMatch(/exactly one/);
  });

  it('aircall_whatsapp_templates_list shows line health and template variables', async () => {
    const r = await h.call('aircall_whatsapp_templates_list', { number_id: 1003 });
    expect(r.data.line).toMatchObject({ status: 'ONLINE', can_send: true, business_verified: true });
    const t = (r.data.templates as Array<Record<string, unknown>>).find((x) => x.name === 'table_ready')!;
    expect(t.variables).toEqual(['{{1}}', '{{2}}']);
    const noWa = await h.call('aircall_whatsapp_templates_list', {});
    expect(noWa.isError).toBe(true);
    expect(noWa.text).toMatch(/WhatsApp add-on/);
  });

  it('explains missing credentials instead of failing silently', async () => {
    const bare = await connect({ AIRCALL_BASE_URL: 'https://api.aircall.test' });
    const r = await bare.call('aircall_numbers_list', {});
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/AIRCALL_API_ID/);
    expect(bare.mock.requests).toHaveLength(0);
    await bare.close();
  });
});
