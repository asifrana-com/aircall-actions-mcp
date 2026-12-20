// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0

import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { mapAircallError, type AcNumber } from '../client.js';
import { READ } from '../lib/annotations.js';
import { HttpError } from '../lib/errors.js';
import { decodeCursor, encodeCursor, truncationNotice, untrusted } from '../lib/format.js';
import { addTool } from '../lib/tool.js';
import type { ToolContext } from './context.js';
import { id, listInput, pageOutput, UserRef } from './shared.js';

const NumberOut = z.object({
  id: z.number().int(),
  name: z.string(),
  digits: z.string().describe('The number as Aircall formats it.'),
  country: z.string().describe('ISO 3166-1 alpha-2 country of the number.'),
  time_zone: z.string(),
  availability_status: z.string().nullable().describe('open, custom or closed, from the first time rule.'),
  is_default: z.boolean().describe('True if this is the configured default number (AIRCALL_DEFAULT_NUMBER_ID).'),
  priority: z.number().int().nullable().optional(),
  created_at: z.string().nullable().optional(),
  users: z.array(UserRef).optional().describe('Users assigned to the number (single-number lookups only).'),
  sms_registration_status: z
    .string()
    .nullable()
    .optional()
    .describe('Carrier registration status for SMS (mainly US numbers); null if not available.'),
});

function shape(n: AcNumber, ctx: ToolContext, detailed: boolean): z.input<typeof NumberOut> {
  return {
    id: n.id,
    name: untrusted(n.name, 120) ?? '',
    digits: n.digits,
    country: n.country,
    time_zone: n.time_zone,
    availability_status: n.availability_status ?? null,
    is_default: ctx.config.defaultNumberId === n.id,
    ...(detailed ? { priority: n.priority ?? null, created_at: n.created_at ?? null } : {}),
  };
}

export function registerNumberTools(server: McpServer, ctx: ToolContext): void {
  addTool(
    server,
    {
      name: 'aircall_numbers_list',
      title: 'List Aircall numbers',
      description: [
        'Lists the phone numbers (lines) in the Aircall account: their IDs, names, formatted digits, country and time zone.',
        'Numbers are what this server uses as "locations": calls, SMS and WhatsApp messages are always sent from one of them, and many tools take an optional number_id that defaults to AIRCALL_DEFAULT_NUMBER_ID.',
        'Pass number_id to get a single number together with the users assigned to it and, where Aircall reports one, its SMS carrier registration status.',
        'Results are paginated: pass next_cursor back as cursor to continue.',
      ].join(' '),
      input: z.strictObject({
        number_id: id('Return just this number, with its users and SMS registration status.').optional(),
        ...listInput,
      }),
      output: z.object({
        numbers: z.array(NumberOut),
        default_number_id: z.number().int().nullable(),
        ...pageOutput,
      }),
      annotations: READ,
    },
    async (args) => {
      const detailed = args.response_format === 'detailed';
      if (args.number_id !== undefined) {
        const n = await ctx.client.getNumber(args.number_id);
        let reg: string | null = null;
        try {
          reg = (await ctx.client.getNumberRegistrationStatus(n.id)).status ?? null;
        } catch (e) {
          if (!(e instanceof HttpError)) throw e;
        }
        return {
          numbers: [
            {
              ...shape(n, ctx, detailed),
              users: (n.users ?? []).map((u) => ({ id: u.id, name: untrusted(u.name, 120) ?? '' })),
              sms_registration_status: reg,
            },
          ],
          default_number_id: ctx.config.defaultNumberId ?? null,
          total: 1,
          next_cursor: null,
          notice: null,
        };
      }
      const cur = decodeCursor<{ p: number; pp: number }>(args.cursor);
      const page = cur?.p ?? 1;
      const perPage = cur?.pp ?? args.limit;
      const r = await ctx.client.listNumbers(page, perPage);
      const hasMore = Boolean(r.meta?.next_page_link);
      return {
        numbers: r.numbers.map((n) => shape(n, ctx, detailed)),
        default_number_id: ctx.config.defaultNumberId ?? null,
        total: r.meta?.total ?? null,
        next_cursor: hasMore ? encodeCursor({ p: page + 1, pp: perPage }) : null,
        notice: truncationNotice(r.numbers.length, r.meta?.total ?? null, hasMore),
      };
    },
    mapAircallError,
  );
}
