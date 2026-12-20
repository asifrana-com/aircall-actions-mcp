# Copyright 2026 Asif Ali Rana
# SPDX-License-Identifier: Apache-2.0
#
# Multi-stage build. The runtime image holds only dist/ and production dependencies and
# runs as the unprivileged "node" user.
#   docker build -t aircall-actions-mcp .
#   docker run -i --rm -e AIRCALL_API_ID -e AIRCALL_API_TOKEN aircall-actions-mcp          # stdio
#   docker run --rm -p 127.0.0.1:3000:3000 -e MCP_HTTP=1 -e MCP_HTTP_HOST=0.0.0.0 \
#     -e MCP_HTTP_TOKEN -e AIRCALL_API_ID -e AIRCALL_API_TOKEN aircall-actions-mcp           # HTTP

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npx -y npm@11 ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY scripts/make-executable.mjs scripts/make-executable.mjs
COPY src src
RUN npm run build && npx -y npm@11 prune --omit=dev --no-audit --no-fund

FROM node:24-alpine
LABEL io.modelcontextprotocol.server.name="com.asifrana/aircall-actions" \
      org.opencontainers.image.title="aircall-actions-mcp" \
      org.opencontainers.image.description="Unofficial MCP server for Aircall cloud phones. Read-only by default." \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.url="https://asifrana.com/mcp/aircall-actions/"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/dist dist
COPY --chown=node:node package.json LICENSE NOTICE ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "if(process.env.MCP_HTTP!=='1'&&process.env.MCP_HTTP!=='true')process.exit(0);fetch('http://127.0.0.1:'+(process.env.MCP_HTTP_PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "dist/index.js"]
