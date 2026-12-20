// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it, vi } from 'vitest';
import { basicAuth, bearerAuth } from '../../src/client.js';
import { HttpError, NetworkError } from '../../src/lib/errors.js';
import { encodeQuery, HttpClient, retryAfterSeconds } from '../../src/lib/http.js';

function client(fetchImpl: typeof fetch, auth = basicAuth('id', 'tok')) {
  return new HttpClient({ baseUrl: 'https://api.example.test/', auth, userAgent: 'test', fetch: fetchImpl, sleep: async () => {}, maxRetries: 2 });
}

describe('HttpClient', () => {
  it('sends Basic auth, JSON content type on writes, and encodes array queries', async () => {
    const f = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => new Response('{"ok":true}', { status: 200 }));
    await client(f as unknown as typeof fetch).request({ method: 'POST', path: '/v1/x', query: { tags: [1, 2], skip: undefined }, body: { a: 1 } });
    const [url, init] = f.mock.calls[0]!;
    expect(String(url)).toBe('https://api.example.test/v1/x?tags%5B%5D=1&tags%5B%5D=2');
    const h = init!.headers as Record<string, string>;
    expect(h.Authorization).toBe(`Basic ${Buffer.from('id:tok').toString('base64')}`);
    expect(h['Content-Type']).toBe('application/json');
  });

  it('supports Bearer auth with a token function', async () => {
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    await client(f as unknown as typeof fetch, bearerAuth(() => 'fresh')).request({ path: '/v1/ping' });
    expect(((f.mock.calls[0] as unknown[])[1] as RequestInit & { headers: Record<string, string> }).headers.Authorization).toBe('Bearer fresh');
  });

  it('retries GET on 5xx but never repeats a POST after a 5xx', async () => {
    const g = vi.fn().mockResolvedValueOnce(new Response('', { status: 502 })).mockResolvedValueOnce(new Response('{"v":1}', { status: 200 }));
    expect((await client(g).request({ path: '/v1/x' })).data).toEqual({ v: 1 });
    expect(g).toHaveBeenCalledTimes(2);

    const p = vi.fn().mockResolvedValue(new Response('{"error":"boom"}', { status: 500 }));
    await expect(client(p).request({ method: 'POST', path: '/v1/send', body: {} })).rejects.toBeInstanceOf(HttpError);
    expect(p).toHaveBeenCalledTimes(1);
  });

  it('retries a POST after 429 when the wait is short, and gives up on long waits', async () => {
    const p = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '1' } }))
      .mockResolvedValueOnce(new Response('{"id":"m1"}', { status: 200 }));
    expect((await client(p).request({ method: 'POST', path: '/v1/send', body: {} })).data).toEqual({ id: 'm1' });

    const q = vi.fn().mockResolvedValue(new Response('', { status: 429, headers: { 'retry-after': '60' } }));
    const err = await client(q).request({ method: 'POST', path: '/v1/send', body: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).retryAfterSeconds).toBe(60);
    expect(q).toHaveBeenCalledTimes(1);
  });

  it('does not repeat a POST after a network error', async () => {
    const p = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    await expect(client(p).request({ method: 'POST', path: '/v1/send', body: {} })).rejects.toBeInstanceOf(NetworkError);
    expect(p).toHaveBeenCalledTimes(1);
  });
});

describe('helpers', () => {
  it('reads Retry-After and the vendor reset header', () => {
    expect(retryAfterSeconds(new Headers({ 'retry-after': '5' }), undefined, 0)).toBe(5);
    expect(retryAfterSeconds(new Headers({ 'x-aircallapi-reset': '1030' }), 'x-aircallapi-reset', 1_000_000)).toBe(30);
    expect(retryAfterSeconds(new Headers(), 'x-aircallapi-reset', 0)).toBeUndefined();
  });
  it('skips empty query values', () => {
    expect(encodeQuery({ a: '', b: null, c: 0 })).toBe('?c=0');
  });
});
