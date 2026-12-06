import { readFileSync } from 'fs';
import { execFileSync } from 'child_process';
import assert from 'node:assert/strict';

/**
 * Verifies network isolation for the worker container:
 * 1. Static check: docker-compose.yml attaches `worker` ONLY to `internal-net`,
 *    and `internal-net` is marked `internal: true`.
 * 2. Runtime check (when Docker + running `loadsentry-worker` container are present):
 *    confirms `worker` cannot reach external IPs directly without HTTP_PROXY,
 *    while `egress:8080/health` is reachable on `internal-net`.
 */
function verifyComposeStaticConfig(): void {
  const composeRaw = readFileSync('docker-compose.yml', 'utf-8');

  // Extract worker service block up to the next top-level service
  const workerMatch = composeRaw.match(/^\s{2}worker:\n([\s\S]*?)(?=^\s{2}[a-z0-9_-]+:|^volumes:|^networks:)/m);
  assert.ok(workerMatch, 'Could not find worker service block in docker-compose.yml');
  const workerBlock = workerMatch[1] ?? '';

  const workerNetsMatch = workerBlock.match(/^\s{4}networks:\n((?:\s{6}-\s+[^\n]+\n?)+)/m);
  assert.ok(workerNetsMatch, 'worker service must declare networks in docker-compose.yml');
  const workerNets = (workerNetsMatch[1] ?? '')
    .split('\n')
    .map((l) => l.replace(/^\s*-\s*/, '').trim())
    .filter(Boolean);

  assert.deepEqual(
    workerNets,
    ['internal-net'],
    `worker must only be attached to internal-net, got: ${JSON.stringify(workerNets)}`
  );

  // Confirm internal-net is marked internal: true
  const networksMatch = composeRaw.match(/^networks:\n([\s\S]*)$/m);
  assert.ok(networksMatch, 'Could not find top-level networks block in docker-compose.yml');
  const networksBlock = networksMatch[1] ?? '';
  assert.match(
    networksBlock,
    /internal-net:\s*\n\s+internal:\s*true/,
    'internal-net must have internal: true in docker-compose.yml'
  );

  console.log('✅ Static Compose check passed: worker is isolated to internal-net (internal: true).');
}

function verifyRuntimeContainerIsolation(requireDocker: boolean): void {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore' });
  } catch {
    if (requireDocker) {
      throw new Error('Docker daemon is not available (--require-docker set).');
    }
    console.log('ℹ️  Docker daemon not available; skipping live container network probe.');
    return;
  }

  const running = execFileSync('docker', ['ps', '--filter', 'name=loadsentry-worker', '--format', '{{.Names}}'], {
    encoding: 'utf-8',
  }).trim();

  if (!running.includes('loadsentry-worker')) {
    if (requireDocker) {
      throw new Error('loadsentry-worker container is not running.');
    }
    console.log('ℹ️  loadsentry-worker container is not running; skipping live container network probe.');
    return;
  }

  // 1. Direct external IP reachability must fail without HTTP_PROXY
  const directCheck = execFileSync(
    'docker',
    [
      'exec',
      'loadsentry-worker',
      'node',
      '-e',
      `const net = require('net');
       const s = net.connect({ host: '1.1.1.1', port: 443, timeout: 3000 });
       s.on('connect', () => { console.error('UNEXPECTED_CONNECT'); process.exit(1); });
       s.on('error', () => { console.log('BLOCKED_AS_EXPECTED'); process.exit(0); });
       s.on('timeout', () => { console.log('TIMEOUT_BLOCKED'); process.exit(0); });`,
    ],
    { encoding: 'utf-8' }
  ).trim();
  assert.ok(
    directCheck.includes('BLOCKED_AS_EXPECTED') || directCheck.includes('TIMEOUT_BLOCKED'),
    `Expected direct external connection from worker to be blocked, got: ${directCheck}`
  );

  // 2. Egress proxy on internal-net must remain reachable
  const egressCheck = execFileSync(
    'docker',
    [
      'exec',
      'loadsentry-worker',
      'node',
      '-e',
      `fetch('http://egress:8080/health').then(r => { if (!r.ok) process.exit(1); console.log('EGRESS_OK'); }).catch(() => process.exit(1));`,
    ],
    { encoding: 'utf-8' }
  ).trim();
  assert.ok(egressCheck.includes('EGRESS_OK'), 'Expected worker to reach egress:8080/health on internal-net');

  console.log('✅ Live container check passed: worker cannot reach external IPs directly.');
}

const requireDocker = process.argv.includes('--require-docker');
verifyComposeStaticConfig();
verifyRuntimeContainerIsolation(requireDocker);
