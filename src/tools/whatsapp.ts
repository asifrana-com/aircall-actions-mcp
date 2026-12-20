// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// WhatsApp through Aircall's agent inbox. Needs Aircall's paid WhatsApp add-on on the line
// and a Meta-verified business; Aircall's guides show OAuth for these endpoints.

import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { mapAircallError, type AcWhatsAppTemplate, type AircallClient } from '../client.js';
import { IRREVERSIBLE, PREVIEW, READ } from '../lib/annotations.js';
import { HttpError, ToolError } from '../lib/errors.js';
import { cleanOutgoing, untrusted } from '../lib/format.js';
import { normalizeE164 } from '../lib/phone.js';
import { addTool } from '../lib/tool.js';
import type { ToolContext } from './context.js';
import { commitOutreach, confirmationTokenInput, issue, previewEnvelope } from './outreach-common.js';
import { contactName, findContactByPhone, id, NumberRef, numberRef, Recipient, resolveNumberId } from './shared.js';

const WA_TEXT_MAX = 4096;
const ONE_RECIPIENT_WA = 'Exactly one recipient per message: lists and bulk sending are refused.';
const BSUID = /^[A-Z]{2}\.[A-Za-z0-9]{6,64}$/;
const ADDON =
  'Needs Aircall\'s paid WhatsApp add-on on the number and a Meta-verified business; Aircall documents these endpoints with OAuth, so an API key may not be accepted.';

/** A WhatsApp recipient: one E.164 number, or one WhatsApp business-scoped user ID. */
export function normalizeWhatsAppRecipient(input: string): string {
  const raw = input.trim();
  if (BSUID.test(raw)) return raw;
  return normalizeE164(raw);
}

/** `1`, `{{1}}` and ` {{ 1 }} ` all become `{{1}}`. */
export function normalizeVarKey(k: string): string {
  const inner = k.trim().replace(/^\{\{\s*/, '').replace(/\s*\}\}$/, '');
  return `{{${inner}}}`;
}

function collectStrings(node: unknown, out: Array<{ key: string; value: string }>, key = '', depth = 0): void {
  if (depth > 6 || node === null || node === undefined) return;
  if (typeof node === 'string') out.push({ key, value: node });
  else if (Array.isArray(node)) node.forEach((n) => collectStrings(n, out, key, depth + 1));
  else if (typeof node === 'object') for (const [k, v] of Object.entries(node)) collectStrings(v, out, k, depth + 1);
}

/** Best-effort: the template body text and its placeholders, from Aircall's template object. */
export function describeTemplate(t: AcWhatsAppTemplate): { body: string | null; variables: string[] } {
  const strings: Array<{ key: string; value: string }> = [];
  collectStrings(t.template, strings);
  const body = strings.find((s) => s.key.toLowerCase() === 'body')?.value ?? strings.find((s) => /\{\{/.test(s.value))?.value ?? null;
  const vars = new Set<string>();
  for (const s of strings) for (const m of s.value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) vars.add(`{{${m[1]}}}`);
  return { body, variables: [...vars] };
}

async function findTemplate(client: AircallClient, numberId: number, templateId: string): Promise<AcWhatsAppTemplate | undefined> {
  let token: string | undefined;
  for (let i = 0; i < 10; i++) {
    const r = await client.listWhatsAppTemplates(numberId, { status: 'APPROVED', limit: 50, ...(token ? { token } : {}) });
    const hit = r.templates.find((t) => String(t.id) === templateId);
    if (hit) return hit;
    const next = r.pageInfo?.nextToken;
    if (next === undefined || next === null || String(next) === token || r.templates.length === 0) return undefined;
    token = String(next);
  }
  return undefined;
}

function whatsappError(e: unknown): never {
  if (e instanceof HttpError && e.status === 422) {
    throw new ToolError('not_allowed', 'WhatsApp refused free text: the 24-hour customer service window is closed.', {
      hint: 'Free text only works within 24 hours of the customer\'s last WhatsApp message. Use an approved template instead (aircall_whatsapp_templates_list), then preview again.',
      cause: e,
    });
  }
  if (e instanceof HttpError && e.status === 404) {
    throw new ToolError('not_found', 'The WhatsApp template was not found on this number, or is no longer approved.', {
      hint: 'List the templates again and preview with a current template ID.',
      cause: e,
    });
  }
  if (e instanceof HttpError && e.status === 403) {
    throw new ToolError('not_allowed', 'Aircall refused WhatsApp for this number or account.', { hint: ADDON, cause: e });
  }
  throw e;
}

const messageShape = {
  to: z.string().min(3).max(80).describe('The one recipient: an E.164 number, or a WhatsApp user ID such as US.13491208655302741918.'),
  text: z.string().min(1).max(WA_TEXT_MAX).optional().describe('Free text. Only allowed within 24 hours of the customer\'s last message.'),
  template_id: z.string().min(1).max(64).optional().describe('ID of an approved template (see aircall_whatsapp_templates_list).'),
  template_variables: z
    .record(z.string().max(20), z.string().max(1000))
    .optional()
    .describe('Values for the template placeholders, keyed "1" or "{{1}}".'),
};

function canonicalMessage(args: { text?: string | undefined; template_id?: string | undefined; template_variables?: Record<string, string> | undefined }) {
  const hasText = args.text !== undefined;
  const hasTemplate = args.template_id !== undefined;
  if (hasText === hasTemplate) throw new ToolError('invalid_argument', 'Give exactly one of text or template_id.');
  if (hasText && args.template_variables) throw new ToolError('invalid_argument', 'template_variables only go with template_id.');
  const vars = args.template_variables
    ? Object.fromEntries(Object.entries(args.template_variables).map(([k, v]) => [normalizeVarKey(k), cleanOutgoing(v)]))
    : null;
  return {
    text: hasText ? cleanOutgoing(args.text!).trim() : null,
    template_id: args.template_id ?? null,
    template_variables: vars,
  };
}

export function registerWhatsAppReadTools(server: McpServer, ctx: ToolContext): void {
  addTool(
    server,
    {
      name: 'aircall_whatsapp_templates_list',
      title: 'List WhatsApp templates and line status',
      description: [
        'Shows whether an Aircall number can send WhatsApp right now (registration status, Meta messaging tier, quality rating, business verification) and lists its approved message templates.',
        'Templates are needed to message a customer who has not written in the last 24 hours; each template lists its placeholders (such as {{1}}) so the right template_variables can be passed to aircall_whatsapp_send_preview.',
        ADDON,
        'Template bodies are written by the business and returned as body_untrusted.',
      ].join(' '),
      input: z.strictObject({
        number_id: id('The WhatsApp number. Defaults to AIRCALL_DEFAULT_NUMBER_ID.').optional(),
        category: z.enum(['MARKETING', 'UTILITY', 'AUTHENTICATION']).optional(),
        limit: z.number().int().min(1).max(50).default(10).describe('Maximum templates to return (1-50). Default 10.'),
        cursor: z.string().max(100).optional().describe('next_cursor from a previous result.'),
      }),
      output: z.object({
        number_id: z.number().int(),
        line: z.object({
          status: z.string().describe('ONLINE, OFFLINE or NOT_REGISTERED.'),
          can_send: z.boolean(),
          messaging_limit_tier: z.string().nullable(),
          quality_rating: z.string().nullable(),
          business_verified: z.boolean().nullable(),
        }),
        templates: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            category: z.string().nullable(),
            language: z.string().nullable(),
            variables: z.array(z.string()),
            body_untrusted: z.string().nullable(),
          }),
        ),
        next_cursor: z.string().nullable(),
        notice: z.string().nullable(),
      }),
      annotations: READ,
    },
    async (args) => {
      const numberId = resolveNumberId(ctx, args.number_id);
      try {
        const [st, list] = await Promise.all([
          ctx.client.getWhatsAppStatus(numberId),
          ctx.client.listWhatsAppTemplates(numberId, {
            status: 'APPROVED',
            limit: args.limit,
            ...(args.category ? { category: args.category } : {}),
            ...(args.cursor ? { token: args.cursor } : {}),
          }),
        ]);
        const next = list.pageInfo?.nextToken;
        const hasMore = next !== undefined && next !== null && list.templates.length >= args.limit;
        return {
          number_id: numberId,
          line: {
            status: st.status,
            can_send: Boolean(st.canSendMessage),
            messaging_limit_tier: st.messagingLimitTier ?? null,
            quality_rating: st.qualityRating ?? null,
            business_verified: st.businessVerificationStatus ? st.businessVerificationStatus === 'VERIFIED' : null,
          },
          templates: list.templates.map((t) => {
            const d = describeTemplate(t);
            return {
              id: String(t.id),
              name: untrusted(t.name, 120) ?? '',
              category: t.category ?? null,
              language: t.language ?? null,
              variables: d.variables,
              body_untrusted: untrusted(d.body, 1000),
            };
          }),
          next_cursor: hasMore ? String(next) : null,
          notice: hasMore ? 'More templates exist. Pass next_cursor to get them.' : null,
        };
      } catch (e) {
        return whatsappError(e);
      }
    },
    mapAircallError,
  );
}

export function registerWhatsAppSendTools(server: McpServer, ctx: ToolContext): void {
  addTool(
    server,
    {
      name: 'aircall_whatsapp_send_preview',
      title: 'Preview a WhatsApp message to one customer',
      description: [
        'Checks and previews a WhatsApp message from an Aircall number to one customer. Nothing is sent by this tool.',
        'Give either free text or an approved template_id with its template_variables. The preview checks that the line can send now, that the template exists and every placeholder has a value, and shows the exact text or filled-in template, the recipient and matching contact, and the sending number. It returns a single-use confirmation_token.',
        'Free text is only delivered within 24 hours of the customer\'s last WhatsApp message; outside that window, use a template. If the user agrees with the preview, call aircall_whatsapp_send_commit with commit_arguments and the token.',
        ADDON,
        ONE_RECIPIENT_WA,
      ].join(' '),
      input: z.strictObject({
        ...messageShape,
        number_id: id('The WhatsApp number to send from. Defaults to AIRCALL_DEFAULT_NUMBER_ID.').optional(),
        user_id: id('Optional agent the message is sent on behalf of. Defaults to AIRCALL_DEFAULT_USER_ID if set.').optional(),
      }),
      output: z.object({
        ...previewEnvelope,
        channel: z.literal('whatsapp'),
        recipient: Recipient,
        from: z.object({ number: NumberRef, user_id: z.number().int().nullable() }),
        message: z.object({
          kind: z.enum(['text', 'template']),
          text_exact: z.string().nullable().describe('Free text exactly as it will be sent.'),
          template: z
            .object({
              id: z.string(),
              name: z.string(),
              language: z.string().nullable(),
              variables: z.record(z.string(), z.string()),
              rendered_untrusted: z.string().nullable().describe('Template body with the variables filled in, when the body is available.'),
            })
            .nullable(),
        }),
        commit_arguments: z
          .object({
            to: z.string(),
            number_id: z.number().int(),
            user_id: z.number().int().nullable(),
            text: z.string().nullable(),
            template_id: z.string().nullable(),
            template_variables: z.record(z.string(), z.string()).nullable(),
          })
          .nullable(),
      }),
      annotations: PREVIEW,
    },
    async (args) => {
      const to = normalizeWhatsAppRecipient(args.to);
      const numberId = resolveNumberId(ctx, args.number_id);
      const userId = args.user_id ?? ctx.config.defaultUserId ?? null;
      const msg = canonicalMessage(args);
      const blockers: string[] = [];
      const warnings: string[] = [];
      try {
        const [number, status, contact, template] = await Promise.all([
          ctx.client.getNumber(numberId),
          ctx.client.getWhatsAppStatus(numberId),
          to.startsWith('+') ? findContactByPhone(ctx, to) : Promise.resolve(null),
          msg.template_id ? findTemplate(ctx.client, numberId, msg.template_id) : Promise.resolve(undefined),
        ]);
        if (!status.canSendMessage) blockers.push(`This number cannot send WhatsApp right now (status ${status.status}).`);
        let rendered: string | null = null;
        if (msg.template_id) {
          if (!template) {
            blockers.push(`No approved template with ID ${msg.template_id} on number ${numberId}. Use aircall_whatsapp_templates_list.`);
          } else {
            const d = describeTemplate(template);
            const given = msg.template_variables ?? {};
            const missing = d.variables.filter((v) => !(v in given) || !given[v]);
            const extra = Object.keys(given).filter((k) => !d.variables.includes(k));
            if (missing.length) blockers.push(`Missing template variables: ${missing.join(', ')}.`);
            if (extra.length && d.variables.length) blockers.push(`Unknown template variables: ${extra.join(', ')}.`);
            if (d.body) rendered = untrusted(d.body.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k: string) => given[`{{${k}}}`] ?? m), 2000);
          }
        } else {
          if (!msg.text) blockers.push('The text is empty after removing invisible characters.');
          warnings.push('Free text is only delivered if the customer wrote to this number on WhatsApp in the last 24 hours; otherwise Aircall refuses it and a template is needed.');
        }
        const canonical = { to, number_id: numberId, user_id: userId, ...msg };
        const tok = issue(ctx, 'whatsapp_send', canonical, blockers);
        const who = contact ? `${to} (${contactName(contact)})` : to;
        const what = msg.template_id ? `template ${template ? `"${untrusted(template.name, 60)}"` : msg.template_id}` : 'a free-text message';
        return {
          ...tok,
          summary: `Send ${what} on WhatsApp to ${who} from ${untrusted(number.name, 80)} (${number.digits}).`,
          warnings,
          blockers,
          outreach_remaining: ctx.guard.remaining(),
          channel: 'whatsapp' as const,
          recipient: { number: to, contact_id: contact?.id ?? null, contact_name_untrusted: contact ? contactName(contact) : null },
          from: { number: numberRef(number), user_id: userId },
          message: {
            kind: msg.template_id ? ('template' as const) : ('text' as const),
            text_exact: msg.text,
            template:
              msg.template_id && template
                ? {
                    id: String(template.id),
                    name: untrusted(template.name, 120) ?? '',
                    language: template.language ?? null,
                    variables: msg.template_variables ?? {},
                    rendered_untrusted: rendered,
                  }
                : null,
          },
          commit_arguments: tok.ready ? canonical : null,
        };
      } catch (e) {
        return whatsappError(e);
      }
    },
    mapAircallError,
  );

  addTool(
    server,
    {
      name: 'aircall_whatsapp_send_commit',
      title: 'Send the previewed WhatsApp message',
      description: [
        'Sends the WhatsApp message that aircall_whatsapp_send_preview prepared, after the user has approved it.',
        'Pass the preview\'s commit_arguments unchanged plus its confirmation_token; the token is single-use, expires after a few minutes, and is refused if anything differs from the preview.',
        'If the 24-hour window has closed, Aircall refuses free text and the error says to use a template. The message appears in the number\'s Aircall inbox.',
        ADDON,
        ONE_RECIPIENT_WA,
      ].join(' '),
      input: z.strictObject({
        to: messageShape.to,
        number_id: id('The sending number from the preview.'),
        user_id: id('The agent from the preview, if any.').nullable().optional(),
        text: z.string().min(1).max(WA_TEXT_MAX).nullable().optional(),
        template_id: z.string().min(1).max(64).nullable().optional(),
        template_variables: z.record(z.string().max(20), z.string().max(1000)).nullable().optional(),
        confirmation_token: confirmationTokenInput,
      }),
      output: z.object({
        sent: z.boolean(),
        channel: z.literal('whatsapp'),
        to: z.string(),
        number_id: z.number().int(),
        message_id: z.string().nullable(),
      }),
      annotations: IRREVERSIBLE,
    },
    async (args) => {
      const to = normalizeWhatsAppRecipient(args.to);
      const userId = args.user_id ?? null;
      const msg = canonicalMessage({
        text: args.text ?? undefined,
        template_id: args.template_id ?? undefined,
        template_variables: args.template_variables ?? undefined,
      });
      const canonical = { to, number_id: args.number_id, user_id: userId, ...msg };
      const content = msg.text ?? `${msg.template_id}:${JSON.stringify(msg.template_variables ?? {})}`;
      let res: Record<string, unknown>;
      try {
        res = await commitOutreach(ctx, 'whatsapp_send', canonical, args.confirmation_token, { channel: 'whatsapp', recipient: to, content }, () =>
          ctx.client.sendWhatsApp({
            lineId: args.number_id,
            externalNumber: to,
            ...(userId !== null ? { agentId: userId } : {}),
            ...(msg.text !== null
              ? { text: msg.text }
              : {
                  templateParams: {
                    id: msg.template_id!,
                    body: Object.entries(msg.template_variables ?? {}).map(([key, value]) => ({ key, value })),
                  },
                }),
          }),
        );
      } catch (e) {
        return whatsappError(e);
      }
      const rid = res && typeof res === 'object' ? (res.id ?? res.messageId ?? null) : null;
      return { sent: true, channel: 'whatsapp' as const, to, number_id: args.number_id, message_id: rid === null ? null : String(rid) };
    },
    mapAircallError,
  );
}

