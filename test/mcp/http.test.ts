// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
import { request } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAircallMock } from '../../mock/aircall-mock.js';
import { MOCK_API_ID, MOCK_API_TOKEN } from '../../mock/fixtures.js';
import { loadConfig } from '../../src/config.js';
import { silentLogger } from '../../src/lib/log.js';
import { startHttpServer, type RunningHttpServer } from '../../src/lib/serve-http.js';
import { createServer } from '../../src/server.js';
import { createContext } from '../../src/tools/context.js';
import { MOCK_ENV } from '../helpers.js';

const TOKEN = 'test-http-token-0123456789abcdef';
const mock = createAircallMock();
let running: RunningHttpServer;

beforeAll(async () => {
  const config = loadConfig({ ...MOCK_ENV, MCP_HTTP: '1', MCP_HTTP_TOKEN: TOKEN } as NodeJS.ProcessEnv);
  const ctx = createContext(config, silentLogger, { fetch: mock.fetch as typeof fetch });
  running = await startHttpServer({ factory: () => createServer(ctx), token: TOKEN, port: 0, logger: silentLogger });
});
afterAll(async () => {
  await running.close();
});

function raw(path: string, headers: Record<string, string>, method = 'POST'): Promise<number> {
  const url = new URL(running.url);
  return new Promise((resolve, reject) => {
    const req = request({ host: url.hostname, port: url.port, path, method, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end(method === 'POST' ? JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) : undefined);
  });
}

describe('Streamable HTTP mode', () => {
  it('binds to 127.0.0.1 by default and serves /healthz', async () => {
    expect(running.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    expect(await raw('/healthz', {}, 'GET')).toBe(200);
  });

  it('requires the bearer token', async () => {
    expect(await raw('/mcp', {})).toBe(401);
    expect(await raw('/mcp', { authorization: 'Bearer wrong-token-wrong-token' })).toBe(401);
  });

  it('rejects foreign Host and Origin headers', async () => {
    expect(await raw('/mcp', { authorization: `Bearer ${TOKEN}`, host: 'attacker.example' })).toBe(403);
    expect(await raw('/mcp', { authorization: `Bearer ${TOKEN}`, origin: 'https://attacker.example' })).toBe(403);
  });

  it('serves MCP with a valid token and never forwards it upstream', async () => {
    const transport = new StreamableHTTPClientTransport(new URL(running.url), {
      fetch: (u, i) => {
        const headers = new Headers(i?.headers);
        headers.set('authorization', `Bearer ${TOKEN}`);
        return fetch(u, { ...i, headers });
      },
    });
    const client = new Client({ name: 'http-test', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
    await client.connect(transport);
    const tools = await client.listTools();
    expect(tools.tools.length).toBe(7);
    const res = (await client.callTool({ name: 'aircall_tags_list', arguments: {} })) as { isError?: boolean };
    expect(res.isError).toBeFalsy();
    await client.close();

    const upstream = mock.requests.map((r) => r.authorization);
    expect(upstream.length).toBeGreaterThan(0);
    const basic = `Basic ${Buffer.from(`${MOCK_API_ID}:${MOCK_API_TOKEN}`).toString('base64')}`;
    expect(upstream.every((a) => a === basic)).toBe(true);
    expect(upstream.some((a) => a?.includes(TOKEN))).toBe(false);
  });

  it('refuses to start without a strong token', async () => {
    await expect(startHttpServer({ factory: () => createServer(createContext(loadConfig({}), silentLogger)), token: 'short', port: 0, logger: silentLogger })).rejects.toThrow(/MCP_HTTP_TOKEN/);
  });
});
