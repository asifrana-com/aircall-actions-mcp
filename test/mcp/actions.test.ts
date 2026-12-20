// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, WRITE_ENV, type Harness } from '../helpers.js';

let h: Harness;
beforeEach(async () => {
  h = await connect(WRITE_ENV);
});
afterEach(async () => {
  await h.close();
});

describe('call actions', () => {
  it('aircall_call_tag adds tags by name or id and skips ones already present', async () => {
    const r = await h.call('aircall_call_tag', { call_id: 6003, tags: ['callback done', 4002] });
    expect(r.data).toMatchObject({
      added: [{ id: 4001, name: 'Callback done' }],
      already_present: [{ id: 4002, name: 'Catering enquiry' }],
    });
    expect(h.mock.state.calls.find((c) => c.id === 6003)!.tag_ids).toEqual([4002, 4001]);
  });

  it('aircall_call_tag refuses unknown tags and lists the available ones', async () => {
    const r = await h.call('aircall_call_tag', { call_id: 6001, tags: ['Urgent'] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Unknown tag\(s\): Urgent/);
    expect(r.text).toMatch(/"Callback done" \(4001\)/);
  });

  it('aircall_call_comment posts a note and reports the remaining room', async () => {
    const r = await h.call('aircall_call_comment', { call_id: 6001, text: 'Called back, left a voicemail.' });
    expect(r.data).toMatchObject({ posted: true, notes_on_call: 1, notes_remaining: 4 });
  });

  it('aircall_call_comment refuses when the call already has 5 notes', async () => {
    const r = await h.call('aircall_call_comment', { call_id: 6008, text: 'One more' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/already has 5 notes/);
    expect(h.mock.requests.filter((x) => x.method === 'POST')).toHaveLength(0);
  });

  it('aircall_call_transfer moves a live call to a team with a strategy', async () => {
    const r = await h.call('aircall_call_transfer', { call_id: 6006, to_team_id: 3002, team_strategy: 'longest_idle' });
    expect(r.data).toMatchObject({ transferred: true, target: { type: 'team', id: 3002 } });
    expect(h.mock.state.transfers[0]).toEqual({ call_id: 6006, body: { team_id: 3002, dispatching_strategy: 'longest_idle' } });
  });

  it('aircall_call_transfer refuses ended calls and answered calls to external numbers', async () => {
    expect((await h.call('aircall_call_transfer', { call_id: 6003, to_user_id: 2002 })).text).toMatch(/already ended/);
    expect((await h.call('aircall_call_transfer', { call_id: 6006, to_number: '+14155550111' })).text).toMatch(/unanswered inbound/);
    expect((await h.call('aircall_call_transfer', { call_id: 6006, to_user_id: 2001, to_team_id: 3001 })).text).toMatch(/exactly one/);
    const ext = await h.call('aircall_call_transfer', { call_id: 6007, to_number: '+1 415 555 0111' });
    expect(ext.data).toMatchObject({ target: { type: 'number', number: '+14155550111' } });
  });

  it('aircall_insight_card_send shows a card on a live call and warns about long lines', async () => {
    const r = await h.call('aircall_insight_card_send', {
      call_id: 6006,
      title: 'Casey Example',
      lines: [{ label: 'Last order', text: 'Large flat white, oat milk, extra hot please' }, { text: 'VIP' }],
    });
    expect(r.data).toMatchObject({ sent: true });
    expect((r.data.warnings as string[])).toHaveLength(1);
    expect(h.mock.state.insightCards[0]!.contents).toEqual([
      { type: 'title', text: 'Casey Example' },
      { type: 'shortText', text: 'Large flat white, oat milk, extra hot please', label: 'Last order' },
      { type: 'shortText', text: 'VIP' },
    ]);
    expect((await h.call('aircall_insight_card_send', { call_id: 6001, title: 'x' })).text).toMatch(/live calls/);
    expect((await h.call('aircall_insight_card_send', { call_id: 6006, title: 'x', title_link: 'http://example.com' })).isError).toBe(true);
  });
});

describe('contacts', () => {
  it('aircall_contact_create refuses a duplicate phone unless allowed', async () => {
    const dup = await h.call('aircall_contact_create', { phone_number: '+14155550142', first_name: 'Morgan' });
    expect(dup.isError).toBe(true);
    expect(dup.text).toMatch(/contact_id 5001/);
    const created = await h.call('aircall_contact_create', { phone_number: '+1 415 555 0199', first_name: 'Jamie', last_name: 'Example', email: 'jamie@example.net' });
    expect(created.data).toMatchObject({
      created: true,
      contact: { first_name_untrusted: 'Jamie', phone_numbers: [{ value: '+14155550199', label: 'Work' }], emails: [{ value: 'jamie@example.net' }] },
    });
  });

  it('aircall_contact_update changes fields and adds details without duplicates', async () => {
    const r = await h.call('aircall_contact_update', {
      contact_id: 5002,
      company_name: 'Example Catering',
      add_phone_number: '+442079460321',
      add_email: 'casey@example.co.uk',
    });
    expect(r.data.updated_fields).toEqual(['company_name', 'emails']);
    expect(r.data.contact).toMatchObject({ company_name_untrusted: 'Example Catering', emails: [{ value: 'casey@example.co.uk' }] });
    expect((await h.call('aircall_contact_update', { contact_id: 5002 })).text).toMatch(/Nothing to update/);
    expect((await h.call('aircall_contact_update', { contact_id: 9999, first_name: 'x' })).text).toMatch(/could not find/);
  });
});

describe('conversations', () => {
  it('closes the conversation of a call, idempotently', async () => {
    const r = await h.call('aircall_conversation_status_set', { call_id: 6001, status: 'closed', by_user_id: 2001 });
    expect(r.data).toMatchObject({ changed: true, previous_status: 'opened', conversation: { id: 7001, status: 'closed', assigned_to_user_id: null } });
    const again = await h.call('aircall_conversation_status_set', { conversation_id: 7001, status: 'closed' });
    expect(again.data).toMatchObject({ changed: false });
    const reopened = await h.call('aircall_conversation_status_set', { conversation_id: 7001, status: 'opened' });
    expect(reopened.data).toMatchObject({ changed: true, conversation: { status: 'opened' } });
  });

  it('explains when the Conversations API is not enabled and caches the answer', async () => {
    await h.close();
    h = await connect(WRITE_ENV, { conversationsEnabled: false });
    const r = await h.call('aircall_conversation_status_set', { call_id: 6001, status: 'closed' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not enabled/);
    expect(r.text).toMatch(/deprecated/);
    const before = h.mock.requests.length;
    await h.call('aircall_conversation_status_set', { call_id: 6002, status: 'closed' });
    expect(h.mock.requests.length).toBe(before);
  });
});

describe('write guard', () => {
  it('commit tools refuse when writes are disabled even if called directly', async () => {
    await h.close();
    h = await connect({ ...WRITE_ENV, AIRCALL_ENABLE_WRITES: 'false' });
    const r = await h.client.callTool({ name: 'aircall_sms_send_commit', arguments: {} }).catch((e: unknown) => e);
    // The tool is not registered at all in read-only mode, so the call is a protocol error.
    const text = r instanceof Error ? `${r.message} ${JSON.stringify(r)}` : JSON.stringify(r);
    expect(text).toMatch(/-32602|not found|unknown tool/i);
    expect(h.mock.requests).toHaveLength(0);
  });
});
