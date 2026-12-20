// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Actions on calls that do not contact customers: tags, notes, insight cards, transfers.

import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { mapAircallError, type InsightCardContent, type TransferTarget } from '../client.js';
import { ADDITIVE, ADDITIVE_IDEMPOTENT, IRREVERSIBLE } from '../lib/annotations.js';
import { HttpError, ToolError } from '../lib/errors.js';
import { cleanOutgoing, untrusted } from '../lib/format.js';
import { normalizeE164 } from '../lib/phone.js';
import { addTool } from '../lib/tool.js';
import { listAllTags } from './calls.js';
import type { ToolContext } from './context.js';
import { hasEmoji, id } from './shared.js';

export const MAX_NOTES_PER_CALL = 5;
const INSIGHT_CARD_MAX_BYTES = 10_000;
const INSIGHT_SHORT_TEXT_VISIBLE = 30;

const TagRef = z.object({ id: z.number().int(), name: z.string() });

export function registerCallActionTools(server: McpServer, ctx: ToolContext): void {
  addTool(
    server,
    {
      name: 'aircall_call_tag',
      title: 'Tag an Aircall call',
      description: [
        'Adds one or more existing tags to a call, so the team can see at a glance that, for example, a missed caller was called back.',
        'Give tags by exact name (case-insensitive) or by numeric ID; tags already on the call are skipped and reported. Unknown names are refused with the list of available tags, because this server does not create tags.',
        'Tags can be removed later in the Aircall app. Use aircall_tags_list to see the tags that exist.',
      ].join(' '),
      input: z.strictObject({
        call_id: id('The call to tag.'),
        tags: z
          .array(z.union([z.string().min(1).max(80), z.number().int().positive()]))
          .min(1)
          .max(10)
          .describe('Tag names or IDs to add.'),
      }),
      output: z.object({
        call_id: z.number().int(),
        added: z.array(TagRef),
        already_present: z.array(TagRef),
        tags_now: z.array(TagRef),
      }),
      annotations: ADDITIVE_IDEMPOTENT,
    },
    async (args) => {
      const [call, all] = await Promise.all([ctx.client.getCall(args.call_id), listAllTags(ctx)]);
      const wanted: Array<{ id: number; name: string }> = [];
      const unknown: string[] = [];
      for (const t of args.tags) {
        const match =
          typeof t === 'number'
            ? all.find((x) => x.id === t)
            : all.find((x) => x.name.trim().toLowerCase() === t.trim().toLowerCase()) ??
              (/^\d+$/.test(t.trim()) ? all.find((x) => x.id === Number(t.trim())) : undefined);
        if (match) {
          if (!wanted.some((w) => w.id === match.id)) wanted.push({ id: match.id, name: untrusted(match.name, 80) ?? '' });
        } else unknown.push(String(t));
      }
      if (unknown.length) {
        const names = all.slice(0, 25).map((t) => `"${untrusted(t.name, 40)}" (${t.id})`).join(', ');
        throw new ToolError('invalid_argument', `Unknown tag(s): ${unknown.map((u) => untrusted(u, 40)).join(', ')}.`, {
          hint: all.length ? `Available tags: ${names}${all.length > 25 ? ', ...' : ''}.` : 'No tags exist yet; an admin can create them in the Aircall Dashboard.',
        });
      }
      const existing = new Set((call.tags ?? []).map((t) => t.id));
      const toAdd = wanted.filter((w) => !existing.has(w.id));
      const already = wanted.filter((w) => existing.has(w.id));
      if (toAdd.length) await ctx.client.tagCall(call.id, toAdd.map((t) => t.id));
      const now = [...(call.tags ?? []).map((t) => ({ id: t.id, name: untrusted(t.name, 80) ?? '' })), ...toAdd];
      return { call_id: call.id, added: toAdd, already_present: already, tags_now: now };
    },
    mapAircallError,
  );

  addTool(
    server,
    {
      name: 'aircall_call_comment',
      title: 'Add a note to an Aircall call',
      description: [
        'Adds a note (Aircall calls it a comment) to a call, visible to the team in the call details.',
        `Aircall allows at most ${MAX_NOTES_PER_CALL} notes per call, and notes added through the API cannot be edited or deleted afterwards, so write the note once and keep it factual.`,
        'The tool checks the current note count first and refuses when the call is full. Emojis are removed by Aircall.',
        'Notes are shown in the call details with no author, because the API posts them on behalf of the company.',
      ].join(' '),
      input: z.strictObject({
        call_id: id('The call to add the note to.'),
        text: z.string().min(1).max(5000).describe('The note text. Plain text; emojis are removed by Aircall.'),
      }),
      output: z.object({
        call_id: z.number().int(),
        posted: z.boolean(),
        text_posted: z.string(),
        notes_on_call: z.number().int(),
        notes_remaining: z.number().int(),
        warnings: z.array(z.string()),
      }),
      annotations: ADDITIVE,
    },
    async (args) => {
      const call = await ctx.client.getCall(args.call_id);
      const count = call.comments?.length ?? 0;
      if (count >= MAX_NOTES_PER_CALL) {
        throw new ToolError('conflict', `This call already has ${count} notes, the most Aircall allows.`, {
          hint: 'Notes cannot be edited or deleted through the API. Add the information to the contact instead, or use a tag.',
        });
      }
      const text = cleanOutgoing(args.text).trim();
      if (!text) throw new ToolError('invalid_argument', 'The note is empty after removing invisible characters.');
      const warnings = hasEmoji(text) ? ['Emojis will be removed by Aircall.'] : [];
      await ctx.client.commentCall(call.id, text);
      return {
        call_id: call.id,
        posted: true,
        text_posted: text,
        notes_on_call: count + 1,
        notes_remaining: MAX_NOTES_PER_CALL - count - 1,
        warnings,
      };
    },
    mapAircallError,
  );

  addTool(
    server,
    {
      name: 'aircall_call_transfer',
      title: 'Transfer a live Aircall call',
      description: [
        'Transfers a call that is still in progress to another user, to a team, or to an external phone number. Give exactly one of to_user_id, to_team_id or to_number.',
        'Aircall supports cold (blind) transfers only: the call moves immediately and the current agent drops off, with no announcement. It cannot be undone.',
        'Transfers to an external number only work for inbound calls that have not been answered yet. For team transfers, team_strategy chooses how the team rings (simultaneous, random or longest_idle).',
        'The tool checks the call first and refuses if it has already ended.',
      ].join(' '),
      input: z.strictObject({
        call_id: id('The live call to transfer.'),
        to_user_id: id('Transfer to this user.').optional(),
        to_team_id: id('Transfer to this team.').optional(),
        to_number: z.string().min(3).max(40).optional().describe('Transfer to this external number (E.164). Unanswered inbound calls only.'),
        team_strategy: z
          .enum(['simultaneous', 'random', 'longest_idle'])
          .optional()
          .describe('How the team rings. Only with to_team_id.'),
      }),
      output: z.object({
        call_id: z.number().int(),
        transferred: z.boolean(),
        target: z.object({
          type: z.enum(['user', 'team', 'number']),
          id: z.number().int().nullable(),
          number: z.string().nullable(),
        }),
        note: z.string(),
      }),
      annotations: IRREVERSIBLE,
    },
    async (args) => {
      const given = [args.to_user_id, args.to_team_id, args.to_number].filter((v) => v !== undefined).length;
      if (given !== 1) {
        throw new ToolError('invalid_argument', 'Give exactly one of to_user_id, to_team_id or to_number.');
      }
      if (args.team_strategy && args.to_team_id === undefined) {
        throw new ToolError('invalid_argument', 'team_strategy can only be used with to_team_id.');
      }
      const call = await ctx.client.getCall(args.call_id);
      if (call.status === 'done') {
        throw new ToolError('conflict', 'This call has already ended, so it cannot be transferred.', {
          hint: 'To follow up, start a new call with aircall_call_start_preview.',
        });
      }
      let target: TransferTarget;
      let out: { type: 'user' | 'team' | 'number'; id: number | null; number: string | null };
      if (args.to_user_id !== undefined) {
        target = { user_id: args.to_user_id };
        out = { type: 'user', id: args.to_user_id, number: null };
      } else if (args.to_team_id !== undefined) {
        target = { team_id: args.to_team_id, ...(args.team_strategy ? { dispatching_strategy: args.team_strategy } : {}) };
        out = { type: 'team', id: args.to_team_id, number: null };
      } else {
        if (call.direction !== 'inbound' || call.answered_at !== null) {
          throw new ToolError('not_allowed', 'Aircall only transfers unanswered inbound calls to external numbers.', {
            hint: 'Transfer to a user or team instead.',
          });
        }
        const n = normalizeE164(args.to_number!, 'to_number');
        target = { number: n };
        out = { type: 'number', id: null, number: n };
      }
      try {
        await ctx.client.transferCall(call.id, target);
      } catch (e) {
        if (e instanceof HttpError && e.status === 400) {
          throw new ToolError('conflict', 'Aircall refused the transfer. The call may have just ended, or the target cannot receive it.', {
            hint: 'Check the call with aircall_calls_find.',
            cause: e,
          });
        }
        throw e;
      }
      return { call_id: call.id, transferred: true, target: out, note: 'Cold transfer requested; the call rings the target now.' };
    },
    mapAircallError,
  );

  addTool(
    server,
    {
      name: 'aircall_insight_card_send',
      title: 'Show an insight card on a live call',
      description: [
        'Shows an insight card to the agent on a call that is in progress: a title plus short lines of context, such as the caller\'s last order or open ticket.',
        'Only the agent sees it, inside the Aircall app; the caller does not. It only works on calls that are still live; ended calls are refused.',
        `Aircall shows only about the first ${INSIGHT_SHORT_TEXT_VISIBLE} characters of each line, and the whole card must stay under 10 KB, so keep lines short. Links must be https.`,
      ].join(' '),
      input: z.strictObject({
        call_id: id('The live call.'),
        title: z.string().min(1).max(120).describe('Card title.'),
        title_link: z.url({ protocol: /^https$/ }).optional().describe('Optional https link for the title.'),
        lines: z
          .array(
            z.strictObject({
              label: z.string().max(40).optional(),
              text: z.string().min(1).max(200),
              link: z.url({ protocol: /^https$/ }).optional(),
            }),
          )
          .max(10)
          .default([])
          .describe('Short lines of context, each with an optional label and https link.'),
      }),
      output: z.object({ call_id: z.number().int(), sent: z.boolean(), warnings: z.array(z.string()) }),
      annotations: ADDITIVE,
    },
    async (args) => {
      const contents: InsightCardContent[] = [
        { type: 'title', text: cleanOutgoing(args.title), ...(args.title_link ? { link: args.title_link } : {}) },
        ...args.lines.map((l) => ({
          type: 'shortText' as const,
          text: cleanOutgoing(l.text),
          ...(l.label ? { label: cleanOutgoing(l.label) } : {}),
          ...(l.link ? { link: l.link } : {}),
        })),
      ];
      const size = Buffer.byteLength(JSON.stringify({ contents }), 'utf8');
      if (size >= INSIGHT_CARD_MAX_BYTES) {
        throw new ToolError('invalid_argument', `The card is ${size} bytes; Aircall allows under ${INSIGHT_CARD_MAX_BYTES}.`, {
          hint: 'Use fewer or shorter lines.',
        });
      }
      const call = await ctx.client.getCall(args.call_id);
      if (call.status === 'done') {
        throw new ToolError('conflict', 'This call has ended; insight cards only show on live calls.');
      }
      const warnings = args.lines
        .filter((l) => l.text.length > INSIGHT_SHORT_TEXT_VISIBLE)
        .map((l) => `Line "${l.text.slice(0, 20)}..." is over ${INSIGHT_SHORT_TEXT_VISIBLE} characters and will be cut off.`);
      await ctx.client.sendInsightCard(call.id, contents);
      return { call_id: call.id, sent: true, warnings };
    },
    mapAircallError,
  );
}
