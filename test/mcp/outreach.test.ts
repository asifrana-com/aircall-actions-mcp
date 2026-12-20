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

function posts(h: Harness) {
  return h.mock.requests.filter((r) => r.method === 'POST');
}

describe('call start: preview then commit', () => {
  it('previews exactly who calls whom, then dials once', async () => {
    const p = await h.call('aircall_call_start_preview', { to: '+1 (415) 555-0142' });
    expect(p.isError).toBe(false);
    expect(p.data).toMatchObject({
      ready: true,
      action: 'dial',
      recipient: { number: '+14155550142', contact_id: 5001, contact_name_untrusted: 'Morgan Example' },
      from: { user: { id: 2001, name: 'Sam Example', availability: 'available' } },
      blockers: [],
    });
    expect(String(p.data.summary)).toContain("Sam Example's Aircall Workspace");
    expect(posts(h)).toHaveLength(0);

    const c = await h.call('aircall_call_start_commit', { ...(p.data.commit_arguments as object), confirmation_token: p.data.confirmation_token });
    expect(c.isError).toBe(false);
    expect(h.mock.state.startedCalls).toEqual([{ user_id: 2001, number_id: null, to: '+14155550142', mode: 'dial' }]);

    const again = await h.call('aircall_call_start_commit', { ...(p.data.commit_arguments as object), confirmation_token: p.data.confirmation_token });
    expect(again.isError).toBe(true);
    expect(again.text).toMatch(/already used/);
    expect(h.mock.state.startedCalls).toHaveLength(1);
  });

  it('call mode picks the default number the agent is on and starts the call', async () => {
    const p = await h.call('aircall_call_start_preview', { to: '+14155550199', mode: 'call' });
    expect(p.data.from).toMatchObject({ number: { id: 1001, digits: '+1 415-555-0100' }, number_choice: 'configured default number' });
    await h.call('aircall_call_start_commit', { ...(p.data.commit_arguments as object), confirmation_token: p.data.confirmation_token });
    expect(h.mock.state.startedCalls).toEqual([{ user_id: 2001, number_id: 1001, to: '+14155550199', mode: 'call' }]);
  });

  it('refuses a commit whose arguments differ from the preview', async () => {
    const p = await h.call('aircall_call_start_preview', { to: '+14155550142', mode: 'call' });
    const c = await h.call('aircall_call_start_commit', {
      ...(p.data.commit_arguments as object),
      to: '+14155550143',
      confirmation_token: p.data.confirmation_token,
    });
    expect(c.isError).toBe(true);
    expect(c.text).toMatch(/does not match/);
    expect(h.mock.state.startedCalls).toHaveLength(0);
  });

  it('blocks when the agent is not on the requested number, and warns when unavailable', async () => {
    const blocked = await h.call('aircall_call_start_preview', { to: '+14155550142', mode: 'call', user_id: 2003, number_id: 1001 });
    expect(blocked.data.ready).toBe(false);
    expect(blocked.data.confirmation_token).toBeNull();
    expect((blocked.data.blockers as string[])[0]).toMatch(/not assigned to number 1001/);
    expect((blocked.data.warnings as string[]).join(' ')).toMatch(/offline/);
  });

  it('turns Aircall 405 into an availability explanation', async () => {
    const p = await h.call('aircall_call_start_preview', { to: '+14155550142', user_id: 2002 });
    const c = await h.call('aircall_call_start_commit', { ...(p.data.commit_arguments as object), confirmation_token: p.data.confirmation_token });
    expect(c.isError).toBe(true);
    expect(c.text).toMatch(/not available/);
  });

  it('refuses lists of numbers', async () => {
    const r = await h.call('aircall_call_start_preview', { to: '+14155550142, +14155550143' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/exactly one phone number/);
  });
});

describe('SMS: preview then commit', () => {
  it('shows the exact text, sender and segments, then sends once', async () => {
    const p = await h.call('aircall_sms_send_preview', { to: '+14155550142', text: 'Hi Morgan, sorry we missed your call.\u200b' });
    expect(p.data).toMatchObject({
      ready: true,
      channel: 'sms',
      text_exact: 'Hi Morgan, sorry we missed your call.',
      from: { number: { id: 1001, country: 'US' }, user: { id: 2001, name: 'Sam Example' } },
      segments: { encoding: 'GSM-7', segments: 1 },
    });
    expect(posts(h)).toHaveLength(0);
    const c = await h.call('aircall_sms_send_commit', { ...(p.data.commit_arguments as object), confirmation_token: p.data.confirmation_token });
    expect(c.data).toMatchObject({ sent: true, status: 'pending', to: '+14155550142', text_sent: 'Hi Morgan, sorry we missed your call.' });
    expect(h.mock.state.sentSms).toHaveLength(1);
    expect(h.mock.state.sentSms[0]).toMatchObject({ number_id: 1001, to: '+14155550142', agentId: 2001 });
  });

  it('refuses a changed text at commit', async () => {
    const p = await h.call('aircall_sms_send_preview', { to: '+14155550142', text: 'Your table is ready.' });
    const c = await h.call('aircall_sms_send_commit', {
      ...(p.data.commit_arguments as object),
      text: 'Your table is ready. Also, 50% off!',
      confirmation_token: p.data.confirmation_token,
    });
    expect(c.isError).toBe(true);
    expect(h.mock.state.sentSms).toHaveLength(0);
  });

  it('warns about foreign recipients, emojis and multi-part messages', async () => {
    const p = await h.call('aircall_sms_send_preview', { to: '+442079460321', text: `Hello 👋 ${'x'.repeat(200)}` });
    const w = (p.data.warnings as string[]).join('\n');
    expect(w).toMatch(/domestic only/);
    expect(w).toMatch(/emojis/);
    expect(w).toMatch(/segments/);
  });

  it('blocks sending to the sending number itself', async () => {
    const p = await h.call('aircall_sms_send_preview', { to: '+14155550100', text: 'test' });
    expect(p.data.ready).toBe(false);
  });

  it('passes Aircall refusals through clearly and allows a corrected retry', async () => {
    const p = await h.call('aircall_sms_send_preview', { to: '+14155550142', text: 'From catering', number_id: 1002 });
    expect((p.data.warnings as string[]).join(' ')).toMatch(/registration status/);
    const c = await h.call('aircall_sms_send_commit', { ...(p.data.commit_arguments as object), confirmation_token: p.data.confirmation_token });
    expect(c.isError).toBe(true);
    expect(c.text).toMatch(/line not SMS capable/);
    const p2 = await h.call('aircall_sms_send_preview', { to: '+14155550142', text: 'From catering', number_id: 1001 });
    const c2 = await h.call('aircall_sms_send_commit', { ...(p2.data.commit_arguments as object), confirmation_token: p2.data.confirmation_token });
    expect(c2.isError).toBe(false);
  });

  it('enforces the outreach limit across channels', async () => {
    await h.close();
    h = await connect({ ...WRITE_ENV, AIRCALL_OUTREACH_LIMIT: '2' });
    for (const to of ['+14155550142', '+14155550177']) {
      const p = await h.call('aircall_sms_send_preview', { to, text: 'We tried to reach you.' });
      expect((await h.call('aircall_sms_send_commit', { ...(p.data.commit_arguments as object), confirmation_token: p.data.confirmation_token })).isError).toBe(false);
    }
    const p = await h.call('aircall_call_start_preview', { to: '+14155550199' });
    expect(p.data.outreach_remaining).toBe(0);
    const c = await h.call('aircall_call_start_commit', { ...(p.data.commit_arguments as object), confirmation_token: p.data.confirmation_token });
    expect(c.isError).toBe(true);
    expect(c.text).toMatch(/Outreach limit/);
    expect(h.mock.state.startedCalls).toHaveLength(0);
  });

  it('blocks an identical message sent twice in a row', async () => {
    const send = async () => {
      const p = await h.call('aircall_sms_send_preview', { to: '+14155550142', text: 'Same text' });
      return h.call('aircall_sms_send_commit', { ...(p.data.commit_arguments as object), confirmation_token: p.data.confirmation_token });
    };
    expect((await send()).isError).toBe(false);
    const second = await send();
    expect(second.isError).toBe(true);
    expect(second.text).toMatch(/duplicate/);
    expect(h.mock.state.sentSms).toHaveLength(1);
  });

  it('runs two parallel commits with one token only once', async () => {
    const p = await h.call('aircall_sms_send_preview', { to: '+14155550142', text: 'Parallel' });
    const args = { ...(p.data.commit_arguments as object), confirmation_token: p.data.confirmation_token };
    const [a, b] = await Promise.all([h.call('aircall_sms_send_commit', args), h.call('aircall_sms_send_commit', args)]);
    expect([a.isError, b.isError].sort()).toEqual([false, true]);
    expect(h.mock.state.sentSms).toHaveLength(1);
  });
});

describe('WhatsApp: preview then commit', () => {
  it('sends an approved template with all variables', async () => {
    const p = await h.call('aircall_whatsapp_send_preview', {
      to: '+14155550142',
      number_id: 1003,
      template_id: '9002',
      template_variables: { '1': 'Morgan', '{{2}}': '4' },
    });
    expect(p.data.ready).toBe(true);
    expect((p.data.message as { template: { rendered_untrusted: string } }).template.rendered_untrusted).toBe('Hi Morgan, your table for 4 is ready.');
    const c = await h.call('aircall_whatsapp_send_commit', { ...(p.data.commit_arguments as object), confirmation_token: p.data.confirmation_token });
    expect(c.data).toMatchObject({ sent: true, channel: 'whatsapp' });
    expect(h.mock.state.sentWhatsApp[0]).toMatchObject({
      lineId: 1003,
      externalNumber: '+14155550142',
      templateParams: { id: '9002', body: [{ key: '{{1}}', value: 'Morgan' }, { key: '{{2}}', value: '4' }] },
    });
  });

  it('blocks a template with missing variables or an unapproved template', async () => {
    const missing = await h.call('aircall_whatsapp_send_preview', { to: '+14155550142', number_id: 1003, template_id: '9002', template_variables: { '1': 'Morgan' } });
    expect(missing.data.ready).toBe(false);
    expect((missing.data.blockers as string[])[0]).toMatch(/Missing template variables: \{\{2\}\}/);
    const pending = await h.call('aircall_whatsapp_send_preview', { to: '+14155550142', number_id: 1003, template_id: '9003' });
    expect((pending.data.blockers as string[])[0]).toMatch(/No approved template/);
  });

  it('sends free text inside the 24-hour window and explains the 422 outside it', async () => {
    const ok = await h.call('aircall_whatsapp_send_preview', { to: '+442079460321', number_id: 1003, text: 'Your order is ready.' });
    expect((ok.data.warnings as string[])[0]).toMatch(/24 hours/);
    expect((await h.call('aircall_whatsapp_send_commit', { ...(ok.data.commit_arguments as object), confirmation_token: ok.data.confirmation_token })).isError).toBe(false);

    const closed = await h.call('aircall_whatsapp_send_preview', { to: '+14155550142', number_id: 1003, text: 'Hello!' });
    const c = await h.call('aircall_whatsapp_send_commit', { ...(closed.data.commit_arguments as object), confirmation_token: closed.data.confirmation_token });
    expect(c.isError).toBe(true);
    expect(c.text).toMatch(/24-hour/);
    expect(c.text).toMatch(/template/);
  });

  it('requires exactly one of text or template', async () => {
    const r = await h.call('aircall_whatsapp_send_preview', { to: '+14155550142', number_id: 1003 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/exactly one of text or template_id/);
  });

  it('accepts a WhatsApp user ID as recipient', async () => {
    const r = await h.call('aircall_whatsapp_send_preview', { to: 'US.13491208655302741918', number_id: 1003, template_id: '9001', template_variables: { '1': 'Sam' } });
    expect(r.data).toMatchObject({ ready: true, recipient: { number: 'US.13491208655302741918', contact_id: null } });
  });
});
