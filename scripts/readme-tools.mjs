// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Generates the tools table in README.md (between TOOLS markers) and docs/tools.md
// from tool-surface.json.
//   node scripts/readme-tools.mjs --write
//   node scripts/readme-tools.mjs --check

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { firstSentence, kind } from './lib/surface.mjs';

const root = new URL('../', import.meta.url);
const START = '<!-- TOOLS:START -->';
const END = '<!-- TOOLS:END -->';

export function renderTable(surface) {
  const label = { read: 'Read', preview: 'Preview', write: 'Write' };
  const rows = surface.tools.map((t) => `| \`${t.name}\` | ${label[kind(t)]} | ${firstSentence(t.description).replace(/\|/g, '\\|')} |`);
  return [START, '| Tool | Type | What it does |', '|---|---|---|', ...rows, END].join('\n');
}

function typeOf(schema) {
  if (!schema) return '';
  if (schema.anyOf) return schema.anyOf.map(typeOf).filter((t) => t !== 'null').join(' or ') + (schema.anyOf.some((s) => s.type === 'null') ? ' (nullable)' : '');
  if (schema.enum) return schema.enum.map((v) => `\`${v}\``).join(' / ');
  if (schema.const !== undefined) return `\`${schema.const}\``;
  if (schema.type === 'array') return `array of ${typeOf(schema.items)}`;
  if (schema.type === 'object' && schema.additionalProperties && typeof schema.additionalProperties === 'object') return 'object (string values)';
  return schema.type ?? 'any';
}

export function renderDocs(surface) {
  const out = [
    '# Tool reference',
    '',
    'Generated from `tool-surface.json` by `scripts/readme-tools.mjs`. Do not edit by hand.',
    '',
    'Action tools (type Preview and Write) are only listed when the server runs with `AIRCALL_ENABLE_WRITES=true` and without `READ_ONLY`. WhatsApp tools are hidden with `AIRCALL_WHATSAPP=false`.',
    '',
  ];
  for (const t of surface.tools) {
    const a = t.annotations ?? {};
    out.push(`## \`${t.name}\``, '', `**${t.title}** · type: ${kind(t)} · readOnly: ${a.readOnlyHint} · destructive: ${a.destructiveHint} · idempotent: ${a.idempotentHint} · openWorld: ${a.openWorldHint}`, '', t.description, '');
    const props = t.inputSchema?.properties ?? {};
    const required = new Set(t.inputSchema?.required ?? []);
    if (Object.keys(props).length) {
      out.push('| Parameter | Type | Required | Description |', '| --- | --- | --- | --- |');
      for (const [name, s] of Object.entries(props)) {
        const desc = (s.description ?? s.anyOf?.find((x) => x.description)?.description ?? '').replace(/\|/g, '\\|');
        const def = s.default !== undefined && !/default/i.test(desc) ? ` Default: \`${JSON.stringify(s.default)}\`.` : '';
        out.push(`| \`${name}\` | ${typeOf(s)} | ${required.has(name) && s.default === undefined ? 'yes' : 'no'} | ${desc}${def} |`);
      }
      out.push('');
    }
  }
  return out.join('\n');
}

export function applyTable(readme, table) {
  const s = readme.indexOf(START);
  const e = readme.indexOf(END);
  if (s === -1 || e === -1) throw new Error('README.md is missing the TOOLS markers.');
  return readme.slice(0, s) + table + readme.slice(e + END.length);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const surface = JSON.parse(readFileSync(new URL('tool-surface.json', root), 'utf8'));
  const readmePath = new URL('README.md', root);
  const docsPath = new URL('docs/tools.md', root);
  const readme = readFileSync(readmePath, 'utf8');
  const nextReadme = applyTable(readme, renderTable(surface));
  const nextDocs = renderDocs(surface);
  if (process.argv.includes('--write')) {
    writeFileSync(readmePath, nextReadme);
    mkdirSync(new URL('docs/', root), { recursive: true });
    writeFileSync(docsPath, nextDocs);
    console.log('Updated README.md tools table and docs/tools.md.');
  } else {
    let docs = '';
    try {
      docs = readFileSync(docsPath, 'utf8');
    } catch {
      // reported below
    }
    if (nextReadme !== readme || nextDocs !== docs) {
      console.error('README.md tools table or docs/tools.md is out of date. Run `npm run readme:tools`.');
      process.exit(1);
    }
    console.log('README.md tools table and docs/tools.md are up to date.');
  }
}
