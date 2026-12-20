// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Shared pieces of the preview-then-commit tools that contact customers.

import { z } from 'zod';
import { HttpError, ToolError } from '../lib/errors.js';
import type { ToolContext } from './context.js';

export const previewEnvelope = {
  ready: z.boolean().describe('True when nothing blocks the action and a confirmation_token was issued.'),
  summary: z.string().describe('One sentence saying exactly who is contacted, from where, and how.'),
  warnings: z.array(z.string()).describe('Things that may make Aircall refuse or change the result.'),
  blockers: z.array(z.string()).describe('Problems that must be fixed first; no token is issued while any exist.'),
  confirmation_token: z
    .string()
    .nullable()
    .describe('Single-use token for the matching commit tool; tied to these exact arguments.'),
  expires_at: z.string().nullable(),
  outreach_remaining: z
    .number()
    .int()
    .describe('Contact actions this server still allows in the current 10-minute window.'),
};

export const confirmationTokenInput = z
  .string()
  .min(10)
  .max(200)
  .describe('The confirmation_token returned by the matching preview tool, unchanged.');

export function issue(
  ctx: ToolContext,
  action: string,
  canonical: Record<string, unknown>,
  blockers: string[],
): { confirmation_token: string | null; expires_at: string | null; ready: boolean } {
  if (blockers.length) return { confirmation_token: null, expires_at: null, ready: false };
  const t = ctx.confirmer.issue(action, canonical);
  return { confirmation_token: t.token, expires_at: t.expiresAt, ready: true };
}

/**
 * Verifies the token, applies the outreach guard, consumes the token and runs the action.
 * Check, consume and guard happen synchronously, so two parallel commits cannot both pass.
 */
export async function commitOutreach<T>(
  ctx: ToolContext,
  action: string,
  canonical: Record<string, unknown>,
  token: string,
  guardKey: { channel: string; recipient: string; content: string },
  run: () => Promise<T>,
): Promise<T> {
  if (!ctx.config.writesEnabled) {
    throw new ToolError('not_allowed', 'Write tools are disabled on this server.');
  }
  const { nonce, exp } = ctx.confirmer.check(action, canonical, token);
  ctx.guard.check(guardKey.channel, guardKey.recipient, guardKey.content);
  ctx.confirmer.consume(nonce, exp);
  ctx.guard.record(guardKey.channel, guardKey.recipient, guardKey.content);
  ctx.logger.info('outreach committed', { action, channel: guardKey.channel });
  try {
    return await run();
  } catch (e) {
    // A 4xx means Aircall refused and nothing was sent; allow a corrected retry.
    if (e instanceof HttpError && e.status >= 400 && e.status < 500) {
      ctx.guard.forget(guardKey.channel, guardKey.recipient, guardKey.content);
    }
    throw e;
  }
}
