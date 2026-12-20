// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Streamable HTTP serving with the protections a local or self-hosted MCP server needs:
// - binds to 127.0.0.1 unless told otherwise;
// - requires a bearer token (compared in constant time);
// - validates Host (DNS-rebinding protection) and Origin (browser cross-site protection);
// - strips the client's Authorization header before the MCP layer sees it, so the client's
//   token can never be forwarded upstream. Upstream calls use the server's own credentials.

import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hostHeaderValidation, originValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, type McpServerFactory } from '@modelcontextprotocol/server';
import type { Logger } from './log.js';

const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]', '::1'];

export interface HttpServeOptions {
  factory: McpServerFactory;
  token: string;
  host?: string;
  port?: number;
  path?: string;
  allowedHosts?: string[];
  allowedOrigins?: string[];
  logger: Logger;
  maxRequestBodySize?: number;
}

export interface RunningHttpServer {
  server: Server;
  url: string;
  close(): Promise<void>;
}

function digest(s: string): Buffer {
  return createHash('sha256').update(s, 'utf8').digest();
}

/** Constant-time bearer check. */
export function bearerMatches(header: string | undefined, expected: string): boolean {
  if (!header) return false;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!m || !m[1]) return false;
  return timingSafeEqual(digest(m[1].trim()), digest(expected));
}

function json(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(body));
}

export async function startHttpServer(opts: HttpServeOptions): Promise<RunningHttpServer> {
  if (!opts.token || opts.token.length < 16) {
    throw new Error('MCP_HTTP_TOKEN must be set to a random value of at least 16 characters for HTTP mode.');
  }
  const host = opts.host ?? '127.0.0.1';
  const port = opts.port ?? 3000;
  const path = opts.path ?? '/mcp';
  const hostGuard = hostHeaderValidation([...LOCAL_HOSTNAMES, ...(opts.allowedHosts ?? [])]);
  const originGuard = originValidation([...LOCAL_HOSTNAMES, ...(opts.allowedOrigins ?? [])]);
  const mcp = createMcpHandler(opts.factory);
  const handle = toNodeHandler(mcp, {
    onerror: (e) => opts.logger.error('http handler error', { error: e.message }),
    maxRequestBodySize: opts.maxRequestBodySize ?? 1024 * 1024,
  });

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://local');
    if (url.pathname === '/healthz' && req.method === 'GET') {
      json(res, 200, { ok: true });
      return;
    }
    if (url.pathname !== path) {
      json(res, 404, { error: 'not_found' });
      return;
    }
    if (!hostGuard(req, res)) return;
    if (!originGuard(req, res)) return;
    if (!bearerMatches(req.headers.authorization, opts.token)) {
      opts.logger.warn('rejected request without a valid bearer token', { method: req.method });
      json(res, 401, { error: 'unauthorized' }, { 'WWW-Authenticate': 'Bearer' });
      return;
    }
    // The client's token stops here; nothing downstream can read or forward it.
    delete req.headers.authorization;
    handle(req, res).catch((e: unknown) => {
      opts.logger.error('unhandled http error', { error: e instanceof Error ? e.message : String(e) });
      if (!res.headersSent) json(res, 500, { error: 'internal_error' });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const addr = server.address() as AddressInfo;
  const shownHost = addr.family === 'IPv6' ? `[${addr.address}]` : addr.address;
  const url = `http://${shownHost}:${addr.port}${path}`;
  opts.logger.info('listening', { url });
  return {
    server,
    url,
    close: async () => {
      await mcp.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
