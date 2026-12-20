// Copyright 2026 Asif Ali Rana
// SPDX-License-Identifier: Apache-2.0
//
// Runs the Aircall mock on http://127.0.0.1:4010 for demos, evals and smoke tests:
//   npm run mock
//   AIRCALL_BASE_URL=http://127.0.0.1:4010 AIRCALL_API_ID=mock_api_id \
//   AIRCALL_API_TOKEN=mock_api_token_not_secret AIRCALL_ENABLE_WRITES=true npm start
// The credentials above are fake and only work against this mock.

import { createServer } from 'node:http';
import { createAircallMock } from './aircall-mock.js';

export async function startMockServer(port = Number(process.env.MOCK_PORT ?? 4010), options: Parameters<typeof createAircallMock>[0] = {}) {
  const mock = createAircallMock({ acceptBearer: true, ...options });
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const r = await mock.fetch(`http://127.0.0.1:${port}${req.url}`, {
      method: req.method ?? 'GET',
      headers,
      ...(body && req.method !== 'GET' ? { body } : {}),
    });
    res.writeHead(r.status, Object.fromEntries(r.headers.entries()));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  return { mock, server, url: `http://127.0.0.1:${actualPort}` };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { url } = await startMockServer();
  console.log(`Aircall mock listening on ${url}`);
  console.log('Use AIRCALL_API_ID=mock_api_id AIRCALL_API_TOKEN=mock_api_token_not_secret');
}
