## What this changes

<!-- One or two sentences. Link the issue if there is one. -->

## Checklist

- [ ] `npm run check` passes (lint, types, build, tests, surface, README table, token cost).
- [ ] If a tool's name, description or schema changed: `npm run surface` and `npm run readme:tools` were run, and the change is noted in the PR description. Removing or renaming a tool is a breaking change.
- [ ] Anything that contacts a customer stays preview then commit, one recipient at a time.
- [ ] Tests and fixtures use invented data only (no real numbers, names or credentials).
- [ ] New source files start with the Apache-2.0 SPDX header.
