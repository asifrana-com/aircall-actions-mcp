// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Registers a tool with the conventions every tool here follows: a title, all four hints,
// a strict input schema, an output schema, structuredContent plus a JSON text fallback,
// and errors returned as readable `isError` results.

import type { McpServer } from '@modelcontextprotocol/server';
import type { z } from 'zod';
import { toErrorResult, type HttpError, type ToolError } from './errors.js';

export interface Hints {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface ToolSpec<I extends z.ZodObject, O extends z.ZodObject> {
  name: string;
  title: string;
  description: string;
  input: I;
  output: O;
  annotations: Hints;
}

export type ToolHandler<I extends z.ZodObject, O extends z.ZodObject> = (args: z.output<I>) => Promise<z.input<O>>;

export function addTool<I extends z.ZodObject, O extends z.ZodObject>(
  server: McpServer,
  spec: ToolSpec<I, O>,
  handler: ToolHandler<I, O>,
  mapUpstream?: (e: HttpError) => ToolError,
): void {
  server.registerTool(
    spec.name,
    {
      title: spec.title,
      description: spec.description,
      inputSchema: spec.input,
      outputSchema: spec.output,
      annotations: { title: spec.title, ...spec.annotations },
    },
    (async (args: unknown) => {
      try {
        const out = (await handler(args as z.output<I>)) as Record<string, unknown>;
        return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out };
      } catch (err) {
        return toErrorResult(err, mapUpstream);
      }
    }) as never,
  );
}
