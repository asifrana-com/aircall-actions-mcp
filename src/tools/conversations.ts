// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Close or reopen the Aircall conversation behind a call. This replaces "archive a call",
// which Aircall deprecated. The Conversations API is not enabled on every account, so the
// first use checks for it and the answer is cached for a while.

import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { mapAircallError, type AcConversation } from '../client.js';
import { ADDITIVE_IDEMPOTENT } from '../lib/annotations.js';
import { HttpError, ToolError } from '../lib/errors.js';
import { addTool } from '../lib/tool.js';
import type { ToolContext } from './context.js';
import { id } from './shared.js';

const CAPABILITY_TTL_MS = 10 * 60_000;

function notEnabled(cause?: unknown): ToolError {
  return new ToolError('feature_unavailable', 'The Aircall Conversations API is not enabled for this company.', {
    hint: 'An Aircall admin can ask Aircall Support to enable it. Archiving calls through the API is deprecated, so there is no fallback; tag the call instead (aircall_call_tag).',
    ...(cause ? { cause } : {}),
  });
}

async function guarded<T>(ctx: ToolContext, fn: () => Promise<T>): Promise<T> {
  const cap = ctx.capabilities.conversations;
  if (cap && !cap.enabled && ctx.now() - cap.checkedAt < CAPABILITY_TTL_MS) throw notEnabled();
  try {
    const out = await fn();
    ctx.capabilities.conversations = { enabled: true, checkedAt: ctx.now() };
    return out;
  } catch (e) {
    if (e instanceof HttpError && e.status === 403) {
      ctx.capabilities.conversations = { enabled: false, checkedAt: ctx.now() };
      throw notEnabled(e);
    }
    throw e;
  }
}

const ConversationOut = z.object({
  id: z.number().int(),
  status: z.enum(['opened', 'closed']),
  number_id: z.number().int().nullable(),
  assigned_to_user_id: z.number().int().nullable(),
  closed_at: z.string().nullable(),
  last_engagement_at: z.string().nullable(),
});

function shape(c: AcConversation): z.infer<typeof ConversationOut> {
  return {
    id: c.id,
    status: c.status,
    number_id: c.number_id ?? null,
    assigned_to_user_id: c.assigned_to?.user_id ?? null,
    closed_at: c.closed_at ?? null,
    last_engagement_at: c.last_engagement_at ?? null,
  };
}

export function registerConversationTools(server: McpServer, ctx: ToolContext): void {
  addTool(
    server,
    {
      name: 'aircall_conversation_status_set',
      title: 'Close or reopen an Aircall conversation',
      description: [
        'Marks the work on a call or message thread as done by closing its Aircall conversation, or reopens it. This is how Aircall Workspace marks work done, and it replaces the deprecated "archive call".',
        'Pass call_id to act on the conversation of that call, or conversation_id directly. Closing also unassigns the conversation. The action is idempotent: closing a closed conversation changes nothing and reports changed: false.',
        'The Conversations API is not enabled on every Aircall account; if it is not, the tool says so clearly. by_user_id records which user closed or reopened it; without it, Aircall records the system.',
      ].join(' '),
      input: z.strictObject({
        status: z.enum(['closed', 'opened']).describe('"closed" marks the work done; "opened" reopens it.'),
        call_id: id('Act on the conversation of this call.').optional(),
        conversation_id: id('Act on this conversation.').optional(),
        by_user_id: id('The user recorded as closing or reopening it.').optional(),
      }),
      output: z.object({ changed: z.boolean(), previous_status: z.enum(['opened', 'closed']), conversation: ConversationOut }),
      annotations: ADDITIVE_IDEMPOTENT,
    },
    async (args) => {
      if ((args.call_id === undefined) === (args.conversation_id === undefined)) {
        throw new ToolError('invalid_argument', 'Give exactly one of call_id or conversation_id.');
      }
      const before = await guarded(ctx, async () => {
        if (args.conversation_id !== undefined) return ctx.client.getConversation(args.conversation_id);
        const c = await ctx.client.conversationForCall(args.call_id!);
        if (!c) {
          throw new ToolError('not_found', `Call ${args.call_id} has no conversation.`, {
            hint: 'Check the call ID with aircall_calls_find.',
          });
        }
        return c;
      });
      if (before.status === args.status) {
        return { changed: false, previous_status: before.status, conversation: shape(before) };
      }
      const after = await guarded(ctx, () => ctx.client.setConversationStatus(before.id, args.status, args.by_user_id));
      return { changed: true, previous_status: before.status, conversation: shape(after) };
    },
    mapAircallError,
  );
}
