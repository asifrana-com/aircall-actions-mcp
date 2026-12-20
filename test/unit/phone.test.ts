// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { ToolError } from '../../src/lib/errors.js';
import { estimateSmsSegments, matchesCountry, normalizeE164 } from '../../src/lib/phone.js';

describe('normalizeE164', () => {
  it('normalises common formats', () => {
    expect(normalizeE164('+1 (415) 555-0142')).toBe('+14155550142');
    expect(normalizeE164('0044 20 7946 0321')).toBe('+442079460321');
    expect(normalizeE164('+44.20.7946.0321')).toBe('+442079460321');
  });
  it.each(['+14155550142, +14155550143', '+14155550142;+14155550143', '+14155550142 and +14155550143', '+1415555 +1415556', '+14155550142\n+14155550143'])(
    'refuses more than one number: %s',
    (v) => {
      expect(() => normalizeE164(v)).toThrow(/exactly one phone number/);
    },
  );
  it.each(['4155550142', '+0123456789', '+1', 'call me', '+1415555014299999999'])('refuses invalid numbers: %s', (v) => {
    expect(() => normalizeE164(v)).toThrow(ToolError);
  });
});

describe('matchesCountry', () => {
  it('treats US and Canada as one calling code', () => {
    expect(matchesCountry('+14165550100', 'CA')).toBe(true);
    expect(matchesCountry('+14155550100', 'US')).toBe(true);
  });
  it('detects a foreign recipient', () => {
    expect(matchesCountry('+442079460321', 'US')).toBe(false);
  });
  it('returns undefined for unknown countries', () => {
    expect(matchesCountry('+14155550100', 'ZZ')).toBeUndefined();
    expect(matchesCountry('+14155550100', null)).toBeUndefined();
  });
});

describe('estimateSmsSegments', () => {
  it('uses GSM-7 limits for plain text', () => {
    expect(estimateSmsSegments('a'.repeat(160))).toMatchObject({ encoding: 'GSM-7', segments: 1 });
    expect(estimateSmsSegments('a'.repeat(161))).toMatchObject({ encoding: 'GSM-7', segments: 2 });
  });
  it('counts extended GSM characters twice', () => {
    expect(estimateSmsSegments('€'.repeat(80))).toMatchObject({ encoding: 'GSM-7', segments: 1 });
    expect(estimateSmsSegments('€'.repeat(81))).toMatchObject({ encoding: 'GSM-7', segments: 2 });
  });
  it('uses UCS-2 limits for other scripts', () => {
    expect(estimateSmsSegments('ł'.repeat(70))).toMatchObject({ encoding: 'UCS-2', segments: 1 });
    expect(estimateSmsSegments('ł'.repeat(71))).toMatchObject({ encoding: 'UCS-2', segments: 2 });
  });
});
