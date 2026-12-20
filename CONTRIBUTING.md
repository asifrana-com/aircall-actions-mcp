# Contributing

Thanks for helping. Small, focused pull requests are easiest to review.

## Setup

```bash
npx -y npm@11 install      # Node 22 or 24
npm run check              # lint, types, build, tests, surface and README checks, token cost
```

`npm run mock` starts a fake Aircall API on http://127.0.0.1:4010 with invented data, so you never need a real account to develop.

## Rules for changes

- **Safety first.** Anything that contacts a customer must go through preview then commit, take exactly one recipient, and pass through the outreach guard. Requests that send something must never be retried after an unclear failure.
- **Tools** follow the conventions in [AGENTS.md](AGENTS.md): `aircall_<resource>_<action>` names, a title, all four annotations, a strict input schema, an output schema, and a description of at least three sentences written for a new colleague.
- **No real data.** Fixtures, tests, screenshots and issues use invented data only ("Riverside Café", "Sam Example", numbers in the fictional 555-01xx range). Never commit credentials; only `.env.example`.
- **Surface changes are reviewed on purpose.** After changing a tool, run `npm run surface` and `npm run readme:tools`, and commit the updated `tool-surface.json`, README table and `docs/tools.md`.
- Every source file starts with the Apache-2.0 header:
  ```ts
  // Copyright 2026 Asif Ali Rana
  // SPDX-License-Identifier: Apache-2.0
  ```
- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`); release notes are generated from them.

## Evals

`npm run evals` runs 20+ tasks against the mock with a Claude model and checks what the assistant did (which tools, which requests reached the API). It needs `ANTHROPIC_API_KEY` in your environment and costs a little per run.

By contributing you agree that your contribution is licensed under Apache-2.0, and you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
