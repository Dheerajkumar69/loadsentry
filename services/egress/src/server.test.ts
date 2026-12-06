import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createEgressProxy, parseConnectAuthority } from './server.js';

test('parseConnectAuthority', () => {
  assert.deepEqual(parseConnectAuthority('example.com:443'), { hostname: 'example.com', port: 443 });
  assert.deepEqual(parseConnectAuthority('example.com'), { hostname: 'example.com', port: 443 });
  assert.deepEqual(parseConnectAuthority('[::1]:443'), { hostname: '::1', port: 443 });
  assert.deepEqual(parseConnectAuthority('[2001:DB8::1]:8443'), { hostname: '2001:db8::1', port: 8443 });
  assert.deepEqual(parseConnectAuthority('[::1]'), { hostname: '::1', port: 443 });
  assert.equal(parseConnectAuthority('::1:443'), null);
  assert.equal(parseConnectAuthority(''), null);
  assert.equal(parseConnectAuthority('example.com:99999'), null);
});

test('Egress Safety Proxy', async (t) => {
  // Mock target server on port 45555
  const mockTarget = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ target: 'ok', path: req.url }));
  });

  await new Promise<void>((resolve) => mockTarget.listen(45555, '127.0.0.1', resolve));

  // Mock API server for dynamic approved-hosts
  const expectedSecret = 'test-worker-secret-at-least-32-chars!!';
  const approvedList = ['approved.test'];
  const mockApi = http.createServer((req, res) => {
    if (req.url === '/api/v1/targets/approved-hosts') {
      if (req.headers['x-worker-secret'] !== expectedSecret) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ hosts: approvedList }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => mockApi.listen(48089, '127.0.0.1', resolve));

  // Egress proxy with allowPrivateTargets: false
  const proxyBlocked = createEgressProxy({
    port: 48081,
    host: '127.0.0.1',
    allowPrivateTargets: false,
    approvedPorts: [80, 443, 45555],
  });

  await new Promise<void>((resolve) => proxyBlocked.listen(48081, '127.0.0.1', resolve));

  // Egress proxy with allowPrivateTargets: true (dev mode)
  const proxyAllowed = createEgressProxy({
    port: 48082,
    host: '127.0.0.1',
    allowPrivateTargets: true,
    approvedPorts: [80, 443, 45555],
  });

  await new Promise<void>((resolve) => proxyAllowed.listen(48082, '127.0.0.1', resolve));

  // Egress proxy with dynamic approved-hosts + custom DNS lookup (DNS-rebinding protection)
  let dnsCalls = 0;
  const proxyDynamic = createEgressProxy({
    port: 48083,
    host: '127.0.0.1',
    allowPrivateTargets: true,
    approvedPorts: [80, 443, 45555],
    apiBaseUrl: 'http://127.0.0.1:48089',
    workerSecret: expectedSecret,
    hostCacheTtlMs: 50,
    dnsLookup: async (hostname) => {
      dnsCalls += 1;
      if (hostname === 'approved.test') {
        return [{ address: '127.0.0.1', family: 4 }];
      }
      return [];
    },
  });

  await new Promise<void>((resolve) => proxyDynamic.listen(48083, '127.0.0.1', resolve));

  // Egress proxy with wrong worker secret (should fail closed)
  const proxyBadSecret = createEgressProxy({
    port: 48084,
    host: '127.0.0.1',
    allowPrivateTargets: true,
    approvedPorts: [80, 443, 45555],
    apiBaseUrl: 'http://127.0.0.1:48089',
    workerSecret: 'wrong-secret',
  });

  await new Promise<void>((resolve) => proxyBadSecret.listen(48084, '127.0.0.1', resolve));

  t.after(() => {
    mockTarget.close();
    mockApi.close();
    proxyBlocked.close();
    proxyAllowed.close();
    proxyDynamic.close();
    proxyBadSecret.close();
  });

  await t.test('health check returns 200', async () => {
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      http.get('http://127.0.0.1:48081/health', resolve).on('error', reject);
    });
    assert.equal(res.statusCode, 200);
  });

  await t.test('blocks loopback IP 127.0.0.1 when allowPrivateTargets is false', async () => {
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      http.get('http://127.0.0.1:48081/http://127.0.0.1:45555/fast', resolve).on('error', reject);
    });
    assert.equal(res.statusCode, 403);
    assert.equal(res.headers['x-loadsentry-blocked'], 'true');
  });

  await t.test('blocks metadata IP 169.254.169.254', async () => {
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      http.get('http://127.0.0.1:48081/http://169.254.169.254/latest/meta-data', resolve).on('error', reject);
    });
    assert.equal(res.statusCode, 403);
  });

  await t.test('blocks unapproved ports with 403', async () => {
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      http.get('http://127.0.0.1:48081/http://example.com:22/ssh', resolve).on('error', reject);
    });
    assert.equal(res.statusCode, 403);
  });

  await t.test('allows local fixture when allowPrivateTargets is true', async () => {
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      http.get('http://127.0.0.1:48082/http://127.0.0.1:45555/fast', resolve).on('error', reject);
    });
    assert.equal(res.statusCode, 200);
    let body = '';
    for await (const chunk of res) {
      body += chunk;
    }
    const data = JSON.parse(body);
    assert.equal(data.target, 'ok');
  });

  await t.test('blocks IPv6 CONNECT [::1]:45555 when allowPrivateTargets is false', async () => {
    const statusLine = await new Promise<string>((resolve, reject) => {
      const socket = net.connect(48081, '127.0.0.1', () => {
        socket.write('CONNECT [::1]:45555 HTTP/1.1\r\nHost: [::1]:45555\r\n\r\n');
      });
      socket.once('data', (chunk) => {
        resolve(chunk.toString('utf-8').split('\r\n')[0] ?? '');
        socket.destroy();
      });
      socket.on('error', reject);
    });
    assert.equal(statusLine, 'HTTP/1.1 403 Forbidden');
  });

  await t.test('dynamic whitelist allows verified host and pins DNS lookup', async () => {
    dnsCalls = 0;
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      http.get('http://127.0.0.1:48083/http://approved.test:45555/fast', resolve).on('error', reject);
    });
    assert.equal(res.statusCode, 200);
    assert.equal(dnsCalls, 1);
    let body = '';
    for await (const chunk of res) {
      body += chunk;
    }
    assert.equal(JSON.parse(body).target, 'ok');
  });

  await t.test('dynamic whitelist blocks unverified host with 403', async () => {
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      http.get('http://127.0.0.1:48083/http://unverified.test:45555/fast', resolve).on('error', reject);
    });
    assert.equal(res.statusCode, 403);
    assert.equal(res.headers['x-loadsentry-blocked'], 'true');
  });

  await t.test('dynamic whitelist fails closed when API auth fails', async () => {
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      http.get('http://127.0.0.1:48084/http://approved.test:45555/fast', resolve).on('error', reject);
    });
    assert.equal(res.statusCode, 403);
  });
});
