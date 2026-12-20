// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Guards the public surface: the committed tool-surface.json, the README tools table,
// docs/tools.md and version numbers must all match the code.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs helper without types
import { collectSurface, stringify } from '../scripts/lib/surface.mjs';
// @ts-expect-error plain .mjs helper without types
import { applyTable, renderDocs, renderTable } from '../scripts/readme-tools.mjs';
import { loadConfig } from '../src/config.js';
import { silentLogger } from '../src/lib/log.js';
import { createServer } from '../src/server.js';
import { createContext } from '../src/tools/context.js';
import { VERSION } from '../src/version.js';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('public surface', () => {
  it('tool-surface.json matches the code (run `npm run surface` after changing tools)', async () => {
    const surface = await collectSurface({ loadConfig, createContext, createServer, silentLogger });
    expect(stringify(surface)).toBe(read('tool-surface.json'));
  });

  it('README tools table and docs/tools.md match tool-surface.json (run `npm run readme:tools`)', () => {
    const surface = JSON.parse(read('tool-surface.json'));
    const readme = read('README.md');
    expect(applyTable(readme, renderTable(surface))).toBe(readme);
    expect(renderDocs(surface)).toBe(read('docs/tools.md'));
  });

  it('versions agree across package.json, src/version.ts, server.json and manifest.json', () => {
    const pkg = JSON.parse(read('package.json'));
    const server = JSON.parse(read('server.json'));
    const manifest = JSON.parse(read('manifest.json'));
    expect(VERSION).toBe(pkg.version);
    expect(server.version).toBe(pkg.version);
    expect(server.packages[0].version).toBe(pkg.version);
    expect(manifest.version).toBe(pkg.version);
    expect(server.name).toBe(pkg.mcpName);
  });

  it('keeps registry metadata within limits', () => {
    const pkg = JSON.parse(read('package.json'));
    const server = JSON.parse(read('server.json'));
    expect(pkg.description.length).toBeLessThan(120);
    expect(server.description.length).toBeLessThanOrEqual(100);
    for (const v of server.packages[0].environmentVariables) {
      if (/TOKEN|SECRET|API_ID/.test(v.name)) expect(v.isSecret, v.name).toBe(true);
    }
  });
});
