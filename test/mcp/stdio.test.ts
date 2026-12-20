// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Spawns the built CLI over stdio, as an MCP client would. Needs `npm run build` first
// (the `check` script and CI build before testing).

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { describe, expect, it } from 'vitest';

const entry = fileURLToPath(new URL('../../dist/index.js', import.meta.url));

describe.skipIf(!existsSync(entry))('stdio (built CLI)', () => {
  it('lists tools over stdio and keeps stdout clean', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      env: { PATH: process.env.PATH ?? '', AIRCALL_ENABLE_WRITES: 'true', LOG_LEVEL: 'error' },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'stdio-test', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(20);
    const r = (await client.callTool({ name: 'aircall_numbers_list', arguments: {} })) as { isError?: boolean; content: Array<{ text?: string }> };
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/not configured/);
    await client.close();
  });
});
