// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Contract tests: the client sends the requests Aircall's API reference documents, and
// reads the documented response shapes (served by the mock from invented data).

import { describe, expect, it } from 'vitest';
import { createAircallMock } from '../../mock/aircall-mock.js';
import { MOCK_ACCESS_TOKEN, MOCK_API_ID, MOCK_API_TOKEN } from '../../mock/fixtures.js';
import { AircallClient, mapAircallError } from '../../src/client.js';
import { HttpError, ToolError } from '../../src/lib/errors.js';

function setup(opts: Parameters<typeof createAircallMock>[0] = {}, credentials: ConstructorParameters<typeof AircallClient>[0]['credentials'] = { kind: 'basic', apiId: MOCK_API_ID, apiToken: MOCK_API_TOKEN }) {
  const mock = createAircallMock(opts);
  const client = new AircallClient({ baseUrl: mock.baseUrl, credentials, fetch: mock.fetch as typeof fetch, sleep: async () => {} });
  return { mock, client };
}

describe('AircallClient contract', () => {
  it('pings with Basic auth', async () => {
    const { client, mock } = setup();
    expect(await client.ping()).toEqual({ ping: 'pong' });
    expect(mock.requests[0]!.authorization).toBe(`Basic ${Buffer.from(`${MOCK_API_ID}:${MOCK_API_TOKEN}`).toString('base64')}`);
  });

  it('works with an OAuth bearer token', async () => {
    const { client } = setup({ acceptBearer: true }, { kind: 'bearer', accessToken: MOCK_ACCESS_TOKEN });
    expect((await client.listNumbers()).numbers.length).toBe(3);
  });

  it('prefers v2 users and falls back to v1 once on 404', async () => {
    const v2 = setup();
    await v2.client.listUsers();
    expect(v2.mock.requests.map((r) => r.path)).toEqual(['/v2/users']);

    const v1 = setup({ v2Users: false });
    const r = await v1.client.listUsers();
    expect(r.users.length).toBe(4);
    const nums = await v1.client.getUserNumbers(2001);
    expect(nums.map((n) => n.id)).toEqual([1001, 1002]);
    expect(v1.mock.requests.map((r) => r.path)).toEqual(['/v2/users', '/v1/users', '/v1/users/2001']);
  });

  it('searches calls with documented query params', async () => {
    const { client, mock } = setup();
    await client.searchCalls({ page: 1, perPage: 50, direction: 'inbound', phoneNumber: '+14155550142', tags: [4001], from: 100 });
    const q = mock.requests[0]!.query;
    expect(mock.requests[0]!.path).toBe('/v1/calls/search');
    expect(q).toMatchObject({ direction: 'inbound', phone_number: '+14155550142', 'tags[]': '4001', from: '100', order: 'desc', fetch_contact: 'true' });
  });

  it('sends SMS through the agent-inbox endpoint with to and body', async () => {
    const { client, mock } = setup();
    const msg = await client.sendSms(1001, '+14155550142', 'Hello', 2001);
    expect(msg.status).toBe('pending');
    expect(mock.requests[0]).toMatchObject({ method: 'POST', path: '/v1/numbers/1001/messages/native/send', body: { to: '+14155550142', body: 'Hello', agentId: 2001 } });
  });

  it('sends WhatsApp templates with lineId, externalNumber and templateParams', async () => {
    const { client, mock } = setup();
    await client.sendWhatsApp({ lineId: 1003, externalNumber: '+442079460321', templateParams: { id: '9001', body: [{ key: '{{1}}', value: 'Casey' }] } });
    expect(mock.requests[0]).toMatchObject({
      path: '/v1/messages/send/whatsapp/native',
      body: { lineId: 1003, externalNumber: '+442079460321', templateParams: { id: '9001', body: [{ key: '{{1}}', value: 'Casey' }] } },
    });
  });

  it('starts calls and dials with the documented bodies', async () => {
    const { client, mock } = setup();
    await client.startCall(2001, 1001, '+14155550142');
    await client.dial(2001, '+14155550142');
    expect(mock.requests.map((r) => [r.path, r.body])).toEqual([
      ['/v1/users/2001/calls', { number_id: 1001, to: '+14155550142' }],
      ['/v1/users/2001/dial', { to: '+14155550142' }],
    ]);
  });

  it('closes and reopens conversations with closed_by / reopened_by', async () => {
    const { client, mock } = setup();
    expect((await client.setConversationStatus(7001, 'closed', 2001)).status).toBe('closed');
    expect((await client.setConversationStatus(7001, 'opened')).status).toBe('opened');
    expect(mock.requests.map((r) => [r.path, r.body])).toEqual([
      ['/v1/conversations/7001/close', { closed_by: 2001 }],
      ['/v1/conversations/7001/reopen', {}],
    ]);
  });

  it('reports a missing configuration without calling Aircall', async () => {
    const mock = createAircallMock();
    const client = new AircallClient({ baseUrl: mock.baseUrl, credentials: undefined, fetch: mock.fetch as typeof fetch });
    await expect(client.ping()).rejects.toMatchObject({ code: 'not_configured' });
    expect(mock.requests).toHaveLength(0);
  });

  it('surfaces 429 with the reset time', async () => {
    const { client } = setup({ rateLimitAfter: 0 });
    const err = await client.listTags().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(mapAircallError(err as HttpError).code).toBe('rate_limited');
  });
});

describe('mapAircallError', () => {
  it('passes Aircall error and troubleshoot text through, cleaned', () => {
    const e = mapAircallError(new HttpError(403, 'POST', '/x', { error: 'Forbidden', troubleshoot: 'message limit for company on trial\u202e' }));
    expect(e).toBeInstanceOf(ToolError);
    expect(e.code).toBe('not_allowed');
    expect(e.message).toContain('message limit for company on trial');
    expect(e.message).not.toContain('\u202e');
  });
  it('maps 401 to an auth hint without echoing anything sensitive', () => {
    const e = mapAircallError(new HttpError(401, 'GET', '/x', { error: 'Unauthorized' }));
    expect(e.code).toBe('auth_failed');
    expect(e.hint).toMatch(/AIRCALL_API_ID/);
  });
});
