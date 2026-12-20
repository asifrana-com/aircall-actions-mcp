// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0

import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { mapAircallError, type AcUser } from '../client.js';
import { READ } from '../lib/annotations.js';
import { decodeCursor, encodeCursor, truncationNotice, untrusted } from '../lib/format.js';
import { addTool } from '../lib/tool.js';
import type { ToolContext } from './context.js';
import { id, listInput, NumberRef, numberRef, pageOutput } from './shared.js';

const MAX_USER_PAGES = 10;

const UserOut = z.object({
  id: z.number().int(),
  name: z.string(),
  availability: z
    .string()
    .nullable()
    .describe('Live status: available, offline, do_not_disturb, in_call, after_call_work, on_a_break, and so on.'),
  can_take_calls_now: z.boolean().describe('True only when availability is "available".'),
  default_number_id: z.number().int().nullable(),
  is_default: z.boolean().describe('True if this is the configured default user (AIRCALL_DEFAULT_USER_ID).'),
  email: z.string().optional(),
  time_zone: z.string().nullable().optional(),
  extension: z.string().nullable().optional(),
  language: z.string().nullable().optional(),
  numbers: z.array(NumberRef).optional().describe('Numbers the user can call from (single-user lookups only).'),
});

function shape(u: AcUser, availability: string | null, ctx: ToolContext, detailed: boolean): z.input<typeof UserOut> {
  return {
    id: u.id,
    name: untrusted(u.name, 120) ?? '',
    availability,
    can_take_calls_now: availability === 'available',
    default_number_id: u.default_number_id ?? null,
    is_default: ctx.config.defaultUserId === u.id,
    ...(detailed
      ? {
          email: u.email,
          time_zone: u.time_zone ?? null,
          extension: u.extension ?? null,
          language: u.language ?? null,
        }
      : {}),
  };
}

export function registerUserTools(server: McpServer, ctx: ToolContext): void {
  addTool(
    server,
    {
      name: 'aircall_users_list',
      title: 'List Aircall users and availability',
      description: [
        'Lists the users (agents) in the Aircall account with their live availability, such as available, in_call, after_call_work or offline.',
        'Use it to pick who should make a callback: Aircall only starts a call for a user whose availability is "available" and who has the desktop Workspace app open.',
        'Filter by number_id to see only users assigned to that number, by query to match part of a name or email, or set available_only to hide busy and offline users.',
        'Pass user_id to get one user together with the numbers they can call from. Email, time zone and extension are included with response_format "detailed".',
      ].join(' '),
      input: z.strictObject({
        user_id: id('Return just this user, with the numbers they can call from.').optional(),
        number_id: id('Only users assigned to this number.').optional(),
        query: z.string().min(1).max(100).optional().describe('Case-insensitive match on part of the name or email.'),
        available_only: z.boolean().default(false).describe('Only users whose availability is "available".'),
        ...listInput,
      }),
      output: z.object({ users: z.array(UserOut), ...pageOutput }),
      annotations: READ,
    },
    async (args) => {
      const detailed = args.response_format === 'detailed';
      if (args.user_id !== undefined) {
        const [u, numbers, availability] = await Promise.all([
          ctx.client.getUser(args.user_id),
          ctx.client.getUserNumbers(args.user_id),
          ctx.client.getUserAvailability(args.user_id).catch(() => null),
        ]);
        return {
          users: [{ ...shape(u, availability, ctx, detailed), numbers: numbers.map(numberRef) }],
          total: 1,
          next_cursor: null,
          notice: null,
        };
      }

      // Users per company are few; fetch them (bounded), merge availability, then filter and page locally.
      const all: AcUser[] = [];
      let truncatedUpstream = false;
      for (let page = 1; page <= MAX_USER_PAGES; page++) {
        const r = await ctx.client.listUsers(page, 50);
        all.push(...r.users);
        if (!r.meta?.next_page_link) break;
        if (page === MAX_USER_PAGES) truncatedUpstream = true;
      }
      const [availability, assigned] = await Promise.all([
        ctx.client.listAvailabilities(),
        args.number_id !== undefined ? ctx.client.getNumber(args.number_id) : Promise.resolve(undefined),
      ]);
      const assignedIds = assigned ? new Set((assigned.users ?? []).map((u) => u.id)) : undefined;
      const q = args.query?.toLowerCase();
      const filtered = all.filter((u) => {
        if (assignedIds && !assignedIds.has(u.id)) return false;
        if (q && !u.name.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q)) return false;
        if (args.available_only && availability.get(u.id) !== 'available') return false;
        return true;
      });
      const offset = decodeCursor<{ o: number }>(args.cursor)?.o ?? 0;
      const slice = filtered.slice(offset, offset + args.limit);
      const hasMore = offset + args.limit < filtered.length;
      const notices = [truncationNotice(slice.length, filtered.length, hasMore)];
      if (truncatedUpstream) notices.push(`Only the first ${MAX_USER_PAGES * 50} users were scanned; use query to narrow.`);
      return {
        users: slice.map((u) => shape(u, availability.get(u.id) ?? null, ctx, detailed)),
        total: filtered.length,
        next_cursor: hasMore ? encodeCursor({ o: offset + args.limit }) : null,
        notice: notices.filter(Boolean).join(' ') || null,
      };
    },
    mapAircallError,
  );

  addTool(
    server,
    {
      name: 'aircall_teams_list',
      title: 'List Aircall teams',
      description: [
        'Lists the teams in the Aircall account and the users in each one.',
        'Teams are groups of users that numbers ring in their call distribution; a live call can be transferred to a whole team with aircall_call_transfer.',
        'Each team shows its ID, name and members (ID and name); use aircall_users_list to see whether those members are available right now.',
        'Results are paginated: pass next_cursor back as cursor to continue.',
      ].join(' '),
      input: z.strictObject({ ...listInput }),
      output: z.object({
        teams: z.array(
          z.object({
            id: z.number().int(),
            name: z.string(),
            member_count: z.number().int(),
            members: z.array(z.object({ id: z.number().int(), name: z.string() })),
            created_at: z.string().nullable().optional(),
          }),
        ),
        ...pageOutput,
      }),
      annotations: READ,
    },
    async (args) => {
      const cur = decodeCursor<{ p: number; pp: number }>(args.cursor);
      const page = cur?.p ?? 1;
      const perPage = cur?.pp ?? args.limit;
      const r = await ctx.client.listTeams(page, perPage);
      const hasMore = Boolean(r.meta?.next_page_link);
      return {
        teams: r.teams.map((t) => ({
          id: t.id,
          name: untrusted(t.name, 120) ?? '',
          member_count: t.users.length,
          members: t.users.map((u) => ({ id: u.id, name: untrusted(u.name, 120) ?? '' })),
          ...(args.response_format === 'detailed' ? { created_at: t.created_at ?? null } : {}),
        })),
        total: r.meta?.total ?? null,
        next_cursor: hasMore ? encodeCursor({ p: page + 1, pp: perPage }) : null,
        notice: truncationNotice(r.teams.length, r.meta?.total ?? null, hasMore),
      };
    },
    mapAircallError,
  );
}
