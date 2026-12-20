// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// The four MCP tool hints, spelled out for every kind of tool this server has.
// Every tool sets all four explicitly so clients never fall back to defaults.

import type { ToolAnnotations } from '@modelcontextprotocol/server';

type Hints = Required<Pick<ToolAnnotations, 'readOnlyHint' | 'destructiveHint' | 'idempotentHint' | 'openWorldHint'>>;

/** Reads data from the upstream service; changes nothing. */
export const READ: Hints = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

/** Builds a preview and a confirmation token. Reads only; nothing is sent or changed. */
export const PREVIEW: Hints = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

/**
 * Contacts a real person or changes a live call. It cannot be undone, so it is marked
 * destructive to make clients ask for confirmation. Never idempotent: each call acts again.
 */
export const IRREVERSIBLE: Hints = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

/** Adds something new (a note, a tag, a contact) without touching existing data. */
export const ADDITIVE: Hints = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

/** Adds data, but repeating the same call has no further effect. */
export const ADDITIVE_IDEMPOTENT: Hints = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };

/** Overwrites existing values; repeating with the same input gives the same result. */
export const OVERWRITE: Hints = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true };
