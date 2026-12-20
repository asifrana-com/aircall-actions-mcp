// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Error types and the conversion to MCP tool results. Tool errors are returned as
// `isError: true` results (not protocol errors) so the model can read the message,
// fix its arguments and try again.

import type { CallToolResult } from '@modelcontextprotocol/server';

export type ErrorCode =
  | 'invalid_argument'
  | 'not_found'
  | 'not_allowed'
  | 'conflict'
  | 'rate_limited'
  | 'upstream_error'
  | 'unavailable'
  | 'auth_failed'
  | 'not_configured'
  | 'confirmation_required'
  | 'feature_unavailable';

/** An error whose message is safe and useful to show to the model and the user. */
export class ToolError extends Error {
  readonly code: ErrorCode;
  readonly hint: string | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ErrorCode, message: string, opts: { hint?: string; details?: Record<string, unknown>; cause?: unknown } = {}) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = 'ToolError';
    this.code = code;
    this.hint = opts.hint;
    this.details = opts.details;
  }
}

/** A non-2xx response from an upstream HTTP API. */
export class HttpError extends Error {
  readonly status: number;
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
  readonly retryAfterSeconds: number | undefined;

  constructor(status: number, method: string, path: string, body: unknown, retryAfterSeconds?: number) {
    super(`${method} ${path} failed with HTTP ${status}`);
    this.name = 'HttpError';
    this.status = status;
    this.method = method;
    this.path = path;
    this.body = body;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Network failure or timeout before any HTTP status was received. */
export class NetworkError extends Error {
  readonly timedOut: boolean;
  constructor(message: string, timedOut: boolean, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'NetworkError';
    this.timedOut = timedOut;
  }
}

function formatToolError(err: ToolError): string {
  const lines = [`Error (${err.code}): ${err.message}`];
  if (err.hint) lines.push(`Hint: ${err.hint}`);
  return lines.join('\n');
}

/**
 * Turns any thrown value into an `isError` tool result. Unknown errors are reported
 * generically so stack traces, URLs with ids, or headers never reach the model.
 */
export function toErrorResult(err: unknown, mapUpstream?: (e: HttpError) => ToolError): CallToolResult {
  let toolErr: ToolError;
  if (err instanceof ToolError) {
    toolErr = err;
  } else if (err instanceof HttpError) {
    toolErr = mapUpstream ? mapUpstream(err) : new ToolError('upstream_error', `The upstream API returned HTTP ${err.status}.`);
  } else if (err instanceof NetworkError) {
    toolErr = new ToolError(
      'unavailable',
      err.timedOut ? 'The upstream API did not answer in time.' : 'Could not reach the upstream API.',
      { hint: 'Try again in a moment. If it keeps failing, check the base URL and network access.' },
    );
  } else {
    toolErr = new ToolError('upstream_error', 'Unexpected error while running the tool.', {
      hint: 'Run the server with LOG_LEVEL=debug and check stderr for details.',
    });
  }
  return {
    isError: true,
    content: [{ type: 'text', text: formatToolError(toolErr) }],
  };
}
