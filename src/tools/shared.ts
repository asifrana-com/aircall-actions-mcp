// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Schemas and helpers shared by several tools.

import { z } from 'zod';
import type { AcContact, AcNumber } from '../client.js';
import { HttpError, ToolError } from '../lib/errors.js';
import { untrusted } from '../lib/format.js';
import type { ToolContext } from './context.js';

export const id = (what: string) => z.number().int().positive().describe(what);

export const listInput = {
  limit: z.number().int().min(1).max(50).default(10).describe('Maximum results to return (1-50). Default 10.'),
  cursor: z.string().max(500).optional().describe('next_cursor from a previous result, to get the next page.'),
  response_format: z
    .enum(['concise', 'detailed'])
    .default('concise')
    .describe('"concise" (default) returns the key fields; "detailed" adds secondary fields.'),
};

export const pageOutput = {
  total: z.number().int().nullable().describe('Total matching items when Aircall reports it, else null.'),
  next_cursor: z.string().nullable().describe('Pass as cursor to get more results; null when there are no more.'),
  notice: z.string().nullable().describe('Truncation or caveat notice, if any.'),
};

export const NumberRef = z.object({
  id: z.number().int(),
  name: z.string(),
  digits: z.string(),
});

export const UserRef = z.object({ id: z.number().int(), name: z.string() });

export const Recipient = z.object({
  number: z.string().describe('The single recipient, normalised to E.164 (or a WhatsApp user ID).'),
  contact_id: z.number().int().nullable(),
  contact_name_untrusted: z.string().nullable().describe('Name from the shared Aircall contact, if one matches.'),
});

export function numberRef(n: AcNumber): z.infer<typeof NumberRef> {
  return { id: n.id, name: untrusted(n.name, 120) ?? '', digits: n.digits };
}

export function contactName(c: AcContact): string | null {
  return untrusted([c.first_name, c.last_name].filter(Boolean).join(' ') || c.company_name, 120);
}

export function resolveNumberId(ctx: ToolContext, given: number | undefined): number {
  const n = given ?? ctx.config.defaultNumberId;
  if (n === undefined) {
    throw new ToolError('invalid_argument', 'No number_id given and no default number is configured.', {
      hint: 'Pass number_id (see aircall_numbers_list), or set AIRCALL_DEFAULT_NUMBER_ID.',
    });
  }
  return n;
}

/** Looks up a shared contact by phone number. Informational only, so lookup failures return null. */
export async function findContactByPhone(ctx: ToolContext, e164: string): Promise<AcContact | null> {
  try {
    const r = await ctx.client.searchContacts({ phoneNumber: e164, perPage: 1 });
    return r.contacts[0] ?? null;
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) throw e;
    ctx.logger.debug('contact lookup failed', { status: e instanceof HttpError ? e.status : undefined });
    return null;
  }
}

/** Emoji and other pictographs, which Aircall removes from SMS and notes or rejects. */
export function hasEmoji(text: string): boolean {
  return /\p{Extended_Pictographic}/u.test(text);
}

export function requireWrites(ctx: ToolContext): void {
  if (!ctx.config.writesEnabled) {
    throw new ToolError('not_allowed', 'Write tools are disabled on this server.', {
      hint: 'Start the server with AIRCALL_ENABLE_WRITES=true (and without READ_ONLY) to allow actions.',
    });
  }
}
