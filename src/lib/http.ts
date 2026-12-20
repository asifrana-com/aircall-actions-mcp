// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Small JSON-over-HTTP client with pluggable auth, timeouts and careful retries.
//
// Retry policy:
// - GET, PUT and DELETE (idempotent) retry on network errors, 5xx and 429.
// - POST retries only on 429, because a 429 means the request was not processed.
//   A POST that may have reached the server (timeout, 5xx) is never repeated, so a
//   message or call is never sent twice by accident.
// - Waits honour Retry-After or a vendor reset header, but never longer than
//   `maxRetryWaitMs`; longer waits surface as a rate-limit error instead.

import { HttpError, NetworkError } from './errors.js';
import type { Logger } from './log.js';
import { silentLogger } from './log.js';

/** Supplies the Authorization header. Implementations may refresh tokens. */
export interface AuthProvider {
  readonly kind: string;
  authorization(): string | Promise<string>;
}

export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

export type QueryValue = string | number | boolean | undefined | null | ReadonlyArray<string | number>;

export interface RequestOptions {
  method?: Method;
  path: string;
  query?: Record<string, QueryValue>;
  body?: unknown;
  /** Override the retry decision for this call (defaults by method). */
  retry?: boolean;
}

export interface HttpResponse<T> {
  status: number;
  data: T;
  headers: Headers;
}

export interface HttpClientOptions {
  baseUrl: string;
  auth: AuthProvider;
  userAgent: string;
  timeoutMs?: number;
  maxRetries?: number;
  maxRetryWaitMs?: number;
  /** Header carrying a unix timestamp at which the rate-limit window resets. */
  rateLimitResetHeader?: string;
  fetch?: typeof fetch;
  logger?: Logger;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export function encodeQuery(query: Record<string, QueryValue> | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      for (const v of value) params.append(`${key}[]`, String(v));
    } else {
      params.append(key, String(value));
    }
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

/** Seconds to wait before retrying, from Retry-After or a unix-timestamp reset header. */
export function retryAfterSeconds(headers: Headers, resetHeader: string | undefined, nowMs: number): number | undefined {
  const ra = headers.get('retry-after');
  if (ra) {
    const secs = Number(ra);
    if (Number.isFinite(secs)) return Math.max(0, secs);
    const date = Date.parse(ra);
    if (!Number.isNaN(date)) return Math.max(0, Math.ceil((date - nowMs) / 1000));
  }
  if (resetHeader) {
    const reset = Number(headers.get(resetHeader));
    if (Number.isFinite(reset) && reset > 0) return Math.max(0, Math.ceil(reset - nowMs / 1000));
  }
  return undefined;
}

async function readBody(res: Response): Promise<unknown> {
  if (res.status === 204) return undefined;
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text.slice(0, 500) };
  }
}

export class HttpClient {
  private readonly opts: Required<Omit<HttpClientOptions, 'rateLimitResetHeader'>> & { rateLimitResetHeader?: string };

  constructor(options: HttpClientOptions) {
    this.opts = {
      timeoutMs: 15_000,
      maxRetries: 2,
      maxRetryWaitMs: 8_000,
      fetch: globalThis.fetch.bind(globalThis),
      logger: silentLogger,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      now: () => Date.now(),
      ...options,
      baseUrl: options.baseUrl.replace(/\/+$/, ''),
    };
  }

  get authKind(): string {
    return this.opts.auth.kind;
  }

  async request<T = unknown>(req: RequestOptions): Promise<HttpResponse<T>> {
    const method = req.method ?? 'GET';
    const url = `${this.opts.baseUrl}${req.path}${encodeQuery(req.query)}`;
    const retryable = req.retry ?? method !== 'POST';
    let attempt = 0;
    for (;;) {
      attempt++;
      const headers: Record<string, string> = {
        Accept: 'application/json',
        Authorization: await this.opts.auth.authorization(),
        'User-Agent': this.opts.userAgent,
      };
      // Aircall (and many APIs) require this header on every POST/PUT/DELETE, even with an empty body.
      if (method !== 'GET') headers['Content-Type'] = 'application/json';
      const started = this.opts.now();
      let res: Response;
      try {
        res = await this.opts.fetch(url, {
          method,
          headers,
          body: method === 'GET' || req.body === undefined ? undefined : JSON.stringify(req.body),
          signal: AbortSignal.timeout(this.opts.timeoutMs),
        });
      } catch (err) {
        const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
        this.opts.logger.warn('upstream request failed', { method, path: req.path, attempt, timedOut });
        if (retryable && attempt <= this.opts.maxRetries) {
          await this.opts.sleep(this.backoff(attempt));
          continue;
        }
        throw new NetworkError(timedOut ? 'Upstream request timed out' : 'Upstream request failed', timedOut, err);
      }
      this.opts.logger.debug('upstream response', { method, path: req.path, status: res.status, ms: this.opts.now() - started });

      if (res.ok) {
        return { status: res.status, data: (await readBody(res)) as T, headers: res.headers };
      }

      const body = await readBody(res);
      const wait = retryAfterSeconds(res.headers, this.opts.rateLimitResetHeader, this.opts.now());
      const canRetry =
        attempt <= this.opts.maxRetries &&
        (res.status === 429 || (retryable && res.status >= 500 && res.status !== 501));
      if (canRetry) {
        const waitMs = res.status === 429 ? (wait ?? 1) * 1000 : this.backoff(attempt);
        if (waitMs <= this.opts.maxRetryWaitMs) {
          this.opts.logger.info('retrying upstream request', { method, path: req.path, status: res.status, waitMs });
          await this.opts.sleep(waitMs);
          continue;
        }
      }
      throw new HttpError(res.status, method, req.path, body, wait);
    }
  }

  private backoff(attempt: number): number {
    return Math.min(this.opts.maxRetryWaitMs, 250 * 2 ** (attempt - 1));
  }
}
