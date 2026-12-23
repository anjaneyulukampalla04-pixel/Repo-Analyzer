import http from 'node:http';

/**
 * Start a lightweight local HTTP server serving the interactive Dashboard HTML
 * and a live `/api/chat` endpoint backed by ConversationManager (supports streaming & JSON).
 *
 * @param {{ manager: object, dashboardHtml: string, port?: number, host?: string }} options
 */
export function startChatServer({ manager, dashboardHtml, port = 0, host = '127.0.0.1' }) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(dashboardHtml);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/repositories') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ repositories: manager.listRepositories() }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/session') {
      const sessionId = url.searchParams.get('sessionId');
      const session = sessionId ? manager.getSession(sessionId) : null;
      res.writeHead(session ? 200 : 404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(session ? { session } : { error: 'Session not found' }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/session/clear') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const cleared = body.sessionId ? manager.clearSession(body.sessionId) : false;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ cleared }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/chat') {
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const wantStream = Boolean(body.stream);

        if (wantStream) {
          res.writeHead(200, {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-cache',
          });
          const result = await manager.ask({
            sessionId: body.sessionId,
            repoId: body.repoId,
            query: body.query,
            onToken: (token) => {
              res.write(JSON.stringify({ type: 'token', token }) + '\n');
            },
          });
          res.write(JSON.stringify({ type: 'final', result }) + '\n');
          res.end();
          return;
        }

        const result = await manager.ask({
          sessionId: body.sessionId,
          repoId: body.repoId,
          query: body.query,
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      resolve({
        server,
        port: addr.port,
        url: `http://${host}:${addr.port}`,
        close: () => new Promise((resClose) => server.close(() => resClose())),
      });
    });
  });
}
