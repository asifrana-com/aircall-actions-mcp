# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - Unreleased

First release.

### Added

- 20 tools for Aircall: 7 reads (numbers, users with live availability, teams, calls, tags, contacts, WhatsApp line status and templates) and 13 opt-in actions.
- Preview then commit, with single-use HMAC confirmation tokens, for calls (dial or call mode), SMS and WhatsApp.
- One-recipient enforcement, an outreach limit per rolling 10 minutes, and a duplicate guard.
- Call tags, notes (with the 5-per-call limit checked), cold transfers, insight cards, contact create and update, and conversation close and reopen behind a capability check.
- Pluggable auth: Aircall API key (Basic) or OAuth access token (Bearer).
- stdio and Streamable HTTP transports; HTTP mode with bearer token, Host and Origin checks.
- Stateful Aircall mock with invented data, unit, contract and MCP tests, tool-surface snapshot, evals and a live smoke script.
