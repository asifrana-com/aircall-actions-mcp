# AGENTS.md

Guidance for AI coding agents working in this repository.

## What this is

An MCP server (TypeScript, Node 22+, ESM) that adds actions to Aircall: calls, SMS and WhatsApp to one customer at a time (preview then commit), call tags and notes, transfers, insight cards, contacts and conversation status. SDK: `@modelcontextprotocol/server` 2.x with `@modelcontextprotocol/node`; schemas in Zod v4.

## Layout

- `src/index.ts` CLI entry (stdio, or HTTP with `--http`); `src/server.ts` server factory and instructions; `src/config.ts` env parsing; `src/client.ts` Aircall API client (pluggable Basic/Bearer auth, v2-then-v1 users).
- `src/tools/*.ts` one file per area; `src/tools/index.ts` decides which tools are registered.
- `src/lib/` generic code: `http.ts` (retries), `errors.ts`, `annotations.ts`, `preview.ts` (confirmation tokens), `guard.ts` (outreach limit), `phone.ts`, `format.ts` (untrusted text, times, cursors), `log.ts`, `tool.ts`, `serve-http.ts`.
- `mock/` stateful Aircall mock with invented data; `test/` unit, contract and MCP tests; `evals/` model evals; `scripts/` surface, README, token cost, inspect, smoke, MCPB and image scripts.

## Commands

```bash
npx -y npm@11 install     # not plain `npm install` on Node 23 machines
npm run check             # everything CI runs except inspect
npm run surface && npm run readme:tools   # after any tool change; commit the diffs
```

## Rules

- Tools are named `aircall_<resource>_<action>`, registered through `addTool` with a title, all four annotations (`src/lib/annotations.ts`), `z.strictObject` input, an output schema, and a description of 3+ sentences, under 4096 characters, with no URLs, contact details or promotion.
- Anything that contacts a customer is a `_preview` + `_commit` pair using `issue()` and `commitOutreach()`. One recipient only; never add list or bulk inputs, group SMS, MMS or high-volume sending.
- Write tools are only registered when `config.writesEnabled`; `READ_ONLY` wins.
- Text written by people is returned through `untrusted()` in fields ending `_untrusted`. Never return recording or voicemail URLs.
- POST requests are never retried except after 429.
- Tests and fixtures use invented data only; phone numbers in the fictional 555-01xx range or +44 20 7946 0xxx.
- No secrets in files; never print environment variables that may hold keys.
- Every source file starts with `// Copyright 2026 Asif Ali Rana` and `// SPDX-License-Identifier: Apache-2.0`.
