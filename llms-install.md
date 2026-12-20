# Installing aircall-actions-mcp (instructions for AI agents)

This guide is for assistants such as Cline that install MCP servers for a user. The user is responsible for making sure their use complies with their Aircall agreement and API terms.

## What you need from the user

1. **An Aircall API key:** Aircall Dashboard > Integrations > API keys (admins only). It has two parts, an API ID and an API token. The user should paste them into the config themselves. Don't ask for them in the chat, and never print them back.
2. Optional:
   - a default number id (`AIRCALL_DEFAULT_NUMBER_ID`) and user id (`AIRCALL_DEFAULT_USER_ID`)
   - whether to allow actions (`AIRCALL_ENABLE_WRITES=true`; off by default)

## Requirements

Node.js 22 or newer (`node --version`).

## Config

Add this to the client's MCP settings (for Cline: `cline_mcp_settings.json`):

```json
{
  "mcpServers": {
    "aircall-actions": {
      "command": "npx",
      "args": ["-y", "aircall-actions-mcp"],
      "env": {
        "AIRCALL_API_ID": "<the user's API ID>",
        "AIRCALL_API_TOKEN": "<the user's API token>"
      }
    }
  }
}
```

## Check it works

Restart the MCP client and call `aircall_numbers_list`. It should return the account's numbers.

## Notes

- The server starts read-only (7 tools). Only if the user asks for actions (calls, SMS, WhatsApp, tags, notes), add `"AIRCALL_ENABLE_WRITES": "true"`. Don't enable it otherwise.
- Anything that contacts a customer goes through a `*_preview` tool first; the matching `*_commit` tool acts only with the preview's token, after the user approves.
- No telemetry. The server only contacts Aircall's API.
