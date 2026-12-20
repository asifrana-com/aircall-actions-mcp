// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
// Marks the CLI entry as executable after `tsc` (npm does this on install, but local runs need it too).
import { chmodSync } from 'node:fs';

chmodSync(new URL('../dist/index.js', import.meta.url), 0o755);
