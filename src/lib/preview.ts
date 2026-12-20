// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Preview-then-commit confirmation tokens.
//
// A preview tool validates the request, shows exactly what would happen, and returns a
// short-lived token. The matching commit tool must receive the same arguments plus that
// token. The token is an HMAC over the action name, the canonical arguments, an expiry and
// a nonce, so changing any argument (recipient, text, from-number) invalidates it.
// Tokens are single-use within the process.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ToolError } from './errors.js';

const PREFIX = 'ac1';

/** Stable JSON: sorted keys, `undefined` dropped, so equal arguments always hash the same. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export interface ConfirmerOptions {
  /** Shared secret; random per process if not given (tokens then only work in this process). */
  secret?: string;
  ttlSeconds?: number;
  now?: () => number;
}

export interface IssuedToken {
  token: string;
  expiresAt: string;
}

export class Confirmer {
  private readonly key: Buffer;
  private readonly ttl: number;
  private readonly now: () => number;
  /** nonce -> expiry (ms). Pruned on every use. */
  private readonly used = new Map<string, number>();

  constructor(opts: ConfirmerOptions = {}) {
    this.key = opts.secret ? Buffer.from(opts.secret, 'utf8') : randomBytes(32);
    this.ttl = opts.ttlSeconds ?? 600;
    this.now = opts.now ?? (() => Date.now());
  }

  get ttlSeconds(): number {
    return this.ttl;
  }

  private sign(action: string, args: Record<string, unknown>, exp: number, nonce: string): string {
    return createHmac('sha256', this.key)
      .update(`${PREFIX}|${action}|${exp}|${nonce}|${canonicalJson(args)}`)
      .digest('base64url')
      .slice(0, 32);
  }

  issue(action: string, args: Record<string, unknown>): IssuedToken {
    const exp = Math.floor(this.now() / 1000) + this.ttl;
    const nonce = randomBytes(9).toString('base64url');
    const sig = this.sign(action, args, exp, nonce);
    return { token: `${PREFIX}.${exp}.${nonce}.${sig}`, expiresAt: new Date(exp * 1000).toISOString() };
  }

  /**
   * Checks the token against the action and arguments without consuming it.
   * Throws a ToolError explaining what to do when it does not match.
   */
  check(action: string, args: Record<string, unknown>, token: string): { nonce: string; exp: number } {
    // Format: ac1.<exp>.<nonce>.<sig>; base64url never contains '.'.
    const parts = token.trim().split('.');
    if (parts.length !== 4 || parts[0] !== PREFIX) {
      throw new ToolError('confirmation_required', 'The confirmation token is malformed.', {
        hint: 'Run the matching preview tool again and pass its confirmation_token unchanged.',
      });
    }
    const exp = Number(parts[1]);
    const nonce = parts[2] ?? '';
    const sig = parts[3] ?? '';
    if (!Number.isInteger(exp)) {
      throw new ToolError('confirmation_required', 'The confirmation token is malformed.', {
        hint: 'Run the matching preview tool again and pass its confirmation_token unchanged.',
      });
    }
    this.prune();
    if (exp * 1000 < this.now()) {
      throw new ToolError('confirmation_required', 'The confirmation token has expired.', {
        hint: 'Run the preview tool again, show the new preview to the user, then commit with the new token.',
      });
    }
    const expected = Buffer.from(this.sign(action, args, exp, nonce));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      throw new ToolError(
        'confirmation_required',
        'The confirmation token does not match these arguments. Something changed since the preview (recipient, sender, user, mode or text), or the token belongs to a different action.',
        { hint: 'Run the preview again with the exact arguments you intend to commit, and use its new token.' },
      );
    }
    if (this.used.has(nonce)) {
      throw new ToolError('confirmation_required', 'This confirmation token was already used.', {
        hint: 'Each preview authorises exactly one action. Run the preview again if another one is really intended.',
      });
    }
    return { nonce, exp };
  }

  /** Marks a checked token as used. Call this right before performing the action. */
  consume(nonce: string, exp: number): void {
    this.used.set(nonce, exp * 1000);
  }

  private prune(): void {
    const t = this.now();
    for (const [nonce, exp] of this.used) if (exp < t) this.used.delete(nonce);
  }
}
