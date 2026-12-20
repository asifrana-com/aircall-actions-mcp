# Installing aircall-actions-mcp (instructions for AI agents)

The user is responsible for making sure their use complies with their Aircall agreement and API terms.

1. Requirements: Node.js 22 or newer, git.
2. Build:
   ```bash
   git clone https://github.com/asifrana-com/aircall-actions-mcp.git
   cd aircall-actions-mcp
   npx -y npm@11 install
   npm run build
   ```
3. Ask the user for an Aircall API key: Aircall Dashboard > Integrations > API keys (Admin only). It has two parts, an API ID and an API token. Never print them back or write them to a file other than the MCP client's config.
4. Add the server to the MCP client config:
   ```json
   {
     "mcpServers": {
       "aircall-actions": {
         "command": "node",
         "args": ["<absolute path>/aircall-actions-mcp/dist/index.js"],
         "env": { "AIRCALL_API_ID": "<id>", "AIRCALL_API_TOKEN": "<token>" }
       }
     }
   }
   ```
5. The server starts read-only (7 tools). Only if the user asks for actions (calls, SMS, WhatsApp, tags, notes), add `"AIRCALL_ENABLE_WRITES": "true"`. Optionally set `AIRCALL_DEFAULT_NUMBER_ID` and `AIRCALL_DEFAULT_USER_ID`.
6. Restart the MCP client and check that `aircall_numbers_list` returns the account's numbers.

Do not enable writes without the user's explicit request. Customer contact always needs a preview that the user approves.
