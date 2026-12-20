// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// node scripts/tool-surface.mjs --write   regenerate tool-surface.json from dist/
// node scripts/tool-surface.mjs --check   fail if tool-surface.json is out of date

import { readFileSync, writeFileSync } from 'node:fs';
import { collectSurface, stringify } from './lib/surface.mjs';

const root = new URL('../', import.meta.url);
const file = new URL('tool-surface.json', root);

const [{ loadConfig }, { createContext }, { createServer }, { silentLogger }] = await Promise.all([
  import(new URL('dist/config.js', root).href),
  import(new URL('dist/tools/context.js', root).href),
  import(new URL('dist/server.js', root).href),
  import(new URL('dist/lib/log.js', root).href),
]);
const next = stringify(await collectSurface({ loadConfig, createContext, createServer, silentLogger }));

if (process.argv.includes('--write')) {
  writeFileSync(file, next);
  console.log(`Wrote tool-surface.json (${JSON.parse(next).tools.length} tools).`);
} else {
  let current = '';
  try {
    current = readFileSync(file, 'utf8');
  } catch {
    // missing file is reported below
  }
  if (current !== next) {
    console.error('tool-surface.json is out of date. Run `npm run surface` and review the diff.');
    process.exit(1);
  }
  console.log('tool-surface.json is up to date.');
}
