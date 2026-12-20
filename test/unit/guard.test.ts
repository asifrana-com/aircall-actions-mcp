// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { OutreachGuard } from '../../src/lib/guard.js';

describe('OutreachGuard', () => {
  it('caps actions per rolling window', () => {
    let now = 0;
    const g = new OutreachGuard({ limit: 2, windowMs: 60_000, now: () => now });
    g.record('sms', '+1', 'a');
    g.record('sms', '+2', 'b');
    expect(g.remaining()).toBe(0);
    expect(() => g.check('sms', '+3', 'c')).toThrow(/Outreach limit/);
    now = 60_001;
    expect(() => g.check('sms', '+3', 'c')).not.toThrow();
    expect(g.remaining()).toBe(2);
  });

  it('blocks an identical action within the duplicate window, then allows it', () => {
    let now = 0;
    const g = new OutreachGuard({ limit: 10, duplicateWindowMs: 120_000, now: () => now });
    g.record('sms', '+1', 'hello');
    expect(() => g.check('sms', '+1', 'hello')).toThrow(/duplicate|just done/);
    expect(() => g.check('sms', '+1', 'different')).not.toThrow();
    expect(() => g.check('whatsapp', '+1', 'hello')).not.toThrow();
    now = 120_001;
    expect(() => g.check('sms', '+1', 'hello')).not.toThrow();
  });

  it('forget() clears the duplicate marker but keeps the slot used', () => {
    const g = new OutreachGuard({ limit: 1 });
    g.record('sms', '+1', 'x');
    g.forget('sms', '+1', 'x');
    expect(g.remaining()).toBe(0);
  });
});
