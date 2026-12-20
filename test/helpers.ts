// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createAircallMock, type MockOptions } from '../mock/aircall-mock.js';
import { MOCK_API_ID, MOCK_API_TOKEN } from '../mock/fixtures.js';
import { loadConfig } from '../src/config.js';
import { silentLogger } from '../src/lib/log.js';
import { createServer } from '../src/server.js';
import { createContext } from '../src/tools/context.js';

export const MOCK_ENV = {
  AIRCALL_API_ID: MOCK_API_ID,
  AIRCALL_API_TOKEN: MOCK_API_TOKEN,
  AIRCALL_BASE_URL: 'https://api.aircall.test',
};

export const WRITE_ENV = { ...MOCK_ENV, AIRCALL_ENABLE_WRITES: 'true', AIRCALL_DEFAULT_NUMBER_ID: '1001', AIRCALL_DEFAULT_USER_ID: '2001' };

export interface Harness {
  client: Client;
  mock: ReturnType<typeof createAircallMock>;
  ctx: ReturnType<typeof createContext>;
  call(name: string, args?: Record<string, unknown>): Promise<CallResult>;
  close(): Promise<void>;
}

export interface CallResult {
  isError: boolean;
  text: string;
  data: Record<string, unknown>;
}

/** Connects an in-process MCP client to a server backed by the Aircall mock. */
export async function connect(env: Record<string, string> = WRITE_ENV, mockOptions: MockOptions = {}, now?: () => number): Promise<Harness> {
  const mock = createAircallMock(mockOptions);
  const config = loadConfig(env as NodeJS.ProcessEnv);
  const ctx = createContext(config, silentLogger, { fetch: mock.fetch as typeof fetch, sleep: async () => {}, ...(now ? { now } : {}) });
  const handler = createMcpHandler(() => createServer(ctx));
  const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
    fetch: (u, i) => handler.fetch(new Request(u, i)),
  });
  const client = new Client({ name: 'test', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
  await client.connect(transport);
  return {
    client,
    mock,
    ctx,
    async call(name, args = {}) {
      const r = (await client.callTool({ name, arguments: args })) as {
        isError?: boolean;
        content: Array<{ type: string; text?: string }>;
        structuredContent?: Record<string, unknown>;
      };
      const text = r.content.find((c) => c.type === 'text')?.text ?? '';
      return { isError: Boolean(r.isError), text, data: r.structuredContent ?? {} };
    },
    async close() {
      await client.close();
      await handler.close();
    },
  };
}
