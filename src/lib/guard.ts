// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Outreach guard: stops this server being used for bulk or automated contact.
// - A rolling-window cap on customer-contacting actions per process.
// - A duplicate check: the same channel, recipient and content within a short window.
// The guard is deliberately in-process and simple; it is a safety net, not a quota system.

import { createHash } from 'node:crypto';
import { ToolError } from './errors.js';

export interface OutreachGuardOptions {
  limit: number;
  windowMs?: number;
  duplicateWindowMs?: number;
  now?: () => number;
}

export class OutreachGuard {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly dupMs: number;
  private readonly now: () => number;
  private events: number[] = [];
  private readonly recent = new Map<string, number>();

  constructor(opts: OutreachGuardOptions) {
    this.limit = opts.limit;
    this.windowMs = opts.windowMs ?? 10 * 60_000;
    this.dupMs = opts.duplicateWindowMs ?? 120_000;
    this.now = opts.now ?? (() => Date.now());
  }

  private key(channel: string, recipient: string, content: string): string {
    return createHash('sha256').update(`${channel}|${recipient}|${content}`).digest('hex');
  }

  private prune(t: number): void {
    this.events = this.events.filter((e) => t - e < this.windowMs);
    for (const [k, at] of this.recent) if (t - at >= this.dupMs) this.recent.delete(k);
  }

  /** Remaining actions in the current window (for previews). */
  remaining(): number {
    this.prune(this.now());
    return Math.max(0, this.limit - this.events.length);
  }

  /** Throws if the action would exceed the cap or repeat a very recent one. Does not record. */
  check(channel: string, recipient: string, content: string): void {
    const t = this.now();
    this.prune(t);
    if (this.events.length >= this.limit) {
      const oldest = this.events[0] ?? t;
      const waitS = Math.ceil((this.windowMs - (t - oldest)) / 1000);
      throw new ToolError(
        'rate_limited',
        `Outreach limit reached: at most ${this.limit} calls or messages per ${Math.round(this.windowMs / 60_000)} minutes from this server.`,
        {
          hint: `This server is for one-to-one follow-ups, not bulk sending. The next slot opens in about ${waitS} s.`,
        },
      );
    }
    if (this.recent.has(this.key(channel, recipient, content))) {
      throw new ToolError('conflict', 'The same contact action to the same recipient was just done.', {
        hint: 'This looks like a duplicate. Check the call or message history before trying again.',
      });
    }
  }

  /**
   * Forgets the duplicate marker for an action that certainly did not happen (the API
   * refused it), so a corrected retry is not blocked. The rate-limit slot stays used.
   */
  forget(channel: string, recipient: string, content: string): void {
    this.recent.delete(this.key(channel, recipient, content));
  }

  /** Records an attempted action. */
  record(channel: string, recipient: string, content: string): void {
    const t = this.now();
    this.events.push(t);
    this.recent.set(this.key(channel, recipient, content), t);
  }
}
