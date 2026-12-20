// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0

import type { McpServer } from '@modelcontextprotocol/server';
import { registerCallActionTools } from './call-actions.js';
import { registerCallReadTools } from './calls.js';
import { registerContactReadTools, registerContactWriteTools } from './contacts.js';
import type { ToolContext } from './context.js';
import { registerConversationTools } from './conversations.js';
import { registerNumberTools } from './numbers.js';
import { registerOutreachTools } from './outreach.js';
import { registerUserTools } from './users.js';
import { registerWhatsAppReadTools, registerWhatsAppSendTools } from './whatsapp.js';

/**
 * Registers the tools allowed by the configuration. Write tools are not listed at all
 * unless writes are enabled, so a read-only server cannot be talked into acting.
 */
export function registerTools(server: McpServer, ctx: ToolContext): void {
  const { writesEnabled, whatsappEnabled } = ctx.config;
  registerNumberTools(server, ctx);
  registerUserTools(server, ctx);
  registerCallReadTools(server, ctx);
  registerContactReadTools(server, ctx);
  if (whatsappEnabled) registerWhatsAppReadTools(server, ctx);
  if (!writesEnabled) return;
  registerOutreachTools(server, ctx);
  if (whatsappEnabled) registerWhatsAppSendTools(server, ctx);
  registerCallActionTools(server, ctx);
  registerContactWriteTools(server, ctx);
  registerConversationTools(server, ctx);
}
