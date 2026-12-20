// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Reads configuration from environment variables (and a few CLI flags) once at start-up.
// Missing Aircall credentials do not stop the server: tools/list still works for
// inspection, and every tool call explains how to configure credentials.

import { parseLogLevel, type LogLevel } from './lib/log.js';

export type Credentials =
  | { kind: 'basic'; apiId: string; apiToken: string }
  | { kind: 'bearer'; accessToken: string };

export interface Config {
  baseUrl: string;
  credentials: Credentials | undefined;
  /** Both API ID/token and an access token were set; the access token is used. */
  credentialsAmbiguous: boolean;
  defaultNumberId: number | undefined;
  defaultUserId: number | undefined;
  writesEnabled: boolean;
  readOnly: boolean;
  whatsappEnabled: boolean;
  timeoutMs: number;
  outreachLimit: number;
  previewTtlSeconds: number;
  confirmSecret: string | undefined;
  http: {
    enabled: boolean;
    token: string | undefined;
    host: string;
    port: number;
    allowedHosts: string[];
    allowedOrigins: string[];
  };
  logLevel: LogLevel;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const TRUE = new Set(['1', 'true', 'yes', 'on']);
const FALSE = new Set(['0', 'false', 'no', 'off']);

function bool(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const raw = env[name]?.trim().toLowerCase();
  if (raw === undefined || raw === '') return fallback;
  if (TRUE.has(raw)) return true;
  if (FALSE.has(raw)) return false;
  throw new ConfigError(`${name} must be true or false.`);
}

function int(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ConfigError(`${name} must be a whole number between ${min} and ${max}.`);
  }
  return n;
}

function optionalId(env: NodeJS.ProcessEnv, name: string): number | undefined {
  const raw = env[name]?.trim();
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) throw new ConfigError(`${name} must be a positive numeric Aircall ID.`);
  return n;
}

function list(env: NodeJS.ProcessEnv, name: string): string[] {
  return (env[name] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function validateBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError('AIRCALL_BASE_URL is not a valid URL.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.has(url.hostname))) {
    throw new ConfigError('AIRCALL_BASE_URL must use https (plain http is only allowed for localhost test servers).');
  }
  if (url.username || url.password) throw new ConfigError('AIRCALL_BASE_URL must not contain credentials.');
  return url.toString().replace(/\/+$/, '');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, argv: readonly string[] = []): Config {
  const apiId = env.AIRCALL_API_ID?.trim();
  const apiToken = env.AIRCALL_API_TOKEN?.trim();
  const accessToken = env.AIRCALL_ACCESS_TOKEN?.trim();
  let credentials: Credentials | undefined;
  if (accessToken) credentials = { kind: 'bearer', accessToken };
  else if (apiId && apiToken) credentials = { kind: 'basic', apiId, apiToken };
  else if (apiId || apiToken) {
    throw new ConfigError('Set both AIRCALL_API_ID and AIRCALL_API_TOKEN (or AIRCALL_ACCESS_TOKEN for OAuth).');
  }

  const readOnly = argv.includes('--read-only') || bool(env, 'READ_ONLY', false);
  const httpEnabled = argv.includes('--http') || bool(env, 'MCP_HTTP', false);

  return {
    baseUrl: validateBaseUrl(env.AIRCALL_BASE_URL?.trim() || 'https://api.aircall.io'),
    credentials,
    credentialsAmbiguous: Boolean(accessToken && (apiId || apiToken)),
    defaultNumberId: optionalId(env, 'AIRCALL_DEFAULT_NUMBER_ID'),
    defaultUserId: optionalId(env, 'AIRCALL_DEFAULT_USER_ID'),
    writesEnabled: !readOnly && bool(env, 'AIRCALL_ENABLE_WRITES', false),
    readOnly,
    whatsappEnabled: bool(env, 'AIRCALL_WHATSAPP', true),
    timeoutMs: int(env, 'AIRCALL_TIMEOUT_MS', 15_000, 1_000, 120_000),
    outreachLimit: int(env, 'AIRCALL_OUTREACH_LIMIT', 10, 1, 30),
    previewTtlSeconds: int(env, 'AIRCALL_PREVIEW_TTL_SECONDS', 600, 60, 1800),
    confirmSecret: env.MCP_CONFIRM_SECRET?.trim() || undefined,
    http: {
      enabled: httpEnabled,
      token: env.MCP_HTTP_TOKEN?.trim() || undefined,
      host: env.MCP_HTTP_HOST?.trim() || '127.0.0.1',
      port: int(env, 'MCP_HTTP_PORT', 3000, 1, 65_535),
      allowedHosts: list(env, 'MCP_HTTP_ALLOWED_HOSTS'),
      allowedOrigins: list(env, 'MCP_HTTP_ALLOWED_ORIGINS'),
    },
    logLevel: parseLogLevel(env.LOG_LEVEL, 'info'),
  };
}
