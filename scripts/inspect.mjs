// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Runs the MCP Inspector CLI (tools/list) against the built server. The Inspector is not
// a devDependency: it runs through npx under Node 22, whatever Node runs this script.
//   npm run inspect            (read-only tool set)
//   INSPECT_WRITES=1 npm run inspect

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const INSPECTOR = '@modelcontextprotocol/inspector@2.20.0';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const entry = path.join(root, 'dist', 'index.js');
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const args = ['-y', '-p', 'node@22', '-p', INSPECTOR, 'mcp-inspector', '--cli'];
if (process.env.INSPECT_WRITES) args.push('-e', 'AIRCALL_ENABLE_WRITES=true');
args.push('-e', 'LOG_LEVEL=error', 'node', entry, '--method', 'tools/list');

const r = spawnSync(npx, args, { encoding: 'utf8', cwd: root, timeout: 600_000 });
if (r.status !== 0) {
  process.stderr.write(r.stderr || r.error?.message || 'Inspector failed\n');
  process.exit(r.status ?? 1);
}
let tools;
try {
  tools = JSON.parse(r.stdout).tools;
} catch {
  process.stderr.write(`Unexpected Inspector output:\n${r.stdout.slice(0, 2000)}\n`);
  process.exit(1);
}
const expected = process.env.INSPECT_WRITES ? 20 : 7;
console.log(`Inspector CLI listed ${tools.length} tools:`);
for (const t of tools) console.log(`  ${t.name}`);
if (tools.length !== expected) {
  console.error(`Expected ${expected} tools.`);
  process.exit(1);
}
