// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';

describe('loadConfig', () => {
  it('is read-only with safe defaults', () => {
    const c = loadConfig({});
    expect(c.writesEnabled).toBe(false);
    expect(c.baseUrl).toBe('https://api.aircall.io');
    expect(c.credentials).toBeUndefined();
    expect(c.outreachLimit).toBe(10);
    expect(c.http).toMatchObject({ enabled: false, host: '127.0.0.1', port: 3000 });
  });

  it('READ_ONLY and --read-only always win over AIRCALL_ENABLE_WRITES', () => {
    expect(loadConfig({ AIRCALL_ENABLE_WRITES: 'true', READ_ONLY: 'true' }).writesEnabled).toBe(false);
    expect(loadConfig({ AIRCALL_ENABLE_WRITES: 'true' }, ['--read-only']).writesEnabled).toBe(false);
    expect(loadConfig({ AIRCALL_ENABLE_WRITES: 'true' }).writesEnabled).toBe(true);
  });

  it('supports Basic and Bearer credentials; the access token wins', () => {
    expect(loadConfig({ AIRCALL_API_ID: 'id', AIRCALL_API_TOKEN: 'tok' }).credentials).toEqual({ kind: 'basic', apiId: 'id', apiToken: 'tok' });
    const both = loadConfig({ AIRCALL_API_ID: 'id', AIRCALL_API_TOKEN: 'tok', AIRCALL_ACCESS_TOKEN: 'oauth' });
    expect(both.credentials).toEqual({ kind: 'bearer', accessToken: 'oauth' });
    expect(both.credentialsAmbiguous).toBe(true);
    expect(() => loadConfig({ AIRCALL_API_ID: 'id' })).toThrow(/both/);
  });

  it('requires https for the base URL except on localhost', () => {
    expect(() => loadConfig({ AIRCALL_BASE_URL: 'http://api.example.com' })).toThrow(/https/);
    expect(loadConfig({ AIRCALL_BASE_URL: 'http://127.0.0.1:4010/' }).baseUrl).toBe('http://127.0.0.1:4010');
    expect(() => loadConfig({ AIRCALL_BASE_URL: 'https://u:p@api.example.com' })).toThrow(/credentials/);
  });

  it('validates numeric settings', () => {
    expect(() => loadConfig({ AIRCALL_OUTREACH_LIMIT: '100' })).toThrow(/between 1 and 30/);
    expect(() => loadConfig({ AIRCALL_DEFAULT_NUMBER_ID: 'main' })).toThrow(/numeric/);
    expect(() => loadConfig({ AIRCALL_ENABLE_WRITES: 'maybe' })).toThrow(/true or false/);
  });

  it('enables HTTP mode from the flag or env', () => {
    expect(loadConfig({}, ['--http']).http.enabled).toBe(true);
    expect(loadConfig({ MCP_HTTP: '1', MCP_HTTP_ALLOWED_HOSTS: 'mcp.example.com, other.example.com' }).http).toMatchObject({
      enabled: true,
      allowedHosts: ['mcp.example.com', 'other.example.com'],
    });
  });
});
