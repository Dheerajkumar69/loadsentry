import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { app } from './server.js';

test('LoadSentry Fixture Server', async (t) => {
  let server: http.Server;
  const PORT = 44444;

  await new Promise<void>((resolve) => {
    server = app.listen(PORT, '127.0.0.1', () => resolve());
  });

  t.after(() => {
    server.close();
  });

  const get = (path: string, options?: http.RequestOptions) =>
    new Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: PORT,
          path,
          method: 'GET',
          ...options,
        },
        async (res) => {
          let body = '';
          for await (const chunk of res) {
            body += chunk;
          }
          resolve({ status: res.statusCode ?? 0, body, headers: res.headers });
        }
      );
      req.on('error', reject);
      req.end();
    });

  await t.test('GET /health returns healthy status', async () => {
    const res = await get('/health');
    assert.equal(res.status, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.status, 'healthy');
  });

  await t.test('GET /fast returns rapid response', async () => {
    const start = Date.now();
    const res = await get('/fast');
    const elapsed = Date.now() - start;
    assert.equal(res.status, 200);
    assert.ok(elapsed < 200);
    const data = JSON.parse(res.body);
    assert.equal(data.endpoint, 'fast');
  });

  await t.test('GET /delay?ms=150 enforces artificial latency', async () => {
    const start = Date.now();
    const res = await get('/delay?ms=150');
    const elapsed = Date.now() - start;
    assert.equal(res.status, 200);
    assert.ok(elapsed >= 140, `Expected elapsed >= 140ms, got ${elapsed}ms`);
    const data = JSON.parse(res.body);
    assert.equal(data.requestedMs, 150);
  });

  await t.test('GET /delay?ms=9999 rejects excessive delay with 400', async () => {
    const res = await get('/delay?ms=9999');
    assert.equal(res.status, 400);
  });

  await t.test('GET /status?code=500 returns controlled 500 error', async () => {
    const res = await get('/status?code=500');
    assert.equal(res.status, 500);
    const data = JSON.parse(res.body);
    assert.equal(data.status, 500);
  });

  await t.test('GET /status?code=999 rejects invalid status code with 400', async () => {
    const res = await get('/status?code=999');
    assert.equal(res.status, 400);
  });

  await t.test('GET /payload?bytes=64 returns exact bounded payload', async () => {
    const res = await get('/payload?bytes=64');
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 64);
  });

  await t.test('GET /payload?bytes=200000 rejects oversized payload with 413', async () => {
    const res = await get('/payload?bytes=200000');
    assert.equal(res.status, 413);
  });

  await t.test('Non-GET methods rejected with 405 Method Not Allowed', async () => {
    const res = await get('/fast', { method: 'POST' });
    assert.equal(res.status, 405);
  });
});
