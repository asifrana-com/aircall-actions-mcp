// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Thin, typed wrapper around the parts of the Aircall Public API this server uses.
//
// Auth is pluggable: Basic auth with an API ID and token (a company's own API key),
// or a Bearer OAuth access token. Endpoints prefer v2 where it exists and fall back to v1
// when v2 answers 404. Availability, start-call and dial only exist in v1.

import type { Config, Credentials } from './config.js';
import { HttpError, ToolError } from './lib/errors.js';
import { HttpClient, type AuthProvider, type Method, type QueryValue } from './lib/http.js';
import type { Logger } from './lib/log.js';
import { untrusted } from './lib/format.js';
import { VERSION } from './version.js';

export const USER_AGENT = `aircall-actions-mcp/${VERSION} (+https://asifrana.com/mcp/aircall-actions/)`;

// ---------------------------------------------------------------------------
// Auth providers
// ---------------------------------------------------------------------------

export function basicAuth(apiId: string, apiToken: string): AuthProvider {
  const header = `Basic ${Buffer.from(`${apiId}:${apiToken}`, 'utf8').toString('base64')}`;
  return { kind: 'basic', authorization: () => header };
}

/** OAuth access token. Pass a function to supply a refreshed token on every request. */
export function bearerAuth(token: string | (() => string | Promise<string>)): AuthProvider {
  return {
    kind: 'bearer',
    authorization: async () => `Bearer ${typeof token === 'function' ? await token() : token}`,
  };
}

export function authFromCredentials(c: Credentials): AuthProvider {
  return c.kind === 'basic' ? basicAuth(c.apiId, c.apiToken) : bearerAuth(c.accessToken);
}

/** Used when no credentials are configured: every call fails with a clear setup message. */
const missingAuth: AuthProvider = {
  kind: 'none',
  authorization: () => {
    throw new ToolError('not_configured', 'Aircall credentials are not configured.', {
      hint: 'Set AIRCALL_API_ID and AIRCALL_API_TOKEN (Dashboard > Integrations > API keys), or AIRCALL_ACCESS_TOKEN for OAuth, then restart the server.',
    });
  },
};

// ---------------------------------------------------------------------------
// Aircall object shapes (only the fields this server reads)
// ---------------------------------------------------------------------------

export interface AcMeta {
  count: number;
  total: number;
  current_page: number;
  per_page: number;
  next_page_link: string | null;
  previous_page_link: string | null;
}

export interface AcNumber {
  id: number;
  name: string;
  digits: string;
  country: string;
  time_zone: string;
  open?: boolean;
  availability_status?: string;
  is_ivr?: boolean;
  priority?: number | null;
  created_at?: string;
  users?: AcUser[];
}

export interface AcUser {
  id: number;
  name: string;
  email: string;
  available?: boolean;
  availability_status?: string;
  substatus?: string;
  time_zone?: string;
  language?: string;
  extension?: string;
  default_number_id?: number | null;
  numbers?: AcNumber[];
}

export interface AcTeam {
  id: number;
  name: string;
  created_at?: string;
  users: AcUser[];
}

export interface AcComment {
  id: number;
  content: string;
  posted_at: number;
  posted_by: { id: number; name: string } | null;
}

export interface AcTag {
  id: number;
  name: string;
  color?: string;
  description?: string | null;
}

export interface AcContact {
  id: number;
  first_name: string | null;
  last_name: string | null;
  company_name: string | null;
  information: string | null;
  is_shared?: boolean;
  created_at?: number;
  updated_at?: number;
  phone_numbers: Array<{ id: number; label: string | null; value: string }>;
  emails: Array<{ id: number; label: string | null; value: string }>;
}

export interface AcCall {
  id: number;
  direction: 'inbound' | 'outbound';
  status: 'initial' | 'answered' | 'done';
  missed_call_reason: string | null;
  started_at: number | null;
  answered_at: number | null;
  ended_at: number | null;
  duration: number | null;
  raw_digits: string | null;
  voicemail?: string | null;
  recording?: string | null;
  archived?: boolean;
  user: AcUser | null;
  number: AcNumber | null;
  contact: AcContact | null;
  assigned_to?: AcUser | null;
  transferred_by?: AcUser | null;
  transferred_to?: AcUser | null;
  comments?: AcComment[];
  tags?: Array<AcTag & { tagged_by?: unknown }>;
  teams?: Array<{ id: number; name: string }>;
}

export interface AcConversation {
  id: number;
  status: 'opened' | 'closed';
  number_id: number | null;
  labels?: string[];
  assigned_to: { user_id: number } | null;
  created_at?: string;
  updated_at?: string;
  last_engagement_at?: string | null;
  closed_at?: string | null;
}

export interface AcSmsMessage {
  id: string;
  status: string;
  direction?: string;
  created_at?: string;
  sent_at?: string | null;
  raw_digits?: string;
  body?: string;
}

export interface AcWhatsAppStatus {
  wabaId?: string;
  status: 'ONLINE' | 'OFFLINE' | 'NOT_REGISTERED' | string;
  canSendMessage: boolean;
  messagingLimitTier?: string | null;
  qualityRating?: string | null;
  businessVerificationStatus?: string | null;
}

export interface AcWhatsAppTemplate {
  id: string;
  name: string;
  category?: string;
  status?: string;
  language?: string;
  template?: unknown;
}

export interface InsightCardContent {
  type: 'title' | 'shortText' | 'user';
  text?: string;
  label?: string;
  link?: string;
  user_id?: number;
}

export type TransferTarget =
  | { user_id: number }
  | { team_id: number; dispatching_strategy?: 'simultaneous' | 'random' | 'longest_idle' }
  | { number: string };

// ---------------------------------------------------------------------------
// Error mapping
// ---------------------------------------------------------------------------

function aircallMessage(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const b = body as Record<string, unknown>;
  const parts = [b.error, b.troubleshoot, b.message]
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map((s) => untrusted(s, 300) ?? '');
  const errs = Array.isArray(b.errors) ? b.errors.filter((e): e is string => typeof e === 'string') : [];
  const text = [...new Set([...parts, ...errs.map((e) => untrusted(e, 200) ?? '')])].filter(Boolean).join(' - ');
  return text || undefined;
}

/** Turns an Aircall HTTP error into a message the model can act on. */
export function mapAircallError(err: HttpError): ToolError {
  const detail = aircallMessage(err.body);
  const said = detail ? ` Aircall said: ${detail}` : '';
  switch (err.status) {
    case 400:
      return new ToolError('invalid_argument', `Aircall rejected the request as invalid.${said}`);
    case 401:
      return new ToolError('auth_failed', 'Aircall rejected the credentials.', {
        hint: 'Check AIRCALL_API_ID and AIRCALL_API_TOKEN (Dashboard > Integrations > API keys), or refresh AIRCALL_ACCESS_TOKEN.',
      });
    case 403:
      return new ToolError('not_allowed', `Aircall refused this action for the account or line.${said}`, {
        hint: 'This is usually a plan, add-on, trial or line setting (for example SMS not enabled on the line, or the Conversations API not enabled). An Aircall admin can check it.',
      });
    case 404:
      return new ToolError('not_found', `Aircall could not find that resource.${said}`, {
        hint: 'Check the ID. Use the list or find tools to look it up.',
      });
    case 405:
      return new ToolError('conflict', `Aircall cannot do this right now.${said}`);
    case 409:
      return new ToolError('conflict', `The resource changed at the same time.${said}`, { hint: 'Fetch it again and retry.' });
    case 422:
      return new ToolError('invalid_argument', `Aircall could not process the request.${said}`);
    case 429:
      return new ToolError('rate_limited', 'Aircall rate limit reached (120 requests per minute per company).', {
        hint: `Wait ${err.retryAfterSeconds ?? 60} seconds before trying again.`,
      });
    default:
      if (err.status >= 500) {
        return new ToolError('upstream_error', `Aircall had an internal error (HTTP ${err.status}).${said}`, {
          hint: 'Nothing was retried for actions that send or change something, to avoid duplicates. Check the result in Aircall before trying again.',
        });
      }
      return new ToolError('upstream_error', `Aircall returned HTTP ${err.status}.${said}`);
  }
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export interface AircallClientOptions {
  baseUrl: string;
  credentials: Credentials | undefined;
  timeoutMs?: number;
  logger?: Logger;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class AircallClient {
  readonly http: HttpClient;
  readonly configured: boolean;
  private usersApi: 'v2' | 'v1' | undefined;

  constructor(opts: AircallClientOptions) {
    this.configured = opts.credentials !== undefined;
    this.http = new HttpClient({
      baseUrl: opts.baseUrl,
      auth: opts.credentials ? authFromCredentials(opts.credentials) : missingAuth,
      userAgent: USER_AGENT,
      timeoutMs: opts.timeoutMs ?? 15_000,
      rateLimitResetHeader: 'x-aircallapi-reset',
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
      ...(opts.logger ? { logger: opts.logger } : {}),
      ...(opts.sleep ? { sleep: opts.sleep } : {}),
    });
  }

  static fromConfig(config: Config, logger?: Logger, fetchImpl?: typeof fetch): AircallClient {
    return new AircallClient({
      baseUrl: config.baseUrl,
      credentials: config.credentials,
      timeoutMs: config.timeoutMs,
      ...(logger ? { logger } : {}),
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
  }

  private async call<T>(method: Method, path: string, query?: Record<string, QueryValue>, body?: unknown): Promise<T> {
    const res = await this.http.request<T>({ method, path, ...(query ? { query } : {}), ...(body !== undefined ? { body } : {}) });
    return res.data;
  }

  // Connectivity -------------------------------------------------------------

  ping(): Promise<{ ping: string }> {
    return this.call('GET', '/v1/ping');
  }

  // Numbers ------------------------------------------------------------------

  listNumbers(page = 1, perPage = 50): Promise<{ numbers: AcNumber[]; meta: AcMeta }> {
    return this.call('GET', '/v1/numbers', { page, per_page: perPage });
  }

  async getNumber(id: number): Promise<AcNumber> {
    return (await this.call<{ number: AcNumber }>('GET', `/v1/numbers/${id}`)).number;
  }

  getNumberRegistrationStatus(id: number): Promise<{ status: string; updatedAt?: string }> {
    return this.call('GET', `/v1/numbers/${id}/registration_status`);
  }

  // Users (v2 first, v1 fallback) ---------------------------------------------

  private async withUsersFallback<T>(v2: () => Promise<T>, v1: () => Promise<T>): Promise<T> {
    if (this.usersApi === 'v1') return v1();
    try {
      const out = await v2();
      this.usersApi = 'v2';
      return out;
    } catch (e) {
      if (e instanceof HttpError && e.status === 404 && this.usersApi === undefined) {
        this.usersApi = 'v1';
        return v1();
      }
      throw e;
    }
  }

  listUsers(page = 1, perPage = 50): Promise<{ users: AcUser[]; meta: AcMeta }> {
    return this.withUsersFallback(
      () => this.call('GET', '/v2/users', { page, per_page: perPage }),
      () => this.call('GET', '/v1/users', { page, per_page: perPage }),
    );
  }

  async getUser(id: number): Promise<AcUser> {
    const r = await this.withUsersFallback(
      () => this.call<{ user: AcUser }>('GET', `/v2/users/${id}`),
      () => this.call<{ user: AcUser }>('GET', `/v1/users/${id}`),
    );
    return r.user;
  }

  /** Numbers a user can call from. v2 has a dedicated endpoint; v1 embeds them in the user. */
  async getUserNumbers(id: number): Promise<AcNumber[]> {
    return this.withUsersFallback(
      async () => (await this.call<{ numbers: AcNumber[] }>('GET', `/v2/users/${id}/numbers`, { per_page: 50 })).numbers,
      async () => (await this.call<{ user: AcUser }>('GET', `/v1/users/${id}`)).user.numbers ?? [],
    );
  }

  async listAvailabilities(): Promise<Map<number, string>> {
    const map = new Map<number, string>();
    for (let page = 1; page <= 20; page++) {
      const r = await this.call<{ users: Array<{ id: number; availability: string }>; meta?: AcMeta }>(
        'GET',
        '/v1/users/availabilities',
        { page, per_page: 50 },
      );
      for (const u of r.users) map.set(u.id, u.availability);
      if (!r.meta?.next_page_link) break;
    }
    return map;
  }

  async getUserAvailability(id: number): Promise<string> {
    return (await this.call<{ availability: string }>('GET', `/v1/users/${id}/availability`)).availability;
  }

  // Teams --------------------------------------------------------------------

  listTeams(page = 1, perPage = 50): Promise<{ teams: AcTeam[]; meta: AcMeta }> {
    return this.call('GET', '/v1/teams', { page, per_page: perPage });
  }

  // Calls --------------------------------------------------------------------

  searchCalls(q: {
    page: number;
    perPage: number;
    from?: number;
    to?: number;
    direction?: 'inbound' | 'outbound';
    userId?: number;
    phoneNumber?: string;
    tags?: number[];
    order?: 'asc' | 'desc';
  }): Promise<{ calls: AcCall[]; meta: AcMeta }> {
    return this.call('GET', '/v1/calls/search', {
      page: q.page,
      per_page: q.perPage,
      from: q.from,
      to: q.to,
      direction: q.direction,
      user_id: q.userId,
      phone_number: q.phoneNumber,
      tags: q.tags && q.tags.length ? q.tags : undefined,
      order: q.order ?? 'desc',
      fetch_contact: true,
    });
  }

  async getCall(id: number): Promise<AcCall> {
    return (await this.call<{ call: AcCall }>('GET', `/v1/calls/${id}`)).call;
  }

  startCall(userId: number, numberId: number, to: string): Promise<void> {
    return this.call('POST', `/v1/users/${userId}/calls`, undefined, { number_id: numberId, to });
  }

  dial(userId: number, to: string): Promise<void> {
    return this.call('POST', `/v1/users/${userId}/dial`, undefined, { to });
  }

  transferCall(callId: number, target: TransferTarget): Promise<void> {
    return this.call('POST', `/v1/calls/${callId}/transfers`, undefined, target);
  }

  commentCall(callId: number, content: string): Promise<unknown> {
    return this.call('POST', `/v1/calls/${callId}/comments`, undefined, { content });
  }

  tagCall(callId: number, tagIds: number[]): Promise<unknown> {
    return this.call('POST', `/v1/calls/${callId}/tags`, undefined, { tags: tagIds });
  }

  sendInsightCard(callId: number, contents: InsightCardContent[]): Promise<unknown> {
    return this.call('POST', `/v1/calls/${callId}/insight_cards`, undefined, { contents });
  }

  // Tags ---------------------------------------------------------------------

  listTags(page = 1, perPage = 50): Promise<{ tags: AcTag[]; meta: AcMeta }> {
    return this.call('GET', '/v1/tags', { page, per_page: perPage });
  }

  // Contacts -----------------------------------------------------------------

  searchContacts(q: { phoneNumber?: string; email?: string; page?: number; perPage?: number }): Promise<{ contacts: AcContact[]; meta: AcMeta }> {
    return this.call('GET', '/v1/contacts/search', {
      phone_number: q.phoneNumber,
      email: q.email,
      page: q.page ?? 1,
      per_page: q.perPage ?? 20,
    });
  }

  async getContact(id: number): Promise<AcContact> {
    return (await this.call<{ contact: AcContact }>('GET', `/v1/contacts/${id}`)).contact;
  }

  async createContact(input: {
    first_name?: string;
    last_name?: string;
    company_name?: string;
    information?: string;
    phone_numbers: Array<{ label: string; value: string }>;
    emails?: Array<{ label: string; value: string }>;
  }): Promise<AcContact> {
    return (await this.call<{ contact: AcContact }>('POST', '/v1/contacts', undefined, input)).contact;
  }

  async updateContact(
    id: number,
    input: { first_name?: string; last_name?: string; company_name?: string; information?: string },
  ): Promise<AcContact> {
    return (await this.call<{ contact: AcContact }>('POST', `/v1/contacts/${id}`, undefined, input)).contact;
  }

  addContactPhone(id: number, label: string, value: string): Promise<unknown> {
    return this.call('POST', `/v1/contacts/${id}/phone_details`, undefined, { label, value });
  }

  addContactEmail(id: number, label: string, value: string): Promise<unknown> {
    return this.call('POST', `/v1/contacts/${id}/email_details`, undefined, { label, value });
  }

  // Messaging (agent inbox) --------------------------------------------------

  sendSms(numberId: number, to: string, body: string, agentId?: number): Promise<AcSmsMessage> {
    return this.call('POST', `/v1/numbers/${numberId}/messages/native/send`, undefined, {
      to,
      body,
      ...(agentId !== undefined ? { agentId } : {}),
    });
  }

  sendWhatsApp(input: {
    lineId: number;
    externalNumber: string;
    agentId?: number;
    text?: string;
    templateParams?: { id: string; body?: Array<{ key: string; value: string }> };
  }): Promise<Record<string, unknown>> {
    return this.call('POST', '/v1/messages/send/whatsapp/native', undefined, input);
  }

  getWhatsAppStatus(numberId: number): Promise<AcWhatsAppStatus> {
    return this.call('GET', `/v1/numbers/${numberId}/whatsapp_status`);
  }

  listWhatsAppTemplates(
    numberId: number,
    q: { status?: string; category?: string; token?: string; limit?: number },
  ): Promise<{ templates: AcWhatsAppTemplate[]; pageInfo?: { currentToken?: string | null; nextToken?: string | null; totalCount?: number } }> {
    return this.call('GET', `/v1/numbers/${numberId}/templates`, {
      status: q.status ?? 'APPROVED',
      category: q.category,
      token: q.token,
      limit: q.limit,
    });
  }

  // Conversations ------------------------------------------------------------

  async conversationForCall(callId: number): Promise<AcConversation | undefined> {
    return (await this.call<{ conversations: AcConversation[] }>('GET', '/v1/conversations', { call_id: callId })).conversations[0];
  }

  async getConversation(id: number): Promise<AcConversation> {
    return (await this.call<{ conversation: AcConversation }>('GET', `/v1/conversations/${id}`)).conversation;
  }

  async setConversationStatus(id: number, status: 'closed' | 'opened', byUserId?: number): Promise<AcConversation> {
    const path = status === 'closed' ? `/v1/conversations/${id}/close` : `/v1/conversations/${id}/reopen`;
    const key = status === 'closed' ? 'closed_by' : 'reopened_by';
    const body = byUserId !== undefined ? { [key]: byUserId } : {};
    return (await this.call<{ conversation: AcConversation }>('POST', path, undefined, body)).conversation;
  }
}
