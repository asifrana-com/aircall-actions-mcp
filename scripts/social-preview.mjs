// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Renders docs/social-preview.png (1280x640, GitHub social preview), docs/logo-400.png
// (400x400 for marketplaces) and icon.png (512x512, the MCPB icon) with headless Chrome.
// No vendor logos. Fonts are embedded as data URLs from FONT_DIR (defaults to the
// asifrana.com site fonts on the author's machine; falls back to system fonts).
//
//   npm run social-preview

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const fontDir = process.env.FONT_DIR;
if (!fontDir) throw new Error('Set FONT_DIR to a folder with the site fonts (e.g. asifrana.com/public/fonts).');
const executablePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const font = (f) => {
  const p = path.join(fontDir, f);
  return existsSync(p) ? `url('data:font/woff2;base64,${readFileSync(p).toString('base64')}')` : 'local("Helvetica Neue")';
};
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const W = 1280;
const H = 640;
const css = `
@font-face { font-family: B; src: ${font('schibsted-grotesk-latin-wght.woff2')}; font-weight: 400 900; }
@font-face { font-family: G; src: ${font('geist-latin-wght.woff2')}; font-weight: 100 900; }
* { box-sizing: border-box; margin: 0; }
body { width: ${W}px; height: ${H}px; background: #FAFAF7; color: #0E1013; font-family: G, sans-serif; position: relative; overflow: hidden; }
.dots { position: absolute; inset: 0; background-image: radial-gradient(circle at 1px 1px, rgba(14,16,19,.10) 1px, transparent 0); background-size: 26px 26px;
  -webkit-mask-image: radial-gradient(70% 90% at 90% 10%, #000 10%, transparent 70%); }
.glow { position: absolute; right: -140px; bottom: -180px; width: 580px; height: 580px; border-radius: 50%; background: radial-gradient(circle, rgba(255,74,18,.30), transparent 65%); }
.wrap { position: absolute; inset: 64px 76px; display: flex; flex-direction: column; }
.logo { display: flex; align-items: center; gap: 12px; font-family: B; font-weight: 800; font-size: 32px; letter-spacing: -.035em; }
.logo i { width: 16px; height: 16px; background: #FF4A12; border-radius: 3px; display: block; }
.eyebrow { margin-top: auto; font-size: 26px; font-weight: 600; color: #5D6169; }
h1 { margin-top: 16px; font-family: B; font-weight: 800; font-size: 92px; line-height: 1.02; letter-spacing: -.035em; max-width: 1040px; }
.sub { margin-top: 18px; font-size: 28px; color: #2B2E33; max-width: 980px; }
.meta { margin-top: 34px; display: flex; gap: 14px; }
.pill { padding: 12px 22px; border-radius: 999px; background: #0E1013; color: #FAFAF7; font-size: 24px; font-weight: 600; }
.pill.light { background: #EDEDE6; color: #0E1013; }
`;

const preview = ({ eyebrow, title, sub, pills }) => `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>
<div class="dots"></div><div class="glow"></div>
<div class="wrap"><div class="logo"><i></i>asif rana</div>
<p class="eyebrow">${esc(eyebrow)}</p><h1>${esc(title)}</h1><p class="sub">${esc(sub)}</p>
<div class="meta">${pills.map((p, i) => `<span class="pill${i ? ' light' : ''}">${esc(p)}</span>`).join('')}</div></div></body></html>`;

const iconHtml = (size) => `<!doctype html><html><head><style>*{margin:0}body{width:${size}px;height:${size}px;background:#0E1013;display:grid;place-items:center}
i{display:block;width:${Math.round(size * 0.44)}px;height:${Math.round(size * 0.44)}px;background:#FF4A12;border-radius:${Math.round(size * 0.08)}px}</style></head><body><i></i></body></html>`;

mkdirSync(path.join(root, 'docs'), { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: W, height: H } });
await page.setContent(
  preview({
    eyebrow: 'Open-source MCP server',
    title: 'Aircall MCP Server',
    sub: 'Let AI assistants call back missed callers, send SMS and WhatsApp, and tag and note calls. Read-only by default.',
    pills: ['Callbacks', 'SMS & WhatsApp', 'Tags & notes'],
  }),
  { waitUntil: 'load' },
);
// Runs in the browser page, where `document` exists.
// eslint-disable-next-line no-undef
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: path.join(root, 'docs', 'social-preview.png') });
console.log('docs/social-preview.png');
for (const [file, size] of [[path.join('docs', 'logo-400.png'), 400], ['icon.png', 512]]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(iconHtml(size));
  await page.screenshot({ path: path.join(root, file) });
  console.log(file);
}
await browser.close();
