// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Builds aircall-actions-mcp.mcpb (Claude Desktop extension) from dist/ plus production
// dependencies only. Run `npm run mcpb` (it builds first). The bundle is not signed here;
// the release workflow signs it once publishing is approved.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const stage = path.join(root, 'build', 'mcpb');
const out = path.join(root, 'aircall-actions-mcp.mcpb');
const bin = (name) => path.join(root, 'node_modules', '.bin', name);

if (!existsSync(path.join(root, 'dist', 'index.js'))) throw new Error('dist/ is missing; run npm run build first.');
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
for (const f of ['manifest.json', 'icon.png', 'LICENSE', 'NOTICE', 'README.md', 'package.json', 'package-lock.json']) {
  cpSync(path.join(root, f), path.join(stage, f));
}
cpSync(path.join(root, 'dist'), path.join(stage, 'dist'), { recursive: true, filter: (src) => !src.endsWith('.map') });

const npm = process.platform === 'win32' ? 'npx.cmd' : 'npx';
execFileSync(npm, ['-y', 'npm@11', 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: stage, stdio: 'inherit' });
rmSync(path.join(stage, 'package-lock.json'));

execFileSync(bin('mcpb'), ['validate', path.join(stage, 'manifest.json')], { stdio: 'inherit' });
rmSync(out, { force: true });
execFileSync(bin('mcpb'), ['pack', stage, out], { stdio: 'inherit' });
console.log(`Packed ${path.relative(root, out)}`);
