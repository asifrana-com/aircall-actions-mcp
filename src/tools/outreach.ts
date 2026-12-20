// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Calls and SMS to one customer at a time, always through preview then commit.

import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { mapAircallError, type AcNumber } from '../client.js';
import { IRREVERSIBLE, PREVIEW } from '../lib/annotations.js';
import { HttpError, ToolError } from '../lib/errors.js';
import { cleanOutgoing, untrusted } from '../lib/format.js';
import { digitsOnly, estimateSmsSegments, matchesCountry, normalizeE164 } from '../lib/phone.js';
import { addTool } from '../lib/tool.js';
import type { ToolContext } from './context.js';
import { commitOutreach, confirmationTokenInput, issue, previewEnvelope } from './outreach-common.js';
import { contactName, findContactByPhone, hasEmoji, id, NumberRef, numberRef, Recipient, resolveNumberId } from './shared.js';

const SMS_MAX = 1600;
const CALL_MODES = ['dial', 'call'] as const;

const ONE_RECIPIENT = 'Exactly one recipient per action: lists, bulk sending and automated dialling are refused.';

function requireUserId(ctx: ToolContext, given: number | undefined): number {
  const u = given ?? ctx.config.defaultUserId;
  if (u === undefined) {
    throw new ToolError('invalid_argument', 'No user_id given and no default user is configured.', {
      hint: 'Pass user_id (see aircall_users_list, which shows who is available), or set AIRCALL_DEFAULT_USER_ID.',
    });
  }
  return u;
}

export function registerOutreachTools(server: McpServer, ctx: ToolContext): void {
  // ------------------------------------------------------------------ calls
  const callArgsShape = {
    to: z.string().min(3).max(40).describe('The one number to call, in E.164 (for example +14155550123).'),
    mode: z
      .enum(CALL_MODES)
      .default('dial')
      .describe('"dial" (default) puts the number on the agent\'s screen and they press call; "call" starts the call in their Workspace straight away.'),
  };

  addTool(
    server,
    {
      name: 'aircall_call_start_preview',
      title: 'Preview a call to one customer',
      description: [
        'Checks and previews a phone call from an Aircall user to one customer, for example to call back a missed caller. Nothing is dialled by this tool.',
        'It resolves the agent (user_id, or AIRCALL_DEFAULT_USER_ID), the Aircall number to call from (number_id, the default number if the agent is on it, or the agent\'s own default), the agent\'s live availability and the matching shared contact, and returns a one-sentence summary, warnings, any blockers and a single-use confirmation_token.',
        'Show the summary to the user. If they agree, call aircall_call_start_commit with commit_arguments and the token. In "dial" mode (default) the number is placed in the agent\'s Aircall Workspace and they press call; in "call" mode the call starts at once. Either way the agent must be available and signed in to the desktop Workspace app.',
        ONE_RECIPIENT,
      ].join(' '),
      input: z.strictObject({
        ...callArgsShape,
        user_id: id('The agent who will make the call. Defaults to AIRCALL_DEFAULT_USER_ID.').optional(),
        number_id: id('The Aircall number to call from ("call" mode). Defaults as described above.').optional(),
      }),
      output: z.object({
        ...previewEnvelope,
        action: z.enum(CALL_MODES),
        recipient: Recipient,
        from: z.object({
          user: z.object({ id: z.number().int(), name: z.string(), availability: z.string().nullable() }),
          number: NumberRef.nullable().describe('null in "dial" mode: the agent picks the line in the app.'),
          number_choice: z.string().describe('Why this number was chosen.'),
        }),
        commit_arguments: z
          .object({ to: z.string(), user_id: z.number().int(), number_id: z.number().int().nullable(), mode: z.enum(CALL_MODES) })
          .nullable(),
      }),
      annotations: PREVIEW,
    },
    async (args) => {
      const to = normalizeE164(args.to);
      const userId = requireUserId(ctx, args.user_id);
      const [user, numbers, availability, contact] = await Promise.all([
        ctx.client.getUser(userId),
        ctx.client.getUserNumbers(userId),
        ctx.client.getUserAvailability(userId).catch((e: unknown) => {
          if (e instanceof HttpError && e.status !== 401) return null;
          throw e;
        }),
        findContactByPhone(ctx, to),
      ]);
      const blockers: string[] = [];
      const warnings: string[] = [];
      let number: AcNumber | undefined;
      let choice: string;
      if (args.number_id !== undefined) {
        number = numbers.find((n) => n.id === args.number_id);
        choice = 'number_id given';
        if (!number && args.mode === 'call') {
          blockers.push(`User ${userId} is not assigned to number ${args.number_id}. Pick one of: ${numbers.map((n) => n.id).join(', ') || 'none'}.`);
        }
      } else if (ctx.config.defaultNumberId !== undefined && numbers.some((n) => n.id === ctx.config.defaultNumberId)) {
        number = numbers.find((n) => n.id === ctx.config.defaultNumberId);
        choice = 'configured default number';
      } else if (user.default_number_id && numbers.some((n) => n.id === user.default_number_id)) {
        number = numbers.find((n) => n.id === user.default_number_id);
        choice = "the agent's default number";
      } else {
        number = numbers[0];
        choice = 'first number assigned to the agent';
      }
      if (!numbers.length) blockers.push(`User ${userId} is not assigned to any Aircall number, so they cannot place calls.`);
      if (number && digitsOnly(number.digits) === digitsOnly(to)) blockers.push('The recipient is the same as the Aircall number.');
      if (availability !== 'available') {
        warnings.push(
          `The agent's availability is "${availability ?? 'unknown'}". Aircall refuses unless they are available, not on a call, and signed in to the desktop Workspace app.`,
        );
      }
      if (args.mode === 'call' && number) warnings.push('In "call" mode the customer\'s phone starts ringing as soon as you commit.');
      const userName = untrusted(user.name, 120) ?? `user ${userId}`;
      const who = contact ? `${to} (${contactName(contact)})` : to;
      const numberId = args.mode === 'call' ? number?.id ?? null : null;
      const summary =
        args.mode === 'call'
          ? `${userName} will call ${who} from ${number ? `${untrusted(number.name, 80)} (${number.digits})` : 'no number'} immediately.`
          : `${who} will be placed in ${userName}'s Aircall Workspace, ready for them to press call from the line they choose.`;
      const canonical = { to, user_id: userId, number_id: numberId, mode: args.mode };
      const tok = issue(ctx, 'call_start', canonical, blockers);
      return {
        ...tok,
        summary,
        warnings,
        blockers,
        outreach_remaining: ctx.guard.remaining(),
        action: args.mode,
        recipient: { number: to, contact_id: contact?.id ?? null, contact_name_untrusted: contact ? contactName(contact) : null },
        from: {
          user: { id: userId, name: userName, availability },
          number: args.mode === 'call' && number ? numberRef(number) : null,
          number_choice: args.mode === 'call' ? choice : 'not used in dial mode',
        },
        commit_arguments: tok.ready ? canonical : null,
      };
    },
    mapAircallError,
  );

  addTool(
    server,
    {
      name: 'aircall_call_start_commit',
      title: 'Start the previewed call',
      description: [
        'Starts the call that aircall_call_start_preview prepared, after the user has seen and approved the preview.',
        'Pass the preview\'s commit_arguments unchanged plus its confirmation_token. The token is single-use, expires after a few minutes, and is refused if any argument differs from the preview; run the preview again in that case.',
        'Aircall answers 405 if the agent is no longer available. The call happens in the agent\'s Aircall Workspace; this tool does not record or listen to it.',
        ONE_RECIPIENT,
      ].join(' '),
      input: z.strictObject({
        ...callArgsShape,
        user_id: id('The agent from the preview.'),
        number_id: id('The number from the preview (required in "call" mode).').nullable().optional(),
        confirmation_token: confirmationTokenInput,
      }),
      output: z.object({
        done: z.boolean(),
        action: z.enum(CALL_MODES),
        to: z.string(),
        user_id: z.number().int(),
        number_id: z.number().int().nullable(),
        message: z.string(),
      }),
      annotations: IRREVERSIBLE,
    },
    async (args) => {
      const to = normalizeE164(args.to);
      const numberId = args.mode === 'call' ? args.number_id ?? null : null;
      if (args.mode === 'call' && numberId === null) {
        throw new ToolError('invalid_argument', 'number_id is required in "call" mode.', { hint: 'Use the preview\'s commit_arguments.' });
      }
      const canonical = { to, user_id: args.user_id, number_id: numberId, mode: args.mode };
      try {
        await commitOutreach(ctx, 'call_start', canonical, args.confirmation_token, { channel: 'call', recipient: to, content: args.mode }, () =>
          args.mode === 'call' ? ctx.client.startCall(args.user_id, numberId!, to) : ctx.client.dial(args.user_id, to),
        );
      } catch (e) {
        if (e instanceof HttpError && e.status === 405) {
          throw new ToolError('conflict', 'Aircall says the agent is not available right now.', {
            hint: 'They must be available, not on a call, and signed in to the desktop Workspace app. Check aircall_users_list, then preview again.',
            cause: e,
          });
        }
        if (e instanceof HttpError && e.status === 400) {
          throw new ToolError('invalid_argument', 'Aircall refused: the number was not found for this agent, or the number to call is invalid.', {
            hint: 'Preview again and check the agent is assigned to the number.',
            cause: e,
          });
        }
        throw e;
      }
      return {
        done: true,
        action: args.mode,
        to,
        user_id: args.user_id,
        number_id: numberId,
        message:
          args.mode === 'call'
            ? 'Call started in the agent\'s Aircall Workspace.'
            : 'Number placed in the agent\'s Aircall Workspace; they press call to dial.',
      };
    },
    mapAircallError,
  );

  // ------------------------------------------------------------------ SMS
  const smsShape = {
    to: z.string().min(3).max(40).describe('The one recipient, in E.164 (for example +14155550123).'),
    text: z.string().min(1).max(SMS_MAX).describe(`The message, plain text, up to ${SMS_MAX} characters.`),
  };

  addTool(
    server,
    {
      name: 'aircall_sms_send_preview',
      title: 'Preview an SMS to one customer',
      description: [
        'Checks and previews an SMS from an Aircall number to one customer. Nothing is sent by this tool.',
        'It shows the exact text that will be sent, the recipient and matching shared contact, the sending number (number_id or AIRCALL_DEFAULT_NUMBER_ID), the estimated number of SMS segments, and warnings such as a recipient in another country (Aircall SMS is domestic only, except between the US and Canada) or US carrier registration still pending. It returns a single-use confirmation_token.',
        'Show the preview to the user; if they agree, call aircall_sms_send_commit with commit_arguments and the token. The message appears in the number\'s Aircall inbox like any agent message. SMS through the API needs the line to have SMS enabled and is not available on every plan.',
        ONE_RECIPIENT,
      ].join(' '),
      input: z.strictObject({
        ...smsShape,
        number_id: id('The Aircall number to send from. Defaults to AIRCALL_DEFAULT_NUMBER_ID.').optional(),
        user_id: id('Optional agent the message is sent on behalf of in the inbox. Defaults to AIRCALL_DEFAULT_USER_ID if set.').optional(),
      }),
      output: z.object({
        ...previewEnvelope,
        channel: z.literal('sms'),
        recipient: Recipient,
        from: z.object({ number: NumberRef.extend({ country: z.string() }), user: z.object({ id: z.number().int(), name: z.string() }).nullable() }),
        text_exact: z.string().describe('Exactly what will be sent.'),
        segments: z.object({ encoding: z.enum(['GSM-7', 'UCS-2']), characters: z.number().int(), segments: z.number().int() }),
        commit_arguments: z
          .object({ to: z.string(), text: z.string(), number_id: z.number().int(), user_id: z.number().int().nullable() })
          .nullable(),
      }),
      annotations: PREVIEW,
    },
    async (args) => {
      const to = normalizeE164(args.to);
      const numberId = resolveNumberId(ctx, args.number_id);
      const userId = args.user_id ?? ctx.config.defaultUserId ?? null;
      const text = cleanOutgoing(args.text).trim();
      const blockers: string[] = [];
      const warnings: string[] = [];
      if (!text) blockers.push('The text is empty after removing invisible characters.');
      const [number, contact, user] = await Promise.all([
        ctx.client.getNumber(numberId),
        findContactByPhone(ctx, to),
        userId !== null ? ctx.client.getUser(userId) : Promise.resolve(null),
      ]);
      if (digitsOnly(number.digits) === digitsOnly(to)) blockers.push('The recipient is the same as the sending number.');
      if (matchesCountry(to, number.country) === false) {
        warnings.push(`The sending number is in ${number.country} and the recipient looks foreign. Aircall SMS is domestic only (US and Canada count as one), so Aircall will probably refuse it.`);
      }
      if (['US', 'CA'].includes(number.country.toUpperCase())) {
        try {
          const reg = await ctx.client.getNumberRegistrationStatus(numberId);
          if (reg.status && !/approved|registered|verified|active/i.test(reg.status)) {
            warnings.push(`Carrier registration status for this number is "${untrusted(reg.status, 40)}"; US carriers may block messages until registration is approved.`);
          }
        } catch (e) {
          if (!(e instanceof HttpError) || e.status === 401) throw e;
        }
      }
      if (hasEmoji(text)) warnings.push('Aircall removes emojis or refuses messages containing them; consider removing them.');
      const segments = estimateSmsSegments(text);
      if (segments.segments > 1) warnings.push(`This is about ${segments.segments} SMS segments (${segments.encoding}); each segment is billed.`);
      const canonical = { to, text, number_id: numberId, user_id: userId };
      const tok = issue(ctx, 'sms_send', canonical, blockers);
      const who = contact ? `${to} (${contactName(contact)})` : to;
      return {
        ...tok,
        summary: `Send ${segments.segments} SMS segment(s) to ${who} from ${untrusted(number.name, 80)} (${number.digits})${user ? ` on behalf of ${untrusted(user.name, 80)}` : ''}.`,
        warnings,
        blockers,
        outreach_remaining: ctx.guard.remaining(),
        channel: 'sms' as const,
        recipient: { number: to, contact_id: contact?.id ?? null, contact_name_untrusted: contact ? contactName(contact) : null },
        from: {
          number: { ...numberRef(number), country: number.country },
          user: user ? { id: user.id, name: untrusted(user.name, 120) ?? '' } : null,
        },
        text_exact: text,
        segments,
        commit_arguments: tok.ready ? canonical : null,
      };
    },
    mapAircallError,
  );

  addTool(
    server,
    {
      name: 'aircall_sms_send_commit',
      title: 'Send the previewed SMS',
      description: [
        'Sends the SMS that aircall_sms_send_preview prepared, after the user has seen and approved the exact text and recipient.',
        'Pass the preview\'s commit_arguments unchanged plus its confirmation_token. The token is single-use, expires after a few minutes, and is refused if the recipient, text, number or user differ from the preview.',
        'Aircall queues the message and returns its ID with status "pending"; delivery happens afterwards. Plan, trial or line limits are reported as clear errors.',
        ONE_RECIPIENT,
      ].join(' '),
      input: z.strictObject({
        ...smsShape,
        number_id: id('The sending number from the preview.'),
        user_id: id('The agent from the preview, if any.').nullable().optional(),
        confirmation_token: confirmationTokenInput,
      }),
      output: z.object({
        sent: z.boolean(),
        channel: z.literal('sms'),
        message_id: z.string().nullable(),
        status: z.string().nullable(),
        to: z.string(),
        number_id: z.number().int(),
        text_sent: z.string(),
      }),
      annotations: IRREVERSIBLE,
    },
    async (args) => {
      const to = normalizeE164(args.to);
      const text = cleanOutgoing(args.text).trim();
      const userId = args.user_id ?? null;
      const canonical = { to, text, number_id: args.number_id, user_id: userId };
      const msg = await commitOutreach(ctx, 'sms_send', canonical, args.confirmation_token, { channel: 'sms', recipient: to, content: text }, () =>
        ctx.client.sendSms(args.number_id, to, text, userId ?? undefined),
      );
      return {
        sent: true,
        channel: 'sms' as const,
        message_id: msg?.id !== undefined ? String(msg.id) : null,
        status: msg?.status ?? null,
        to,
        number_id: args.number_id,
        text_sent: text,
      };
    },
    mapAircallError,
  );
}
