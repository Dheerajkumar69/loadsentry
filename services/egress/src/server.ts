try { process.loadEnvFile?.('.env'); } catch {}
try { process.loadEnvFile?.('../../.env'); } catch {}

import http, { type IncomingMessage, type ServerResponse } from 'http';
import net from 'net';
import dns from 'dns/promises';
import type { LookupOptions } from 'dns';
import { isBlockedAddress } from '@loadsentry/safety-policy';

export interface EgressConfig {
  port: number;
  host: string;
  allowPrivateTargets: boolean;
  approvedPorts: number[];
  approvedHostnames?: string[];
  apiBaseUrl?: string;
  workerSecret?: string;
  hostCacheTtlMs?: number;
  /** Optional DNS lookup override for testing DNS-rebinding protection. */
  dnsLookup?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
}

export function loadEgressConfig(): EgressConfig {
  const port = parseInt(process.env.EGRESS_PORT ?? process.env.PORT ?? '8080', 10);
  const host = process.env.EGRESS_HOST ?? '0.0.0.0';
  const allowPrivateTargets = process.env.ALLOW_PRIVATE_TARGETS === 'true';
  const approvedPorts = (process.env.APPROVED_PORTS ?? '80,443,4000')
    .split(',')
    .map((p) => parseInt(p.trim(), 10))
    .filter((p) => !isNaN(p));
  const approvedHostnames = process.env.APPROVED_HOSTNAMES
    ? process.env.APPROVED_HOSTNAMES.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)
    : undefined;
  const apiBaseUrl = process.env.API_BASE_URL?.trim().replace(/\/+$/, '') || undefined;
  const workerSecret = process.env.WORKER_SECRET?.trim() || undefined;
  const parsedTtl = parseInt(process.env.HOST_CACHE_TTL_MS ?? '5000', 10);
  const hostCacheTtlMs = Number.isFinite(parsedTtl) && parsedTtl > 0 ? parsedTtl : 5000;

  return {
    port,
    host,
    allowPrivateTargets,
    approvedPorts,
    ...(approvedHostnames ? { approvedHostnames } : {}),
    ...(apiBaseUrl ? { apiBaseUrl } : {}),
    ...(workerSecret ? { workerSecret } : {}),
    hostCacheTtlMs,
  };
}

/**
 * Parses a CONNECT authority string (e.g. `example.com:443` or `[::1]:443`).
 * Returns unbracketed lowercase hostname and numeric port, or null if invalid.
 */
export function parseConnectAuthority(authority: string): { hostname: string; port: number } | null {
  const trimmed = authority.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx <= 1) return null;
    const hostname = trimmed.slice(1, closeIdx).toLowerCase();
    const rest = trimmed.slice(closeIdx + 1);
    if (!rest) {
      return { hostname, port: 443 };
    }
    if (!rest.startsWith(':')) return null;
    const port = parseInt(rest.slice(1), 10);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { hostname, port };
  }

  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon === -1) {
    return { hostname: trimmed.toLowerCase(), port: 443 };
  }
  // Bare IPv6 without brackets has multiple colons and is invalid in CONNECT authority
  if (trimmed.indexOf(':') !== lastColon) {
    return null;
  }

  const hostname = trimmed.slice(0, lastColon).toLowerCase();
  const port = parseInt(trimmed.slice(lastColon + 1), 10);
  if (!hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }
  return { hostname, port };
}

function createPinnedLookup(chosen: { address: string; family: number }) {
  return (
    _hostname: string,
    options: LookupOptions | ((err: NodeJS.ErrnoException | null, address: any, family?: number) => void),
    callback?: (err: NodeJS.ErrnoException | null, address: any, family?: number) => void
  ) => {
    const cb = typeof options === 'function' ? options : callback!;
    if (typeof options === 'object' && options !== null && options.all) {
      cb(null, [{ address: chosen.address, family: chosen.family }]);
    } else {
      cb(null, chosen.address, chosen.family);
    }
  };
}

export function createEgressProxy(config: EgressConfig): http.Server {
  const cacheTtlMs = config.hostCacheTtlMs ?? 5000;
  let cachedHosts: Set<string> | null = null;
  let cacheExpiresAt = 0;
  let inFlightFetch: Promise<Set<string> | null> | null = null;

  async function fetchApprovedHosts(): Promise<Set<string> | null> {
    if (!config.apiBaseUrl) return null;

    const now = Date.now();
    if (cachedHosts !== null && now < cacheExpiresAt) {
      return cachedHosts;
    }

    if (inFlightFetch) {
      return inFlightFetch;
    }

    inFlightFetch = (async () => {
      try {
        const res = await fetch(`${config.apiBaseUrl}/api/v1/targets/approved-hosts`, {
          headers: {
            'x-worker-secret': config.workerSecret ?? '',
          },
          signal: AbortSignal.timeout(3000),
        });
        if (!res.ok) {
          cachedHosts = null;
          cacheExpiresAt = 0;
          return null;
        }
        const data = (await res.json()) as { hosts?: unknown };
        if (!Array.isArray(data.hosts)) {
          cachedHosts = null;
          cacheExpiresAt = 0;
          return null;
        }
        const hostSet = new Set(
          data.hosts
            .filter((h): h is string => typeof h === 'string')
            .map((h) => h.trim().toLowerCase())
            .filter(Boolean)
        );
        cachedHosts = hostSet;
        cacheExpiresAt = Date.now() + cacheTtlMs;
        return hostSet;
      } catch {
        // Fail closed when API is unreachable
        cachedHosts = null;
        cacheExpiresAt = 0;
        return null;
      } finally {
        inFlightFetch = null;
      }
    })();

    return inFlightFetch;
  }

  async function isHostnameAllowed(hostname: string): Promise<boolean> {
    const normalized = hostname.toLowerCase();
    if (config.approvedHostnames && config.approvedHostnames.includes(normalized)) {
      return true;
    }
    if (config.apiBaseUrl) {
      const dynamicHosts = await fetchApprovedHosts();
      if (!dynamicHosts) {
        return false;
      }
      return dynamicHosts.has(normalized);
    }
    // If neither static approvedHostnames nor apiBaseUrl is configured, allow (e.g. unit tests)
    return !config.approvedHostnames;
  }

  async function resolveAddresses(hostname: string): Promise<Array<{ address: string; family: number }>> {
    const ipFamily = net.isIP(hostname);
    if (ipFamily !== 0) {
      return [{ address: hostname, family: ipFamily }];
    }
    if (config.dnsLookup) {
      return config.dnsLookup(hostname);
    }
    return dns.lookup(hostname, { all: true });
  }

  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    // 1. Health check endpoint
    if (req.url === '/health' || req.url === '/ready') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'healthy', service: 'loadsentry-egress-proxy' }));
      return;
    }

    try {
      let targetUrlStr = req.url || '';
      if (targetUrlStr.startsWith('/http://') || targetUrlStr.startsWith('/https://')) {
        targetUrlStr = targetUrlStr.slice(1);
      }

      if (!targetUrlStr.startsWith('http://') && !targetUrlStr.startsWith('https://')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid URL. Only HTTP proxy requests supported.' }));
        return;
      }

      const targetUrl = new URL(targetUrlStr);
      const rawHost = targetUrl.hostname.toLowerCase();
      const hostname =
        rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
      const port = targetUrl.port
        ? parseInt(targetUrl.port, 10)
        : targetUrl.protocol === 'https:'
          ? 443
          : 80;

      // 3. Port check
      if (!config.approvedPorts.includes(port)) {
        res.writeHead(403, {
          'Content-Type': 'application/json',
          'X-LoadSentry-Blocked': 'true',
        });
        res.end(JSON.stringify({ error: `Port ${port} is not allowed by egress policy.` }));
        return;
      }

      // 4. Approved hostname check (static and/or dynamic verified-targets list)
      if (!(await isHostnameAllowed(hostname))) {
        res.writeHead(403, {
          'Content-Type': 'application/json',
          'X-LoadSentry-Blocked': 'true',
        });
        res.end(JSON.stringify({ error: `Destination host "${hostname}" is not approved.` }));
        return;
      }

      // 5. DNS resolution and SSRF address check
      const addresses = await resolveAddresses(hostname);
      if (addresses.length === 0) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `DNS resolution failed for "${hostname}"` }));
        return;
      }

      for (const addr of addresses) {
        const check = isBlockedAddress(addr.address);
        if (check.blocked && !config.allowPrivateTargets) {
          res.writeHead(403, {
            'Content-Type': 'application/json',
            'X-LoadSentry-Blocked': 'true',
          });
          res.end(
            JSON.stringify({
              error: `Destination IP "${addr.address}" blocked by safety policy: ${check.reason}`,
            })
          );
          return;
        }
      }

      const chosen = addresses[0]!;

      // 6. Forward the request using pinned IP lookup to prevent DNS-rebinding TOCTOU
      const forwardReq = http.request(
        {
          host: hostname,
          port,
          path: targetUrl.pathname + targetUrl.search,
          method: req.method,
          lookup: createPinnedLookup(chosen),
          headers: {
            ...req.headers,
            host: targetUrl.host,
          },
        },
        (forwardRes) => {
          res.writeHead(forwardRes.statusCode ?? 502, forwardRes.headers);
          forwardRes.pipe(res);
        }
      );

      forwardReq.on('error', (err) => {
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `Egress forwarding error: ${err.message}` }));
        }
      });

      req.pipe(forwardReq);
    } catch (err: any) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message || 'Internal proxy error' }));
      }
    }
  });

  // Handle HTTPS CONNECT tunneling
  server.on('connect', async (req: IncomingMessage, clientSocket: net.Socket, head: Buffer) => {
    try {
      const parsed = parseConnectAuthority(req.url || '');
      if (!parsed) {
        clientSocket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        clientSocket.destroy();
        return;
      }
      const { hostname, port } = parsed;

      // Port check
      if (!config.approvedPorts.includes(port)) {
        clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        clientSocket.destroy();
        return;
      }

      // Approved hostname check
      if (!(await isHostnameAllowed(hostname))) {
        clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        clientSocket.destroy();
        return;
      }

      // DNS lookup and SSRF address check
      const addresses = await resolveAddresses(hostname);
      if (addresses.length === 0) {
        clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
        clientSocket.destroy();
        return;
      }

      for (const addr of addresses) {
        const check = isBlockedAddress(addr.address);
        if (check.blocked && !config.allowPrivateTargets) {
          clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          clientSocket.destroy();
          return;
        }
      }

      const chosen = addresses[0]!;

      // Establish connection to target using pinned IP lookup to prevent DNS-rebinding TOCTOU
      const targetSocket = net.connect(
        {
          host: hostname,
          port,
          lookup: createPinnedLookup(chosen),
        },
        () => {
          clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head.length > 0) {
            targetSocket.write(head);
          }
          clientSocket.pipe(targetSocket);
          targetSocket.pipe(clientSocket);
        }
      );

      targetSocket.on('error', () => {
        clientSocket.destroy();
      });

      clientSocket.on('error', () => {
        targetSocket.destroy();
      });
    } catch {
      clientSocket.write('HTTP/1.1 500 Internal Error\r\n\r\n');
      clientSocket.destroy();
    }
  });

  return server;
}

if (process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js')) {
  const config = loadEgressConfig();
  const server = createEgressProxy(config);
  server.listen(config.port, config.host, () => {
    console.log(
      JSON.stringify({
        level: 'info',
        service: 'loadsentry-egress',
        message: `Egress safety proxy listening on ${config.host}:${config.port}`,
        config: {
          allowPrivateTargets: config.allowPrivateTargets,
          approvedPorts: config.approvedPorts,
          dynamicWhitelistEnabled: Boolean(config.apiBaseUrl),
        },
      })
    );
  });
}
