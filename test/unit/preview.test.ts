// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { canonicalJson, Confirmer } from '../../src/lib/preview.js';

describe('canonicalJson', () => {
  it('is independent of key order and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: undefined } })).toBe(canonicalJson({ a: { d: [1, 2] }, b: 1 }));
  });
});

describe('Confirmer', () => {
  const args = { to: '+14155550142', text: 'Hi', number_id: 1001 };

  it('accepts the same action and arguments once', () => {
    const c = new Confirmer({ secret: 's'.repeat(32) });
    const { token } = c.issue('sms_send', args);
    const { nonce, exp } = c.check('sms_send', { number_id: 1001, text: 'Hi', to: '+14155550142' }, token);
    c.consume(nonce, exp);
    expect(() => c.check('sms_send', args, token)).toThrow(/already used/);
  });

  it('refuses changed arguments or a different action', () => {
    const c = new Confirmer();
    const { token } = c.issue('sms_send', args);
    expect(() => c.check('sms_send', { ...args, to: '+14155550143' }, token)).toThrow(/does not match/);
    expect(() => c.check('sms_send', { ...args, text: 'Hi!' }, token)).toThrow(/does not match/);
    expect(() => c.check('whatsapp_send', args, token)).toThrow(/does not match/);
  });

  it('expires tokens', () => {
    let now = 1_800_000_000_000;
    const c = new Confirmer({ ttlSeconds: 60, now: () => now });
    const { token } = c.issue('call_start', args);
    now += 61_000;
    expect(() => c.check('call_start', args, token)).toThrow(/expired/);
  });

  it('rejects malformed and forged tokens', () => {
    const c = new Confirmer();
    expect(() => c.check('sms_send', args, 'nonsense')).toThrow(/malformed/);
    const { token } = c.issue('sms_send', args);
    const forged = token.slice(0, -4) + 'AAAA';
    expect(() => c.check('sms_send', args, forged)).toThrow(/does not match/);
  });

  it('shares tokens between instances only with the same secret', () => {
    const a = new Confirmer({ secret: 'x'.repeat(32) });
    const b = new Confirmer({ secret: 'x'.repeat(32) });
    const other = new Confirmer({ secret: 'y'.repeat(32) });
    const { token } = a.issue('sms_send', args);
    expect(() => b.check('sms_send', args, token)).not.toThrow();
    expect(() => other.check('sms_send', args, token)).toThrow();
  });
});
