try { process.loadEnvFile?.('.env'); } catch {}
try { process.loadEnvFile?.('../../.env'); } catch {}

import express, { type Express, type Request, type Response } from 'express';

const app: Express = express();
const PORT = parseInt(process.env.FIXTURE_PORT ?? '4000', 10);
const HOST = process.env.HOST || '0.0.0.0';

// Configurable via env vars
const SLOW_LATENCY_MS = parseInt(process.env.FIXTURE_SLOW_LATENCY_MS ?? '500', 10);
const ERROR_RATE_PCT = parseFloat(process.env.FIXTURE_ERROR_RATE_PCT ?? '0');
const DEGRADED_LATENCY_MS = parseInt(process.env.FIXTURE_DEGRADED_LATENCY_MS ?? '200', 10);

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

const startTime = Date.now();
let requestCount = 0;

const ALLOWED_STATUS_CODES = new Set([200, 201, 400, 401, 403, 404, 429, 500, 502, 503, 504]);

// 1. Fast successful endpoint — baseline measurement
app.get(['/', '/fast'], (_req: Request, res: Response) => {
  requestCount++;
  res.json({
    status: 'ok',
    service: 'loadsentry-fixture',
    endpoint: 'fast',
    requestCount,
    uptimeMs: Date.now() - startTime,
  });
});

// 2. Configurable latency endpoint
app.get('/slow', async (_req: Request, res: Response) => {
  requestCount++;
  await sleep(SLOW_LATENCY_MS);
  res.json({ status: 'ok', endpoint: 'slow', latencyMs: SLOW_LATENCY_MS });
});

// 3. Variable latency endpoint (jitter simulation)
app.get('/variable', async (_req: Request, res: Response) => {
  requestCount++;
  const jitter = Math.floor(Math.random() * DEGRADED_LATENCY_MS);
  await sleep(jitter);
  res.json({ status: 'ok', endpoint: 'variable', latencyMs: jitter });
});

// 4. Configurable error endpoint
app.get('/errors', (_req: Request, res: Response) => {
  requestCount++;
  if (Math.random() * 100 < ERROR_RATE_PCT) {
    res.status(500).json({ error: 'Simulated server error', endpoint: 'errors' });
    return;
  }
  res.json({ status: 'ok', endpoint: 'errors' });
});

// 5. Rate-limit simulation (simple in-memory)
const rateLimitWindow = new Map<string, number[]>();
app.get('/rate-limited', (req: Request, res: Response) => {
  requestCount++;
  const ip = req.ip ?? 'unknown';
  const now = Date.now();
  const windowMs = 10000; // 10 second window
  const windowLimit = 10;

  const times = (rateLimitWindow.get(ip) ?? []).filter(t => now - t < windowMs);
  times.push(now);
  rateLimitWindow.set(ip, times);

  if (times.length > windowLimit) {
    res.status(429)
      .set('Retry-After', '10')
      .json({ error: 'Rate limit exceeded', retryAfter: 10 });
    return;
  }
  res.json({ status: 'ok', endpoint: 'rate-limited', requestsInWindow: times.length, limit: windowLimit });
});

// 6. Deterministic response sizes
app.get('/size/:bytes', (req: Request, res: Response) => {
  requestCount++;
  const paramBytes = req.params['bytes'];
  const rawBytes = typeof paramBytes === 'string' ? paramBytes : (Array.isArray(paramBytes) && typeof paramBytes[0] === 'string' ? paramBytes[0] : '100');
  const bytes = Math.min(parseInt(rawBytes, 10), 102400); // Max 100KB
  const payload = 'x'.repeat(bytes);
  res.type('text/plain').send(payload);
});

// 7. Health check endpoint
app.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'healthy',
    uptime: process.uptime(),
    requestCount,
    config: {
      slowLatencyMs: SLOW_LATENCY_MS,
      errorRatePct: ERROR_RATE_PCT,
      degradedLatencyMs: DEGRADED_LATENCY_MS,
    },
  });
});

// 8. Echo endpoint (returns request info)
app.get('/echo', (req: Request, res: Response) => {
  requestCount++;
  res.json({
    method: req.method,
    path: req.path,
    // Redact Authorization and Cookie headers
    headers: Object.fromEntries(
      Object.entries(req.headers).filter(([k]) => !['authorization', 'cookie'].includes(k.toLowerCase()))
    ),
    query: req.query,
    timestamp: new Date().toISOString(),
  });
});

// 9. Recovery endpoint - responds immediately even under load
app.get('/recovery', (_req: Request, res: Response) => {
  requestCount++;
  res.json({ status: 'ok', endpoint: 'recovery', timestamp: Date.now() });
});

// 10. Delay endpoint: GET /delay?ms=N
// Validates N is integer, 0 <= N <= 5000 (reject values > 5000 with 400)
// Sleeps for exactly N milliseconds
// Returns: { status: 'ok', endpoint: 'delay', requestedMs: N, actualMs: <measured> }
app.get('/delay', async (req: Request, res: Response) => {
  const msRaw = req.query.ms;
  if (typeof msRaw !== 'string' || !/^\d+$/.test(msRaw.trim())) {
    res.status(400).json({ error: 'Query parameter "ms" must be an integer between 0 and 5000' });
    return;
  }
  const n = parseInt(msRaw.trim(), 10);
  if (n < 0 || n > 5000) {
    res.status(400).json({ error: 'Query parameter "ms" must be between 0 and 5000' });
    return;
  }

  requestCount++;
  const start = Date.now();
  await sleep(n);
  const actualMs = Date.now() - start;
  res.json({
    status: 'ok',
    endpoint: 'delay',
    requestedMs: n,
    actualMs,
  });
});

// 11. Deterministic status endpoint: GET /status?code=N
// Validates code is in allowlist: [200, 201, 400, 401, 403, 404, 429, 500, 502, 503, 504]
// Returns HTTP status N with body: { status: N, endpoint: 'status' }
// Reject unknown codes with 400 error
app.get('/status', (req: Request, res: Response) => {
  const codeRaw = req.query.code;
  if (typeof codeRaw !== 'string' || !/^\d+$/.test(codeRaw.trim())) {
    res.status(400).json({ error: 'Query parameter "code" must be a valid HTTP status code', endpoint: 'status' });
    return;
  }
  const code = parseInt(codeRaw.trim(), 10);
  if (!ALLOWED_STATUS_CODES.has(code)) {
    res.status(400).json({ error: `Status code ${code} is not allowed`, endpoint: 'status' });
    return;
  }

  requestCount++;
  res.status(code).json({ status: code, endpoint: 'status' });
});

// 12. Payload size endpoint: GET /payload?bytes=N
// Validates N is integer, 1 <= N <= 102400 (100KB max)
// Returns exactly N bytes of 'x' characters as text/plain
// Reject N > 102400 with 413
app.get('/payload', (req: Request, res: Response) => {
  const bytesRaw = req.query.bytes;
  if (typeof bytesRaw !== 'string' || !/^\d+$/.test(bytesRaw.trim())) {
    res.status(400).json({ error: 'Query parameter "bytes" must be an integer between 1 and 102400' });
    return;
  }
  const n = parseInt(bytesRaw.trim(), 10);
  if (n < 1) {
    res.status(400).json({ error: 'Query parameter "bytes" must be at least 1' });
    return;
  }
  if (n > 102400) {
    res.status(413).json({ error: 'Payload size exceeds 102400 bytes limit' });
    return;
  }

  requestCount++;
  res.type('text/plain').send('x'.repeat(n));
});

// 13. Scenario helper endpoint: GET /scenario?name=<name>
// - name=latency_high: delays 800ms and returns 200
// - name=errors_high: returns 500 30% of the time, else 200
// - name=slow_5xx: delays 1000ms then returns 503
// - name=healthy: immediately returns 200
// Return 400 for unknown scenario names.
app.get('/scenario', async (req: Request, res: Response) => {
  const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';

  switch (name) {
    case 'latency_high': {
      requestCount++;
      await sleep(800);
      res.status(200).json({ status: 'ok', scenario: 'latency_high', delayMs: 800 });
      return;
    }
    case 'errors_high': {
      requestCount++;
      if (Math.random() < 0.3) {
        res.status(500).json({ error: 'Simulated server error', scenario: 'errors_high' });
        return;
      }
      res.status(200).json({ status: 'ok', scenario: 'errors_high' });
      return;
    }
    case 'slow_5xx': {
      requestCount++;
      await sleep(1000);
      res.status(503).json({ error: 'Simulated service unavailable', scenario: 'slow_5xx', delayMs: 1000 });
      return;
    }
    case 'healthy': {
      requestCount++;
      res.status(200).json({ status: 'ok', scenario: 'healthy' });
      return;
    }
    default: {
      res.status(400).json({ error: `Unknown scenario: ${name || '(missing)'}`, scenario: name });
      return;
    }
  }
});

// Reject all non-GET methods for safety
app.all('*', (req: Request, res: Response) => {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed', allowed: ['GET'] });
    return;
  }
  res.status(404).json({ error: 'Not found' });
});

if (process.env.NODE_ENV !== 'test' && (process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js'))) {
  app.listen(PORT, HOST, () => {
    console.log(JSON.stringify({
      level: 'info',
      service: 'loadsentry-fixture',
      message: `Fixture server listening on ${HOST}:${PORT}`,
      config: { SLOW_LATENCY_MS, ERROR_RATE_PCT, DEGRADED_LATENCY_MS, HOST, PORT },
    }));
  });
}

export { app };
