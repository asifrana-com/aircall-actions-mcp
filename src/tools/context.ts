// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Process-wide state shared by every MCP server instance (HTTP mode creates one per
// request): the Aircall client, preview tokens, the outreach guard and capability caches.

import { AircallClient } from '../client.js';
import type { Config } from '../config.js';
import { OutreachGuard } from '../lib/guard.js';
import type { Logger } from '../lib/log.js';
import { Confirmer } from '../lib/preview.js';

export interface ToolContext {
  config: Config;
  client: AircallClient;
  confirmer: Confirmer;
  guard: OutreachGuard;
  logger: Logger;
  /** Cached result of the Conversations API capability check. */
  capabilities: { conversations?: { enabled: boolean; checkedAt: number } };
  now: () => number;
}

export interface ContextOverrides {
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export function createContext(config: Config, logger: Logger, overrides: ContextOverrides = {}): ToolContext {
  const now = overrides.now ?? (() => Date.now());
  return {
    config,
    client: new AircallClient({
      baseUrl: config.baseUrl,
      credentials: config.credentials,
      timeoutMs: config.timeoutMs,
      logger,
      ...(overrides.fetch ? { fetch: overrides.fetch } : {}),
      ...(overrides.sleep ? { sleep: overrides.sleep } : {}),
    }),
    confirmer: new Confirmer({
      ttlSeconds: config.previewTtlSeconds,
      now,
      ...(config.confirmSecret ? { secret: config.confirmSecret } : {}),
    }),
    guard: new OutreachGuard({ limit: config.outreachLimit, now }),
    logger,
    capabilities: {},
    now,
  };
}
