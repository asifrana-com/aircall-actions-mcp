// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    // Never let a stray real credential leak into tests.
    env: {
      AIRCALL_API_ID: '',
      AIRCALL_API_TOKEN: '',
      AIRCALL_ACCESS_TOKEN: '',
    },
  },
});
