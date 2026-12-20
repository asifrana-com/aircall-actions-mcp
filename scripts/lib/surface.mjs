// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Builds the "tool surface": everything a client sees from tools/list plus the server
// instructions, with all tools enabled. Used for the committed snapshot, the README
// table, docs/tools.md and the token-cost report.

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';

export const SURFACE_ENV = { AIRCALL_ENABLE_WRITES: 'true', AIRCALL_WHATSAPP: 'true' };

/**
 * @param {{ loadConfig: Function, createContext: Function, createServer: Function, silentLogger: object }} mods
 */
export async function collectSurface(mods) {
  const config = mods.loadConfig(SURFACE_ENV, []);
  const ctx = mods.createContext(config, mods.silentLogger);
  const handler = createMcpHandler(() => mods.createServer(ctx));
  const transport = new StreamableHTTPClientTransport(new URL('http://surface.local/mcp'), {
    fetch: (u, i) => handler.fetch(new Request(u, i)),
  });
  const client = new Client({ name: 'surface', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
  await client.connect(transport);
  const { tools } = await client.listTools();
  const instructions = client.getInstructions() ?? '';
  await client.close();
  await handler.close();
  return {
    instructions,
    tools: tools.map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      annotations: t.annotations,
      inputSchema: t.inputSchema,
      outputSchema: t.outputSchema,
    })),
  };
}

export function stringify(surface) {
  return `${JSON.stringify(surface, null, 2)}\n`;
}

/** read / preview / write, from the annotations and name. */
export function kind(tool) {
  if (tool.name.endsWith('_preview')) return 'preview';
  return tool.annotations?.readOnlyHint ? 'read' : 'write';
}

export function firstSentence(text) {
  const m = /^(.+?[.!?])(\s|$)/s.exec(text ?? '');
  return (m ? m[1] : text ?? '').replace(/\s+/g, ' ').trim();
}
