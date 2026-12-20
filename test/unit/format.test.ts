// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, localIso, truncationNotice, unixFromIso, untrusted } from '../../src/lib/format.js';

describe('untrusted', () => {
  it('strips control, bidi and zero-width characters', () => {
    expect(untrusted('Hi\u202e there\u200b\u0007!')).toBe('Hi there!');
  });
  it('keeps newlines and truncates long text', () => {
    expect(untrusted('a\nb')).toBe('a\nb');
    expect(untrusted('x'.repeat(20), 5)).toBe('xxxxx…');
  });
  it('passes null through', () => {
    expect(untrusted(null)).toBeNull();
  });
});

describe('time helpers', () => {
  it('formats local time with the zone offset', () => {
    const t = Date.UTC(2026, 11, 18, 17, 0, 0);
    expect(localIso(t, 'America/Los_Angeles')).toBe('2026-12-18T09:00:00-08:00');
    expect(localIso(t, 'Europe/London')).toBe('2026-12-18T17:00:00+00:00');
    expect(localIso(Date.UTC(2026, 6, 1, 12), 'Europe/London')).toBe('2026-07-01T13:00:00+01:00');
  });
  it('parses ISO dates and rejects bad ones', () => {
    expect(unixFromIso('2026-12-18T00:00:00Z', 'since')).toBe(Date.UTC(2026, 11, 18) / 1000);
    expect(() => unixFromIso('yesterday', 'since')).toThrow(/ISO 8601/);
  });
});

describe('cursors', () => {
  it('round-trips and rejects garbage', () => {
    expect(decodeCursor(encodeCursor({ p: 3, i: 7 }))).toEqual({ p: 3, i: 7 });
    expect(decodeCursor(undefined)).toBeUndefined();
    expect(() => decodeCursor('%%%')).toThrow(/cursor/);
  });
  it('explains truncation', () => {
    expect(truncationNotice(10, 42, true)).toMatch(/Showing 10 of 42/);
    expect(truncationNotice(10, null, false)).toBeNull();
  });
});
