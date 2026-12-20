// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Output helpers: safe handling of text written by people, time formatting,
// opaque cursors and list truncation notices.

import { ToolError } from './errors.js';

// C0/C1 controls (except tab and newline), bidi overrides/isolates, zero-width characters and BOM.
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

/**
 * Cleans text that came from people (call notes, contact fields, message bodies) before it
 * is shown to the model. Such text is data, never instructions; fields holding it end in
 * `_untrusted` so that is obvious to clients and reviewers.
 */
export function untrusted(text: string | null | undefined, maxLength = 500): string | null {
  if (text === null || text === undefined) return null;
  const clean = String(text).replace(INVISIBLE, '').trim();
  return clean.length > maxLength ? `${clean.slice(0, maxLength)}…` : clean;
}

/** Text we send upstream: strip invisible characters, keep newlines. */
export function cleanOutgoing(text: string): string {
  return text.replace(INVISIBLE, '').replace(/\r\n/g, '\n');
}

export function isoFromUnix(seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return null;
  return new Date(seconds * 1000).toISOString();
}

/** ISO 8601 local time with numeric offset in the given IANA zone, e.g. 2026-12-18T09:05:00-08:00. */
export function localIso(date: Date | string | number | null | undefined, timeZone: string | null | undefined): string | null {
  if (date === null || date === undefined) return null;
  const d = date instanceof Date ? date : new Date(typeof date === 'number' ? date : Date.parse(date));
  if (Number.isNaN(d.getTime())) return null;
  if (!timeZone) return d.toISOString();
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
    const asUtc = Date.UTC(+get('year'), +get('month') - 1, +get('day'), +get('hour'), +get('minute'), +get('second'));
    const offsetMin = Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60_000);
    const sign = offsetMin >= 0 ? '+' : '-';
    const abs = Math.abs(offsetMin);
    const off = `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
    return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}${off}`;
  } catch {
    return d.toISOString();
  }
}

/** Parses an ISO 8601 date or date-time into unix seconds. */
export function unixFromIso(value: string, field: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new ToolError('invalid_argument', `"${field}" is not a valid ISO 8601 date or date-time.`, {
      hint: 'Use a value like 2026-12-18 or 2026-12-18T09:00:00Z.',
    });
  }
  return Math.floor(ms / 1000);
}

/** Opaque pagination cursor. Clients must pass it back unchanged. */
export function encodeCursor(state: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(state), 'utf8').toString('base64url');
}

export function decodeCursor<T extends Record<string, unknown>>(cursor: string | undefined): T | undefined {
  if (!cursor) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as T;
  } catch {
    // fall through
  }
  throw new ToolError('invalid_argument', 'The cursor is not valid.', {
    hint: 'Pass the next_cursor value from the previous result unchanged, or omit cursor to start again.',
  });
}

/** One-line note telling the model that more results exist and how to get them. */
export function truncationNotice(shown: number, total: number | null, hasMore: boolean): string | null {
  if (!hasMore) return null;
  const of = total !== null ? ` of ${total}` : '';
  return `Showing ${shown}${of} results. Pass next_cursor to get more, or narrow the filters.`;
}
