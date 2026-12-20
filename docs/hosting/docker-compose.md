# Self-hosting with Docker Compose

Run one shared instance for a team, reachable over Streamable HTTP. Each person's MCP app connects with the bearer token; the server talks to Aircall with the company's own API key.

> Status: draft. There is no published image yet; build it from this repository. The Dockerfile has not been built on the author's machine yet (no Docker there), so treat this guide as untested until the first CI image build.

## 1. Create the secrets

```bash
cp .env.example .env
# Fill in AIRCALL_API_ID, AIRCALL_API_TOKEN and AIRCALL_DEFAULT_NUMBER_ID.
# Generate the token your MCP clients will send:
openssl rand -hex 32   # paste into MCP_HTTP_TOKEN in .env
```

Leave `AIRCALL_ENABLE_WRITES=false` until you have tried the read tools.

## 2. `docker-compose.yml`

```yaml
services:
  aircall-actions-mcp:
    build: .
    restart: unless-stopped
    env_file: .env
    environment:
      MCP_HTTP: "1"
      MCP_HTTP_HOST: "0.0.0.0"   # inside the container; the port below is still bound to localhost
      MCP_HTTP_PORT: "3000"
      # Add the public host name when you put a TLS reverse proxy in front:
      # MCP_HTTP_ALLOWED_HOSTS: "mcp.example.com"
      # MCP_CONFIRM_SECRET: set this if you run more than one replica
    ports:
      - "127.0.0.1:3000:3000"
    read_only: true
    security_opt:
      - no-new-privileges:true
```

```bash
docker compose up -d --build
curl -s http://127.0.0.1:3000/healthz     # {"ok":true}
```

## 3. Connect an MCP client

```json
{
  "mcpServers": {
    "aircall-actions": {
      "type": "http",
      "url": "http://127.0.0.1:3000/mcp",
      "headers": { "Authorization": "Bearer YOUR_MCP_HTTP_TOKEN" }
    }
  }
}
```

## 4. Exposing it beyond your machine

- Put a TLS reverse proxy (Caddy, nginx, Cloudflare Tunnel) in front, and add its host name to `MCP_HTTP_ALLOWED_HOSTS`.
- Keep the bearer token secret and rotate it if someone leaves. Everyone with the token acts with the company's Aircall key.
- The client's token is checked and then dropped; it is never sent to Aircall.
- Preview tokens are kept in memory. With several replicas, set the same `MCP_CONFIRM_SECRET` on all of them; single-use tracking is per replica, so prefer one replica.

Cloudflare Workers and Google Cloud Run guides are planned.
