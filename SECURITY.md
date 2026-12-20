# Security policy

## Reporting a vulnerability

Please report security problems privately:

1. **GitHub private vulnerability reporting** (preferred): the **Security** tab of this repository > **Report a vulnerability**.
2. Or email **hola@asifrana.com** with "SECURITY: aircall-actions-mcp" in the subject.

Please don't open a public issue for a security problem. You'll get a reply within 3 working days. Fixes are released as soon as they are ready, and reporters are credited unless they prefer not to be.

Never include real Aircall credentials, customer phone numbers or call data in a report. Use invented data.

## Supported versions

Only the latest release gets security fixes. The project is at version 0.x.

## How the server protects you

- **Read-only by default.** Action tools are registered only with `AIRCALL_ENABLE_WRITES=true`; `READ_ONLY=true` always wins.
- **Preview then commit** for every call, SMS and WhatsApp message. Commit tokens are HMAC-signed over the exact action and arguments, expire (default 10 minutes) and work once.
- **One recipient per action**, an outreach limit per rolling 10 minutes and a duplicate guard. There is no bulk or group sending and no automated dialling.
- **No accidental repeats:** requests that send or change something are never retried after a timeout or server error, only after an explicit rate-limit answer (which means nothing was processed).
- **Untrusted text:** call notes, contact fields and template bodies are returned in fields ending `_untrusted`, with control, bidi and zero-width characters removed.
- **No media links:** recording and voicemail URLs are never returned.
- **Credentials** come only from environment variables (or the MCPB keychain prompt). They are never logged; the logger also masks anything that looks like a secret.
- **HTTP mode** requires a bearer token (compared in constant time), checks Host and Origin, binds to 127.0.0.1 by default, and strips the client's `Authorization` header before the MCP layer, so it can never be forwarded to Aircall.
- `AIRCALL_BASE_URL` must be https (plain http only for localhost test servers) and may not contain credentials.

## Scope

In scope: this repository's code, its release artifacts and its documentation. Out of scope: Aircall's own API and services (report those to Aircall), and the MCP client apps you connect this server to.
