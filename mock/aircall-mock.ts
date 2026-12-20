// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// A stateful, in-memory imitation of the parts of the Aircall Public API this server
// uses. It enforces the documented rules that matter for safety (5 notes per call, user
// availability for calls, ended calls cannot be transferred, WhatsApp 24-hour window,
// Conversations API availability) so tests and evals exercise the real error paths.
// It is a test double built from the public docs, not a copy of Aircall's behaviour.

import {
  callSeeds,
  contactsFixture,
  MOCK_ACCESS_TOKEN,
  MOCK_API_ID,
  MOCK_API_TOKEN,
  numbers as numberFixture,
  tags as tagFixture,
  teams as teamFixture,
  users as userFixture,
  whatsappTemplates,
  whatsappWindowOpen,
  type MockContact,
  type MockNumber,
  type MockUser,
} from './fixtures.js';

export interface MockOptions {
  now?: number;
  /** Serve /v2/users endpoints (true) or answer 404 to force the v1 fallback (false). */
  v2Users?: boolean;
  conversationsEnabled?: boolean;
  /** Answer 429 after this many requests (to test rate-limit handling). */
  rateLimitAfter?: number;
  /** Accept Bearer MOCK_ACCESS_TOKEN as well as Basic auth. */
  acceptBearer?: boolean;
}

export interface LoggedRequest {
  method: string;
  path: string;
  query: Record<string, string | string[]>;
  body: unknown;
  authorization: string | null;
}

interface CallState {
  id: number;
  direction: 'inbound' | 'outbound';
  status: 'initial' | 'answered' | 'done';
  started_at: number;
  answered_at: number | null;
  ended_at: number | null;
  duration: number;
  missed_call_reason: string | null;
  number_id: number;
  user_id: number | null;
  raw_digits: string;
  tag_ids: number[];
  comments: Array<{ id: number; content: string; posted_at: number }>;
  voicemail: boolean;
  recording: boolean;
}

function digits(s: string): string {
  return s.replace(/\D/g, '');
}

export function createAircallMock(opts: MockOptions = {}) {
  const now = opts.now ?? Date.now();
  const nowS = Math.floor(now / 1000);
  const v2 = opts.v2Users ?? true;
  const state = {
    numbers: numberFixture.map((n) => ({ ...n })) as MockNumber[],
    users: userFixture.map((u) => ({ ...u, number_ids: [...u.number_ids] })) as MockUser[],
    contacts: contactsFixture(now) as MockContact[],
    calls: callSeeds.map<CallState>((c) => {
      const started = nowS - c.minutesAgo * 60;
      return {
        id: c.id,
        direction: c.direction,
        status: c.status,
        started_at: started,
        answered_at: c.answered ? started + 8 : null,
        ended_at: c.status === 'done' ? started + c.duration : null,
        duration: c.duration,
        missed_call_reason: c.missed_call_reason,
        number_id: c.number_id,
        user_id: c.user_id,
        raw_digits: c.raw_digits,
        tag_ids: [...c.tag_ids],
        comments: c.comments.map((content, i) => ({ id: c.id * 10 + i, content, posted_at: started + 600 + i })),
        voicemail: Boolean(c.voicemail),
        recording: Boolean(c.recording),
      };
    }),
    conversations: new Map<number, { id: number; call_id: number; status: 'opened' | 'closed'; number_id: number; assigned_user: number | null; closed_at: string | null; last_engagement_at: string }>(),
    sentSms: [] as Array<{ id: string; number_id: number; to: string; body: string; agentId?: number }>,
    sentWhatsApp: [] as Array<Record<string, unknown>>,
    startedCalls: [] as Array<{ user_id: number; number_id: number | null; to: string; mode: 'call' | 'dial' }>,
    transfers: [] as Array<{ call_id: number; body: unknown }>,
    insightCards: [] as Array<{ call_id: number; contents: unknown }>,
    conversationsEnabled: opts.conversationsEnabled ?? true,
  };
  for (const c of state.calls) {
    state.conversations.set(7000 + (c.id - 6000), {
      id: 7000 + (c.id - 6000),
      call_id: c.id,
      status: c.id === 6003 ? 'closed' : 'opened',
      number_id: c.number_id,
      assigned_user: c.user_id,
      closed_at: c.id === 6003 ? new Date((c.started_at + 900) * 1000).toISOString() : null,
      last_engagement_at: new Date(c.started_at * 1000).toISOString(),
    });
  }
  const requests: LoggedRequest[] = [];
  let nextId = 80_000;

  const basic = `Basic ${Buffer.from(`${MOCK_API_ID}:${MOCK_API_TOKEN}`).toString('base64')}`;
  const bearer = `Bearer ${MOCK_ACCESS_TOKEN}`;

  const json = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });
  const err = (status: number, error: string, troubleshoot: string) => json(status, { error, troubleshoot });

  const meta = (total: number, page: number, perPage: number, base: string) => ({
    count: Math.max(0, Math.min(perPage, total - (page - 1) * perPage)),
    total,
    current_page: page,
    per_page: perPage,
    next_page_link: page * perPage < total ? `https://api.aircall.io${base}?page=${page + 1}&per_page=${perPage}` : null,
    previous_page_link: page > 1 ? `https://api.aircall.io${base}?page=${page - 1}&per_page=${perPage}` : null,
  });
  const paginate = <T>(items: T[], q: URLSearchParams) => {
    const page = Math.max(1, Number(q.get('page') ?? 1));
    const perPage = Math.min(50, Math.max(1, Number(q.get('per_page') ?? 20)));
    return { slice: items.slice((page - 1) * perPage, page * perPage), page, perPage };
  };

  const numberJson = (n: MockNumber, withUsers = false): Record<string, unknown> => ({
    id: n.id,
    direct_link: `https://api.aircall.io/v1/numbers/${n.id}`,
    name: n.name,
    digits: n.digits,
    created_at: n.created_at,
    country: n.country,
    time_zone: n.time_zone,
    open: n.open,
    availability_status: n.availability_status,
    is_ivr: n.is_ivr,
    live_recording_activated: false,
    priority: n.priority,
    messages: {},
    ...(withUsers ? { users: state.users.filter((u) => u.number_ids.includes(n.id)).map((u) => userJson(u, 'v1', false)) } : {}),
  });
  const userJson = (u: MockUser, ver: 'v1' | 'v2', withNumbers: boolean): Record<string, unknown> => ({
    id: u.id,
    direct_link: `https://api.aircall.io/${ver}/users/${u.id}`,
    name: u.name,
    email: u.email,
    available: u.availability === 'available',
    availability_status: u.availability === 'available' ? 'available' : 'unavailable',
    created_at: '2025-03-02T10:00:00.000Z',
    time_zone: u.time_zone,
    language: u.language,
    substatus: 'always_opened',
    wrap_up_time: 0,
    extension: u.extension,
    default_number_id: u.default_number_id,
    ...(withNumbers ? { numbers: state.numbers.filter((n) => u.number_ids.includes(n.id)).map((n) => numberJson(n)) } : {}),
  });
  const contactForDigits = (raw: string) => state.contacts.find((c) => c.phone_numbers.some((p) => digits(p.value) === digits(raw)));
  const callJson = (c: CallState) => {
    const n = state.numbers.find((x) => x.id === c.number_id)!;
    const u = c.user_id ? state.users.find((x) => x.id === c.user_id) : undefined;
    const contact = contactForDigits(c.raw_digits);
    return {
      id: c.id,
      direct_link: `https://api.aircall.io/v1/calls/${c.id}`,
      direction: c.direction,
      status: c.status,
      missed_call_reason: c.missed_call_reason,
      started_at: c.started_at,
      answered_at: c.answered_at,
      ended_at: c.ended_at,
      duration: c.duration,
      voicemail: c.voicemail ? `https://example.invalid/voicemail/${c.id}.mp3` : null,
      recording: c.recording ? `https://example.invalid/recording/${c.id}.mp3` : null,
      asset: null,
      raw_digits: c.raw_digits,
      user: u ? userJson(u, 'v1', false) : null,
      contact: contact ?? null,
      archived: false,
      assigned_to: null,
      transferred_by: null,
      transferred_to: null,
      cost: '0',
      number: numberJson(n),
      comments: c.comments.map((x) => ({ ...x, posted_by: null })),
      tags: c.tag_ids.map((id) => ({ ...tagFixture.find((t) => t.id === id)!, created_at: c.started_at, tagged_by: null })),
      teams: [],
    };
  };
  const conversationJson = (c: ReturnType<typeof state.conversations.get> & object) => ({
    id: c.id,
    company_id: 123,
    status: c.status,
    number_id: c.number_id,
    external_type: 'phone_number',
    labels: ['call', 'inbox'],
    assigned_to: c.assigned_user ? { user_id: c.assigned_user } : null,
    assigned_by: null,
    assigned_at: null,
    created_at: c.last_engagement_at,
    updated_at: c.last_engagement_at,
    last_engagement_at: c.last_engagement_at,
    closed_at: c.closed_at,
  });

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const q = url.searchParams;
    const method = req.method.toUpperCase();
    let body: unknown;
    if (method !== 'GET') {
      const text = await req.text();
      body = text ? JSON.parse(text) : undefined;
      if (!(req.headers.get('content-type') ?? '').includes('application/json')) {
        return err(400, 'Bad Request', 'Content-Type must be application/json');
      }
    }
    const query: Record<string, string | string[]> = {};
    for (const k of new Set(q.keys())) query[k] = q.getAll(k).length > 1 ? q.getAll(k) : (q.get(k) ?? '');
    const auth = req.headers.get('authorization');
    requests.push({ method, path, query, body, authorization: auth });

    if (opts.rateLimitAfter !== undefined && requests.length > opts.rateLimitAfter) {
      return json(429, { error: 'Too Many Requests', troubleshoot: 'Rate limit exceeded' }, {
        'X-AircallApi-Limit': '120',
        'X-AircallApi-Remaining': '0',
        'X-AircallApi-Reset': String(Math.floor(Date.now() / 1000) + 60),
      });
    }
    if (auth !== basic && !(opts.acceptBearer && auth === bearer)) {
      return err(401, 'Unauthorized', 'Check your API ID and token');
    }

    const b = (body ?? {}) as Record<string, unknown>;
    let m: RegExpMatchArray | null;

    if (method === 'GET' && path === '/v1/ping') return json(200, { ping: 'pong' });

    // Numbers
    if (method === 'GET' && path === '/v1/numbers') {
      const { slice, page, perPage } = paginate(state.numbers, q);
      return json(200, { numbers: slice.map((n) => numberJson(n)), meta: meta(state.numbers.length, page, perPage, path) });
    }
    if ((m = path.match(/^\/v1\/numbers\/(\d+)$/)) && method === 'GET') {
      const n = state.numbers.find((x) => x.id === Number(m![1]));
      return n ? json(200, { number: numberJson(n, true) }) : err(404, 'Not Found', 'Number not found');
    }
    if ((m = path.match(/^\/v1\/numbers\/(\d+)\/registration_status$/)) && method === 'GET') {
      const n = state.numbers.find((x) => x.id === Number(m![1]));
      return n ? json(200, { status: n.registration, updatedAt: '2026-11-01T00:00:00.000Z' }) : err(404, 'Not Found', 'Number not found');
    }

    // Users
    if (method === 'GET' && (path === '/v2/users' || path === '/v1/users')) {
      if (path.startsWith('/v2') && !v2) return err(404, 'Not Found', 'Unknown endpoint');
      const ver = path.startsWith('/v2') ? 'v2' : 'v1';
      const { slice, page, perPage } = paginate(state.users, q);
      return json(200, { users: slice.map((u) => userJson(u, ver, false)), meta: meta(state.users.length, page, perPage, path) });
    }
    if (method === 'GET' && path === '/v1/users/availabilities') {
      const { slice, page, perPage } = paginate(state.users, q);
      return json(200, { users: slice.map((u) => ({ id: u.id, availability: u.availability })), meta: meta(state.users.length, page, perPage, path) });
    }
    if ((m = path.match(/^\/(v1|v2)\/users\/(\d+)$/)) && method === 'GET') {
      if (m[1] === 'v2' && !v2) return err(404, 'Not Found', 'Unknown endpoint');
      const u = state.users.find((x) => x.id === Number(m![2]));
      return u ? json(200, { user: userJson(u, m[1] as 'v1' | 'v2', m[1] === 'v1') }) : err(404, 'Not Found', 'User not found');
    }
    if ((m = path.match(/^\/v2\/users\/(\d+)\/numbers$/)) && method === 'GET') {
      if (!v2) return err(404, 'Not Found', 'Unknown endpoint');
      const u = state.users.find((x) => x.id === Number(m![1]));
      if (!u) return err(404, 'Not Found', 'User not found');
      const list = state.numbers.filter((n) => u.number_ids.includes(n.id));
      return json(200, { numbers: list.map((n) => numberJson(n)), meta: meta(list.length, 1, 50, path) });
    }
    if ((m = path.match(/^\/v1\/users\/(\d+)\/availability$/)) && method === 'GET') {
      const u = state.users.find((x) => x.id === Number(m![1]));
      return u ? json(200, { availability: u.availability }) : err(404, 'Not Found', 'User not found');
    }
    if ((m = path.match(/^\/v1\/users\/(\d+)\/(calls|dial)$/)) && method === 'POST') {
      const u = state.users.find((x) => x.id === Number(m![1]));
      if (!u) return err(404, 'Not Found', 'User not found');
      const to = String(b.to ?? '');
      if (!/^\+[1-9]\d{6,14}$/.test(to)) return err(400, 'Bad Request', 'Invalid number to dial');
      if (u.availability !== 'available') return err(405, 'Method Not Allowed', 'User not available');
      if (m[2] === 'calls') {
        const nid = Number(b.number_id);
        if (!u.number_ids.includes(nid)) return err(400, 'Bad Request', 'Number not found');
        state.startedCalls.push({ user_id: u.id, number_id: nid, to, mode: 'call' });
      } else {
        state.startedCalls.push({ user_id: u.id, number_id: null, to, mode: 'dial' });
      }
      return new Response(null, { status: 204 });
    }

    // Teams
    if (method === 'GET' && path === '/v1/teams') {
      const { slice, page, perPage } = paginate(teamFixture, q);
      return json(200, {
        teams: slice.map((t) => ({
          id: t.id,
          name: t.name,
          created_at: t.created_at,
          users: state.users.filter((u) => t.user_ids.includes(u.id)).map((u) => userJson(u, 'v1', false)),
        })),
        meta: meta(teamFixture.length, page, perPage, path),
      });
    }

    // Calls
    if (method === 'GET' && (path === '/v1/calls/search' || path === '/v1/calls')) {
      let list = [...state.calls];
      const from = q.get('from');
      const to = q.get('to');
      if (from) list = list.filter((c) => c.started_at >= Number(from));
      if (to) list = list.filter((c) => c.started_at <= Number(to));
      if (q.get('direction')) list = list.filter((c) => c.direction === q.get('direction'));
      if (q.get('user_id')) list = list.filter((c) => c.user_id === Number(q.get('user_id')));
      if (q.get('phone_number')) list = list.filter((c) => digits(c.raw_digits) === digits(q.get('phone_number')!));
      const tagIds = q.getAll('tags[]').map(Number);
      if (tagIds.length) list = list.filter((c) => tagIds.every((t) => c.tag_ids.includes(t)));
      list.sort((a, b2) => (q.get('order') === 'desc' ? b2.started_at - a.started_at : a.started_at - b2.started_at));
      const { slice, page, perPage } = paginate(list, q);
      return json(200, { calls: slice.map(callJson), meta: meta(list.length, page, perPage, path) });
    }
    if ((m = path.match(/^\/v1\/calls\/(\d+)$/)) && method === 'GET') {
      const c = state.calls.find((x) => x.id === Number(m![1]));
      return c ? json(200, { call: callJson(c) }) : err(404, 'Not Found', 'Call not found');
    }
    if ((m = path.match(/^\/v1\/calls\/(\d+)\/(comments|tags|transfers|insight_cards)$/)) && method === 'POST') {
      const c = state.calls.find((x) => x.id === Number(m![1]));
      if (!c) return err(404, 'Not Found', 'Call not found');
      switch (m[2]) {
        case 'comments': {
          if (c.comments.length >= 5) return err(400, 'Bad Request', 'Maximum number of comments reached for this call');
          const content = String(b.content ?? '').replace(/\p{Extended_Pictographic}/gu, '');
          if (!content.trim()) return err(400, 'Bad Request', 'content is required');
          c.comments.push({ id: nextId++, content, posted_at: nowS });
          return json(201, {});
        }
        case 'tags': {
          const ids = Array.isArray(b.tags) ? (b.tags as number[]) : [];
          if (!ids.length || ids.some((id) => !tagFixture.some((t) => t.id === id))) return err(400, 'Bad Request', 'Invalid tags');
          for (const id of ids) if (!c.tag_ids.includes(id)) c.tag_ids.push(id);
          return json(201, {});
        }
        case 'transfers': {
          if (c.status === 'done') return err(400, 'Bad Request', 'Call already ended');
          const keys = ['user_id', 'team_id', 'number'].filter((k) => b[k] !== undefined);
          if (keys.length !== 1) return err(400, 'Bad Request', 'Exactly one destination is required');
          if (b.dispatching_strategy !== undefined && b.team_id === undefined) return err(400, 'Bad Request', 'dispatching_strategy only applies to teams');
          state.transfers.push({ call_id: c.id, body: b });
          return new Response(null, { status: 204 });
        }
        case 'insight_cards': {
          if (c.status === 'done') return err(400, 'Bad Request', 'Call is not ongoing');
          if (JSON.stringify(b).length >= 10_000) return err(400, 'Bad Request', 'Payload too large');
          state.insightCards.push({ call_id: c.id, contents: b.contents });
          return json(201, {});
        }
      }
    }

    // Tags
    if (method === 'GET' && path === '/v1/tags') {
      const { slice, page, perPage } = paginate(tagFixture, q);
      return json(200, { tags: slice, meta: meta(tagFixture.length, page, perPage, path) });
    }

    // Contacts
    if (method === 'GET' && path === '/v1/contacts/search') {
      let list = state.contacts;
      if (q.get('phone_number')) list = list.filter((c) => c.phone_numbers.some((p) => digits(p.value) === digits(q.get('phone_number')!)));
      if (q.get('email')) list = list.filter((c) => c.emails.some((e) => e.value.toLowerCase() === q.get('email')!.toLowerCase()));
      const { slice, page, perPage } = paginate(list, q);
      return json(200, { contacts: slice, meta: meta(list.length, page, perPage, path) });
    }
    if (method === 'POST' && path === '/v1/contacts') {
      const phones = Array.isArray(b.phone_numbers) ? (b.phone_numbers as Array<{ label: string; value: string }>) : [];
      if (!phones.length) return err(400, 'Bad Request', 'phone_numbers is required');
      const c: MockContact = {
        id: nextId++,
        first_name: (b.first_name as string) ?? null,
        last_name: (b.last_name as string) ?? null,
        company_name: (b.company_name as string) ?? null,
        information: (b.information as string) ?? null,
        is_shared: true,
        created_at: nowS,
        updated_at: nowS,
        phone_numbers: phones.map((p) => ({ id: nextId++, label: p.label, value: p.value })),
        emails: ((b.emails as Array<{ label: string; value: string }>) ?? []).map((e) => ({ id: nextId++, label: e.label, value: e.value })),
      };
      state.contacts.push(c);
      return json(201, { contact: c });
    }
    if ((m = path.match(/^\/v1\/contacts\/(\d+)(\/phone_details|\/email_details)?$/))) {
      const c = state.contacts.find((x) => x.id === Number(m![1]));
      if (!c) return err(404, 'Not Found', 'Contact not found');
      if (method === 'GET' && !m[2]) return json(200, { contact: c });
      if (method === 'POST' && !m[2]) {
        for (const k of ['first_name', 'last_name', 'company_name', 'information'] as const) if (typeof b[k] === 'string') c[k] = b[k] as string;
        c.updated_at = nowS;
        return json(200, { contact: c });
      }
      if (method === 'POST' && m[2] === '/phone_details') {
        const d = { id: nextId++, label: String(b.label), value: String(b.value) };
        c.phone_numbers.push(d);
        return json(201, { phone_detail: d });
      }
      if (method === 'POST' && m[2] === '/email_details') {
        const d = { id: nextId++, label: String(b.label), value: String(b.value) };
        c.emails.push(d);
        return json(201, { email_detail: d });
      }
    }

    // SMS (agent inbox)
    if ((m = path.match(/^\/v1\/numbers\/(\d+)\/messages\/native\/send$/)) && method === 'POST') {
      const n = state.numbers.find((x) => x.id === Number(m![1]));
      if (!n) return err(403, 'Forbidden', 'line does not belong to the company');
      if (!n.sms) return err(400, 'Bad Request', 'line not SMS capable');
      const to = String(b.to ?? '');
      const text = String(b.body ?? '');
      if (!text) return err(400, 'Bad Request', 'no content');
      if (text.length > 1600) return err(400, 'Bad Request', 'length exceeded');
      if (digits(to) === digits(n.digits)) return err(400, 'Bad Request', 'receiver same as sender');
      const id = `msg_${nextId++}`;
      state.sentSms.push({ id, number_id: n.id, to, body: text, ...(b.agentId !== undefined ? { agentId: Number(b.agentId) } : {}) });
      return json(200, { id, status: 'pending', direction: 'outbound', created_at: new Date(now).toISOString(), sent_at: null, raw_digits: to, body: text });
    }

    // WhatsApp
    if ((m = path.match(/^\/v1\/numbers\/(\d+)\/(whatsapp_status|templates)$/)) && method === 'GET') {
      const n = state.numbers.find((x) => x.id === Number(m![1]));
      if (!n) return err(403, 'Forbidden', 'line does not belong to the company');
      if (!n.whatsapp) return err(403, 'Forbidden', 'line does not have WhatsApp capability');
      if (m[2] === 'whatsapp_status') {
        return json(200, { wabaId: '100000000000001', status: 'ONLINE', canSendMessage: true, messagingLimitTier: 'TIER_1K', qualityRating: 'GREEN', businessVerificationStatus: 'VERIFIED' });
      }
      let list = whatsappTemplates.filter((t) => !q.get('status') || t.status === q.get('status'));
      if (q.get('category')) list = list.filter((t) => t.category === q.get('category'));
      const start = Number(q.get('token') ?? 0);
      const limit = Number(q.get('limit') ?? 10);
      const slice = list.slice(start, start + limit);
      return json(200, { templates: slice, pageInfo: { currentToken: start, nextToken: start + limit < list.length ? start + limit : null, totalCount: list.length } });
    }
    if (method === 'POST' && path === '/v1/messages/send/whatsapp/native') {
      const n = state.numbers.find((x) => x.id === Number(b.lineId));
      if (!n) return err(403, 'Forbidden', 'line does not belong to the company');
      if (!n.whatsapp) return err(403, 'Forbidden', 'line does not have WhatsApp capability');
      const to = String(b.externalNumber ?? '');
      if (b.text !== undefined) {
        if (!whatsappWindowOpen.has(to)) return err(422, 'Unprocessable Entity', 'Free-form text outside the 24-hour customer service window');
      } else {
        const tp = b.templateParams as { id?: string } | undefined;
        if (!tp || !whatsappTemplates.some((t) => String(t.id) === String(tp.id) && t.status === 'APPROVED')) {
          return err(404, 'Not Found', 'Template not found');
        }
      }
      const id = `wa_${nextId++}`;
      state.sentWhatsApp.push({ id, ...b });
      return json(200, { id, status: 'queued' });
    }

    // Conversations
    if (path.startsWith('/v1/conversations')) {
      if (!state.conversationsEnabled) return err(403, 'Forbidden', 'The Conversations API is not enabled for this Company');
      if (method === 'GET' && path === '/v1/conversations') {
        const callId = q.get('call_id');
        const list = [...state.conversations.values()].filter((c) => !callId || c.call_id === Number(callId));
        return json(200, { conversations: list.map(conversationJson), meta: meta(list.length, 1, callId ? 1 : 20, path) });
      }
      if ((m = path.match(/^\/v1\/conversations\/(\d+)(\/close|\/reopen)?$/))) {
        const c = state.conversations.get(Number(m[1]));
        if (!c) return err(404, 'Not Found', 'Conversation not found');
        if (method === 'GET' && !m[2]) return json(200, { conversation: conversationJson(c) });
        if (method === 'POST' && m[2]) {
          const byKey = m[2] === '/close' ? 'closed_by' : 'reopened_by';
          const extra = Object.keys(b).filter((k) => k !== byKey);
          if (extra.length) return err(400, 'Bad Request', `Unknown key ${extra[0]}`);
          if (b[byKey] !== undefined && !state.users.some((u) => u.id === Number(b[byKey]))) {
            return err(422, 'Unprocessable Entity', `${byKey} is not a User of your Company`);
          }
          if (m[2] === '/close') {
            c.status = 'closed';
            c.closed_at = c.closed_at ?? new Date(now).toISOString();
            c.assigned_user = null;
          } else {
            c.status = 'opened';
            c.closed_at = null;
          }
          return json(200, { conversation: conversationJson(c) });
        }
      }
    }

    return err(404, 'Not Found', `No mock route for ${method} ${path}`);
  }

  return {
    fetch: (input: string | URL | Request, init?: RequestInit) => handle(new Request(input, init)),
    state,
    requests,
    baseUrl: 'https://api.aircall.test',
  };
}

export type AircallMock = ReturnType<typeof createAircallMock>;
