#!/usr/bin/env node
// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// CLI entry point: stdio by default, Streamable HTTP with --http or MCP_HTTP=1.

import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { ConfigError, loadConfig } from './config.js';
import { createLogger } from './lib/log.js';
import { startHttpServer } from './lib/serve-http.js';
import { createServer } from './server.js';
import { createContext } from './tools/context.js';
import { VERSION } from './version.js';

const HELP = `aircall-actions-mcp ${VERSION}
MCP server that lets an AI assistant act in Aircall: call back customers, send SMS and
WhatsApp (preview then commit, one recipient at a time), tag and note calls.

Usage: aircall-actions-mcp [--http] [--read-only] [--help] [--version]

  --http        Serve Streamable HTTP instead of stdio (needs MCP_HTTP_TOKEN).
  --read-only   Only register lookup tools, whatever AIRCALL_ENABLE_WRITES says.

Main environment variables (see .env.example for all):
  AIRCALL_API_ID, AIRCALL_API_TOKEN   Aircall API key (Dashboard > Integrations > API keys)
  AIRCALL_ACCESS_TOKEN                OAuth access token instead of an API key
  AIRCALL_ENABLE_WRITES=true          Register the action tools (off by default)
  AIRCALL_DEFAULT_NUMBER_ID           Default number to call or message from
  AIRCALL_DEFAULT_USER_ID             Default agent for calls
  MCP_HTTP_TOKEN                      Bearer token clients must send in HTTP mode
`;

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(HELP);
    return;
  }
  if (argv.includes('--version') || argv.includes('-v')) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  const config = loadConfig(process.env, argv);
  const logger = createLogger(config.logLevel);
  if (config.credentialsAmbiguous) {
    logger.warn('Both AIRCALL_ACCESS_TOKEN and AIRCALL_API_ID/AIRCALL_API_TOKEN are set; using the access token.');
  }
  if (!config.credentials) {
    logger.warn('No Aircall credentials configured; tools will explain how to set them.');
  }
  const ctx = createContext(config, logger);
  logger.info('starting', {
    version: VERSION,
    transport: config.http.enabled ? 'http' : 'stdio',
    auth: config.credentials?.kind ?? 'none',
    writes: config.writesEnabled,
    whatsapp: config.whatsappEnabled,
  });

  if (config.http.enabled) {
    const running = await startHttpServer({
      factory: () => createServer(ctx),
      token: config.http.token ?? '',
      host: config.http.host,
      port: config.http.port,
      allowedHosts: config.http.allowedHosts,
      allowedOrigins: config.http.allowedOrigins,
      logger,
    });
    const stop = () => {
      void running.close().finally(() => process.exit(0));
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    return;
  }

  const handle = serveStdio(() => createServer(ctx), {
    onerror: (e: Error) => logger.error('stdio transport error', { error: e.message }),
  });
  const stop = () => {
    void Promise.resolve(handle.close()).finally(() => process.exit(0));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

main().catch((err: unknown) => {
  const msg = err instanceof ConfigError || err instanceof Error ? err.message : String(err);
  process.stderr.write(`aircall-actions-mcp: ${msg}\n`);
  process.exit(1);
});
