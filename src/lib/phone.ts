// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Phone-number handling for one-to-one outreach. Accepts exactly one number and
// normalises it to E.164. Lists are refused on purpose.

import { ToolError } from './errors.js';

const E164 = /^\+[1-9]\d{6,14}$/;

/**
 * Normalises a single phone number to E.164 (`+` and digits). Spaces, dashes, dots and
 * brackets are removed. A leading `00` becomes `+`. Anything that looks like more than one
 * number is rejected, so the tools can never be used for bulk sending.
 */
export function normalizeE164(input: string, field = 'to'): string {
  const raw = input.trim();
  if (/[,;\n|]/.test(raw) || /\s(and|or)\s/i.test(raw) || (raw.match(/\+/g)?.length ?? 0) > 1) {
    throw new ToolError('invalid_argument', `"${field}" must be exactly one phone number.`, {
      hint: 'Send to one recipient at a time. Lists and bulk sending are not supported.',
    });
  }
  let n = raw.replace(/[\s\-().\u00a0]/g, '');
  if (n.startsWith('00')) n = `+${n.slice(2)}`;
  if (!E164.test(n)) {
    throw new ToolError('invalid_argument', `"${field}" is not a valid international phone number.`, {
      hint: 'Use E.164 format with the country code, for example +14155550123.',
    });
  }
  return n;
}

/** Digits only, for comparing numbers written in different formats. */
export function digitsOnly(input: string): string {
  return input.replace(/\D/g, '');
}

/** Masks all but the last 4 digits, for logs. */
export function maskNumber(e164: string): string {
  return e164.length <= 5 ? '***' : `${e164.slice(0, 3)}***${e164.slice(-4)}`;
}

/** Country calling codes for the countries where Aircall sells numbers (enough for a domestic-SMS check). */
const CALLING_CODES: Record<string, string> = {
  US: '1', CA: '1', GB: '44', FR: '33', DE: '49', ES: '34', IT: '39', NL: '31', BE: '32', CH: '41',
  AT: '43', IE: '353', PT: '351', SE: '46', DK: '45', NO: '47', FI: '358', PL: '48', AU: '61', NZ: '64',
  SG: '65', HK: '852', JP: '81', MX: '52', BR: '55', IL: '972', ZA: '27', LU: '352', CZ: '420', RO: '40',
};

/** True when `e164` appears to belong to `country` (ISO-3166 alpha-2). Undefined if unknown. */
export function matchesCountry(e164: string, country: string | undefined | null): boolean | undefined {
  if (!country) return undefined;
  const code = CALLING_CODES[country.toUpperCase()];
  if (!code) return undefined;
  return e164.startsWith(`+${code}`);
}

/** SMS segment estimate: GSM-7 (160 / 153 per part) or UCS-2 (70 / 67 per part). */
export function estimateSmsSegments(text: string): { encoding: 'GSM-7' | 'UCS-2'; characters: number; segments: number } {
  const gsm = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ ÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;
  const isGsm = gsm.test(text);
  // Extended GSM characters take two septets.
  const length = isGsm ? [...text].reduce((n, c) => n + ('^{}\\[~]|€'.includes(c) ? 2 : 1), 0) : [...text].length;
  const single = isGsm ? 160 : 70;
  const multi = isGsm ? 153 : 67;
  const segments = length === 0 ? 0 : length <= single ? 1 : Math.ceil(length / multi);
  return { encoding: isGsm ? 'GSM-7' : 'UCS-2', characters: [...text].length, segments };
}
