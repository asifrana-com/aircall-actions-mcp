# Aircall Actions MCP Server

Unofficial [Model Context Protocol](https://modelcontextprotocol.io) server that lets Claude, ChatGPT, Cursor and other AI assistants call back missed callers, send SMS and WhatsApp messages, and tag and comment on calls in Aircall. These are the actions Aircall's own read-only MCP server leaves out. Read-only by default. Not affiliated with Aircall SAS.

[![npm](https://img.shields.io/npm/v/aircall-actions-mcp)](https://www.npmjs.com/package/aircall-actions-mcp)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![CI](https://github.com/asifrana-com/aircall-actions-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/asifrana-com/aircall-actions-mcp/actions)
[![MCP Registry](https://img.shields.io/badge/MCP%20Registry-com.asifrana%2Faircall--actions-black)](https://registry.modelcontextprotocol.io)
[![Glama](https://glama.ai/mcp/servers/asifrana-com/aircall-actions-mcp/badge)](https://glama.ai/mcp/servers/asifrana-com/aircall-actions-mcp)

Built and maintained by **Asif Ali Rana**. Need it set up for your business, hosted in your own cloud, or extended? → [asifrana.com/mcp/aircall-actions](https://asifrana.com/mcp/aircall-actions/?utm_source=github&utm_medium=readme&utm_campaign=aircall-actions)

<!-- TODO: record docs/demo.gif with the mock (npm run mock) and invented data: a missed-call callback with preview, then an SMS follow-up. -->
![Aircall Actions MCP Server demo: Claude finds this morning's missed calls, previews a callback and an SMS, and tags the call](docs/demo.gif)

## What you can ask

- "Who called the main line this morning and didn't get through?"
- "Call back Morgan from the missed call at 10:40. Sam should make the call." (shows a preview first; nothing dials until you confirm)
- "Text +1 415 555 0142 from Riverside Main: sorry we missed you, we're open until 9 tonight." (preview with the exact text and sender, then send)
- "Tag the last call from Casey as 'Callback done' and add a note that we left a voicemail."
- "Send Casey our 'missed_call_followup' WhatsApp template from the London line."
- "Transfer the call Alex is on to the London team."

## Use it with Aircall's own MCP server

Aircall runs its own MCP server at `https://mcp.aircall.io/mcp`. It is read-only and signs in with OAuth. Run both together: use Aircall's server for broad reporting and call insights, and this one when you want the assistant to act (call back, message, tag, note, transfer). This server keeps its own reads to the minimum it needs to act safely: finding the call, the person, the agent and the line.

## One recipient at a time

Aircall's usage policy (customer terms §6.1(i)) forbids robocalls, auto-dialling, predictive dialling and bulk messages. This server enforces that in code:

- Every call, SMS and WhatsApp message goes to **exactly one** recipient. Lists, commas and "A and B" are refused.
- Each one needs a **preview**, then a **commit** with a single-use confirmation token tied to the exact recipient, sender and text. Change anything and the token stops working.
- A per-server **outreach limit** (default 10 contact actions per rolling 10 minutes, at most 30) and a **duplicate guard** (same channel, recipient and text within 2 minutes) stop loops and accidental repeats.
- Calls default to **dial** mode: the number appears in the agent's Aircall Workspace and the agent presses call. `mode: "call"` starts the call straight away, but the agent must still be available and signed in.
- There is no group SMS, no MMS and no high-volume ("skip the inbox") sending.

## Install

[![Install in Claude Desktop](https://img.shields.io/badge/Claude%20Desktop-.mcpb-D97757)](https://github.com/asifrana-com/aircall-actions-mcp/releases/latest)
[![Install in VS Code](https://img.shields.io/badge/VS%20Code-Install-007ACC)](https://vscode.dev/redirect/mcp/install?name=aircall-actions&config=%7B%22name%22%3A%22aircall-actions%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22aircall-actions-mcp%22%5D%2C%22env%22%3A%7B%22AIRCALL_API_ID%22%3A%22your-api-id%22%2C%22AIRCALL_API_TOKEN%22%3A%22your-api-token%22%7D%7D)
[![Install in Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/en/install-mcp?name=aircall-actions&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImFpcmNhbGwtYWN0aW9ucy1tY3AiXSwiZW52Ijp7IkFJUkNBTExfQVBJX0lEIjoieW91ci1hcGktaWQiLCJBSVJDQUxMX0FQSV9UT0tFTiI6InlvdXItYXBpLXRva2VuIn19)

You need Node.js 22 or newer (not needed for the Claude Desktop `.mcpb` bundle).

**Claude Code**

```bash
claude mcp add aircall-actions \
  --env AIRCALL_API_ID=your-api-id \
  --env AIRCALL_API_TOKEN=your-api-token \
  -- npx -y aircall-actions-mcp
```

**Standard config** (Claude Desktop, Cursor, Windsurf and most other apps)

```json
{
  "mcpServers": {
    "aircall-actions": {
      "command": "npx",
      "args": ["-y", "aircall-actions-mcp"],
      "env": {
        "AIRCALL_API_ID": "your-api-id",
        "AIRCALL_API_TOKEN": "your-api-token",
        "AIRCALL_DEFAULT_NUMBER_ID": "123456"
      }
    }
  }
}
```

**To turn on actions** (callbacks, SMS, WhatsApp, tags, notes, transfers, contacts), add `"AIRCALL_ENABLE_WRITES": "true"` to `env`. Anything that contacts a customer is still shown as a preview first.

<details><summary>Claude Desktop (.mcpb, no config file needed)</summary>

1. Download `aircall-actions-mcp.mcpb` from the [latest release](https://github.com/asifrana-com/aircall-actions-mcp/releases/latest).
2. Double-click it, or drag it into **Claude Desktop → Settings → Extensions**.
3. Enter your Aircall API ID and token when asked. They're stored in your operating system's keychain.
4. Optional: set a default number and user, and turn on actions.
</details>

<details><summary>VS Code</summary>

Click the **Install in VS Code** badge above, then edit the two values. To set it up by hand, add this to `.vscode/mcp.json` (VS Code prompts for the secrets and stores them securely):

```json
{
  "inputs": [
    { "id": "aircall-api-id", "type": "promptString", "description": "Aircall API ID", "password": true },
    { "id": "aircall-api-token", "type": "promptString", "description": "Aircall API token", "password": true }
  ],
  "servers": {
    "aircall-actions": {
      "command": "npx",
      "args": ["-y", "aircall-actions-mcp"],
      "env": { "AIRCALL_API_ID": "${input:aircall-api-id}", "AIRCALL_API_TOKEN": "${input:aircall-api-token}" }
    }
  }
}
```
</details>

<details><summary>Cursor</summary>

Click the **Install in Cursor** badge above and replace the two placeholder values. You can also paste the standard config into `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project).
</details>

<details><summary>Codex, Goose, Kiro</summary>

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.aircall-actions]
command = "npx"
args = ["-y", "aircall-actions-mcp"]
env = { AIRCALL_API_ID = "your-api-id", AIRCALL_API_TOKEN = "your-api-token" }
```

**Goose:** run `goose configure` → **Add Extension** → **Command-line Extension**. Use the command `npx -y aircall-actions-mcp` and add the two environment variables.

**Kiro:** add the standard config to `.kiro/settings/mcp.json`.
</details>

<details><summary>Docker</summary>

```bash
docker build -t aircall-actions-mcp https://github.com/asifrana-com/aircall-actions-mcp.git
docker run -i --rm \
  -e AIRCALL_API_ID \
  -e AIRCALL_API_TOKEN \
  aircall-actions-mcp
```
</details>

## Get your Aircall credentials

1. Sign in to the Aircall Dashboard as an **Admin**.
2. Go to **Integrations > API keys** and choose **Generate an API key**. Give it a name such as "AI assistant".
3. Copy the **API ID** and **API token** into `AIRCALL_API_ID` and `AIRCALL_API_TOKEN`. The token is shown only once.
4. Find the ID of the number you call and text from most (run `aircall_numbers_list`, or open the number in the Dashboard; the ID is in the URL) and set `AIRCALL_DEFAULT_NUMBER_ID`.

Aircall API keys give access to the whole company account; there are no narrower scopes. Keep the server read-only (the default) until you need actions. If your organisation uses OAuth instead, set `AIRCALL_ACCESS_TOKEN` to an access token; it takes priority over the API key.

**WhatsApp** needs Aircall's paid WhatsApp add-on on the number and a Meta-verified business. Aircall documents its WhatsApp endpoints with OAuth, so an API key may not be accepted for them. Set `AIRCALL_WHATSAPP=false` to hide the WhatsApp tools.

**SMS** through the API needs SMS enabled on the line and is not available on every plan. Aircall SMS is domestic only (US and Canada count as one), and US numbers need carrier registration before they can text.

## Configuration

| Variable | Required | What it does |
|---|---|---|
| `AIRCALL_API_ID` | Yes, with the token | API ID from Dashboard > Integrations > API keys. |
| `AIRCALL_API_TOKEN` | Yes, with the ID | API token for that key. |
| `AIRCALL_ACCESS_TOKEN` | No | OAuth access token. Used instead of the API key when set. |
| `AIRCALL_DEFAULT_NUMBER_ID` | No | Number used when a request doesn't name one (this server's "location"). |
| `AIRCALL_DEFAULT_USER_ID` | No | Agent used for calls (and as the SMS/WhatsApp sender in the inbox) when a request doesn't name one. |
| `AIRCALL_ENABLE_WRITES` | No | `true` adds the action tools. Off by default. |
| `READ_ONLY` | No | `true` always removes action tools, even if writes are enabled. Same as `--read-only`. |
| `AIRCALL_WHATSAPP` | No | `false` hides the WhatsApp tools. Default `true`. |
| `AIRCALL_OUTREACH_LIMIT` | No | Calls and messages allowed per rolling 10 minutes, 1–30. Default 10. |
| `AIRCALL_PREVIEW_TTL_SECONDS` | No | How long a preview's confirmation token stays valid, 60–1800. Default 600. |
| `MCP_CONFIRM_SECRET` | No | Shared secret for confirmation tokens when several server instances sit behind one URL. Random per process otherwise. |
| `AIRCALL_BASE_URL` | No | API base URL. Default `https://api.aircall.io`. Must be https (plain http only for localhost test servers). |
| `AIRCALL_TIMEOUT_MS` | No | Request timeout. Default 15000. |
| `MCP_HTTP` / `--http` | No | Serve Streamable HTTP instead of stdio. |
| `MCP_HTTP_TOKEN` | In HTTP mode | Bearer token clients must send (16+ random characters). |
| `MCP_HTTP_HOST` / `MCP_HTTP_PORT` | No | Bind address and port. Default `127.0.0.1:3000`. |
| `MCP_HTTP_ALLOWED_HOSTS` / `MCP_HTTP_ALLOWED_ORIGINS` | No | Extra Host and Origin names to accept, comma-separated. |
| `LOG_LEVEL` | No | `debug`, `info` (default), `warn`, `error` or `silent`. Logs go to stderr. |

## Tools

<!-- TOOLS:START -->
| Tool | Type | What it does |
|---|---|---|
| `aircall_numbers_list` | Read | Lists the phone numbers (lines) in the Aircall account: their IDs, names, formatted digits, country and time zone. |
| `aircall_users_list` | Read | Lists the users (agents) in the Aircall account with their live availability, such as available, in_call, after_call_work or offline. |
| `aircall_teams_list` | Read | Lists the teams in the Aircall account and the users in each one. |
| `aircall_calls_find` | Read | Finds calls in Aircall, newest first, so you can see who called, whether the call was missed, and what happened next. |
| `aircall_tags_list` | Read | Lists the call tags defined in the Aircall account, with their IDs, names, colours and descriptions. |
| `aircall_contacts_search` | Read | Looks up shared contacts in the Aircall address book by phone number or email, or fetches one by contact_id. |
| `aircall_whatsapp_templates_list` | Read | Shows whether an Aircall number can send WhatsApp right now (registration status, Meta messaging tier, quality rating, business verification) and lists its approved message templates. |
| `aircall_call_start_preview` | Preview | Checks and previews a phone call from an Aircall user to one customer, for example to call back a missed caller. |
| `aircall_call_start_commit` | Write | Starts the call that aircall_call_start_preview prepared, after the user has seen and approved the preview. |
| `aircall_sms_send_preview` | Preview | Checks and previews an SMS from an Aircall number to one customer. |
| `aircall_sms_send_commit` | Write | Sends the SMS that aircall_sms_send_preview prepared, after the user has seen and approved the exact text and recipient. |
| `aircall_whatsapp_send_preview` | Preview | Checks and previews a WhatsApp message from an Aircall number to one customer. |
| `aircall_whatsapp_send_commit` | Write | Sends the WhatsApp message that aircall_whatsapp_send_preview prepared, after the user has approved it. |
| `aircall_call_tag` | Write | Adds one or more existing tags to a call, so the team can see at a glance that, for example, a missed caller was called back. |
| `aircall_call_comment` | Write | Adds a note (Aircall calls it a comment) to a call, visible to the team in the call details. |
| `aircall_call_transfer` | Write | Transfers a call that is still in progress to another user, to a team, or to an external phone number. |
| `aircall_insight_card_send` | Write | Shows an insight card to the agent on a call that is in progress: a title plus short lines of context, such as the caller's last order or open ticket. |
| `aircall_contact_create` | Write | Creates a shared contact in the Aircall address book with one phone number and, optionally, a name, company, email and free-text information. |
| `aircall_contact_update` | Write | Updates a shared Aircall contact: replaces its first name, last name, company or information, and can add one more phone number or email. |
| `aircall_conversation_status_set` | Write | Marks the work on a call or message thread as done by closing its Aircall conversation, or reopens it. |
<!-- TOOLS:END -->

Full parameters: [docs/tools.md](docs/tools.md). The seven read tools are always available. The others appear only with `AIRCALL_ENABLE_WRITES=true`.

Calls, SMS and WhatsApp work in two steps: the `_preview` tool shows exactly who is contacted, from which number or agent, and the exact text, and returns a single-use token; the `_commit` tool acts only with that token and the same arguments. Notes are capped at 5 per call by Aircall and can't be edited or deleted, so the note tool checks first. Transfers are cold (blind) only. "Archive call" is deprecated in Aircall, so marking work done uses `aircall_conversation_status_set`, which needs the Conversations API on your account and says so clearly if it is off.

## Security and privacy

- Runs on your machine (or your own server). It talks only to Aircall's API, using your credentials.
- Sends nothing to the author or anyone else. No telemetry.
- Read-only by default. Action tools are opt-in, and everything that contacts a customer needs a confirmed preview.
- Text from Aircall (call notes, contact details, template bodies) is passed to the assistant as data in fields ending `_untrusted`, with hidden control characters removed. It is never treated as instructions.
- Recording and voicemail links are never returned, only whether they exist.
- Messages and calls are never retried after an unclear failure, so a customer is not contacted twice by accident.

## Self-hosting for a team

Guide: [Docker Compose](docs/hosting/docker-compose.md). Cloudflare Workers and Google Cloud Run guides are planned. HTTP mode needs a bearer token (`MCP_HTTP_TOKEN`), checks Host and Origin, binds to 127.0.0.1 unless told otherwise, and never forwards your assistant's token to Aircall; Aircall calls always use the server's own credentials.

## Troubleshooting

| Problem | Fix |
|---|---|
| `Error (not_configured): Aircall credentials are not configured.` | Set `AIRCALL_API_ID` and `AIRCALL_API_TOKEN` (or `AIRCALL_ACCESS_TOKEN`) in the server's `env`, then restart the app. |
| `Error (auth_failed): Aircall rejected the credentials.` | The key was deleted or mistyped. Generate a new one in Dashboard > Integrations > API keys. |
| Only seven tools show up | Action tools need `AIRCALL_ENABLE_WRITES=true`, and `READ_ONLY` must not be `true`. |
| `Aircall says the agent is not available right now.` | Aircall only starts calls for an agent who is available, not on a call, and signed in to the desktop Workspace app. Check with `aircall_users_list`. |
| `Aircall refused this action ... message limit for company on trial` | Trials include 100 SMS segments. See [docs/testing-live.md](docs/testing-live.md). |
| `WhatsApp refused free text: the 24-hour customer service window is closed.` | Use an approved template (`aircall_whatsapp_templates_list`). |
| `The Aircall Conversations API is not enabled for this company.` | Ask Aircall Support to enable it, or tag the call instead. |
| `This confirmation token was already used.` / `does not match these arguments` | Run the preview again and commit with its `commit_arguments` unchanged. |
| `Aircall rate limit reached (120 requests per minute per company).` | Wait a minute. The limit is shared with every other integration on the account. |

## Support and custom work

- Bugs and feature requests: [GitHub issues](https://github.com/asifrana-com/aircall-actions-mcp/issues).
- Security: see [SECURITY.md](SECURITY.md).
- Setup for your team, hosting, custom tools or a connector for another system: [asifrana.com/mcp/aircall-actions](https://asifrana.com/mcp/aircall-actions/?utm_source=github&utm_medium=readme&utm_campaign=aircall-actions) or hola@asifrana.com.

## Development

```bash
npx -y npm@11 install        # Node 22 or 24
npm run check                # lint, types, build, tests, surface and README checks, token cost
npm run mock                 # fake Aircall API on http://127.0.0.1:4010 with invented data
npm run inspect              # MCP Inspector CLI: tools/list against the built server
npm run evals                # 20+ tasks against the mock; needs ANTHROPIC_API_KEY
npm run smoke                # live smoke test against a real account; see docs/testing-live.md
```

Tests run against a stateful mock built from Aircall's public API reference, with invented data for an imaginary business ("Riverside Café", agents "Sam Example" and friends, numbers in the fictional 555-01xx range). After changing a tool, run `npm run surface` and `npm run readme:tools` and review the diff. See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## License and disclaimer

Apache-2.0. See [LICENSE](LICENSE).

This is an independent open-source project. It is not affiliated with, endorsed by or sponsored by Aircall SAS. Aircall is a trademark of Aircall SAS; the name is used only to describe compatibility.

**Your responsibility.** You install and run this server yourself, with your own Aircall credentials. Before connecting it, make sure your use is allowed under your agreement and API terms with Aircall, and that any calls or messages it sends follow the law where you and your customers are. The software is provided as is, without warranty; see [LICENSE](LICENSE).
