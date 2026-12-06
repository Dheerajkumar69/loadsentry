import { describe, it, expect } from '@jest/globals';
import { validateTargetUrl, validateRedirectUrl, validatePathScope } from './url-validator.js';

describe('validateTargetUrl', () => {
  // ── Valid URLs ─────────────────────────────────────────────────────────────
  describe('valid URLs', () => {
    it('accepts https://example.com', () => {
      const r = validateTargetUrl('https://example.com');
      expect(r.valid).toBe(true);
      expect(r.hostname).toBe('example.com');
    });

    it('accepts http://example.com with http scheme allowed', () => {
      expect(validateTargetUrl('http://example.com', ['http', 'https']).valid).toBe(true);
    });

    it('accepts URL with path', () => {
      expect(validateTargetUrl('https://example.com/api/v1').valid).toBe(true);
    });

    it('accepts URL with allowed port', () => {
      expect(validateTargetUrl('https://example.com:8443', ['https'], [8443]).valid).toBe(true);
    });

    it('returns normalized URL without query/fragment', () => {
      const r = validateTargetUrl('https://example.com/path?q=1#frag');
      expect(r.valid).toBe(true);
      expect(r.normalizedUrl).toContain('example.com');
      expect(r.normalizedUrl).not.toContain('?q=1');
    });
  });

  // ── SSRF: loopback ────────────────────────────────────────────────────────
  describe('SSRF protection — loopback addresses', () => {
    it('blocks http://127.0.0.1', () => {
      expect(validateTargetUrl('http://127.0.0.1').valid).toBe(false);
    });
    it('blocks http://127.0.0.1:80', () => {
      expect(validateTargetUrl('http://127.0.0.1:80', ['http', 'https'], [80]).valid).toBe(false);
    });
    it('blocks IPv6 loopback http://[::1]', () => {
      expect(validateTargetUrl('http://[::1]').valid).toBe(false);
    });
  });

  // ── SSRF: private ranges ──────────────────────────────────────────────────
  describe('SSRF protection — private addresses', () => {
    it('blocks http://192.168.1.1', () => expect(validateTargetUrl('http://192.168.1.1').valid).toBe(false));
    it('blocks http://10.0.0.1', () => expect(validateTargetUrl('http://10.0.0.1').valid).toBe(false));
    it('blocks http://172.16.0.1', () => expect(validateTargetUrl('http://172.16.0.1').valid).toBe(false));
  });

  // ── SSRF: cloud metadata ──────────────────────────────────────────────────
  describe('SSRF protection — cloud metadata endpoint', () => {
    it('blocks http://169.254.169.254', () => {
      expect(validateTargetUrl('http://169.254.169.254').valid).toBe(false);
    });
    it('blocks http://169.254.0.1', () => {
      expect(validateTargetUrl('http://169.254.0.1').valid).toBe(false);
    });
  });

  // ── SSRF: IPv4-mapped IPv6 bypass ─────────────────────────────────────────
  describe('SSRF protection — IPv4-mapped IPv6 bypass vectors', () => {
    it('blocks http://[::ffff:127.0.0.1]', () => {
      expect(validateTargetUrl('http://[::ffff:127.0.0.1]').valid).toBe(false);
    });
    it('blocks http://[::ffff:192.168.1.1]', () => {
      expect(validateTargetUrl('http://[::ffff:192.168.1.1]').valid).toBe(false);
    });
    it('blocks http://[::ffff:169.254.169.254]', () => {
      expect(validateTargetUrl('http://[::ffff:169.254.169.254]').valid).toBe(false);
    });
  });

  // ── Credentials in URL ────────────────────────────────────────────────────
  describe('URLs with embedded credentials', () => {
    it('blocks http://user@example.com', () => {
      expect(validateTargetUrl('http://user@example.com').valid).toBe(false);
    });
    it('blocks http://user:pass@example.com', () => {
      expect(validateTargetUrl('http://user:pass@example.com').valid).toBe(false);
    });
    it('blocks https://token@api.example.com', () => {
      expect(validateTargetUrl('https://token@api.example.com').valid).toBe(false);
    });
  });

  // ── Disallowed schemes ────────────────────────────────────────────────────
  describe('Disallowed URL schemes', () => {
    it('blocks file:///etc/passwd', () => {
      expect(validateTargetUrl('file:///etc/passwd').valid).toBe(false);
    });
    it('blocks ftp://example.com', () => {
      expect(validateTargetUrl('ftp://example.com').valid).toBe(false);
    });
    it('blocks javascript:alert(1)', () => {
      expect(validateTargetUrl('javascript:alert(1)').valid).toBe(false);
    });
    it('blocks data:text/html,...', () => {
      expect(validateTargetUrl('data:text/html,<h1>xss</h1>').valid).toBe(false);
    });
    it('blocks gopher://example.com', () => {
      expect(validateTargetUrl('gopher://example.com').valid).toBe(false);
    });
  });

  // ── Disallowed ports ──────────────────────────────────────────────────────
  describe('Disallowed ports', () => {
    it('blocks port 22 (SSH)', () => {
      expect(validateTargetUrl('https://example.com:22', ['https'], [443]).valid).toBe(false);
    });
    it('blocks port 25 (SMTP)', () => {
      expect(validateTargetUrl('http://example.com:25', ['http'], [80]).valid).toBe(false);
    });
    it('blocks port 5432 (Postgres)', () => {
      expect(validateTargetUrl('http://example.com:5432', ['http'], [80]).valid).toBe(false);
    });
    it('blocks port 6379 (Redis)', () => {
      expect(validateTargetUrl('http://example.com:6379', ['http'], [80]).valid).toBe(false);
    });
  });

  // ── Malformed inputs ──────────────────────────────────────────────────────
  describe('Malformed and edge case inputs', () => {
    it('blocks empty string', () => expect(validateTargetUrl('').valid).toBe(false));
    it('blocks whitespace only', () => expect(validateTargetUrl('   ').valid).toBe(false));
    it('blocks URL exceeding 2048 chars', () => {
      expect(validateTargetUrl('https://example.com/' + 'a'.repeat(3000)).valid).toBe(false);
    });
    it('blocks https:// with no hostname', () => {
      expect(validateTargetUrl('https://').valid).toBe(false);
    });
    it('blocks URL with null byte', () => {
      expect(validateTargetUrl('https://example.com\x00.attacker.com').valid).toBe(false);
    });
  });

  // ── Development mode ──────────────────────────────────────────────────────
  describe('Development mode (allowPrivateAddresses=true)', () => {
    it('allows http://127.0.0.1:4000 in dev mode', () => {
      const r = validateTargetUrl('http://127.0.0.1:4000', ['http', 'https'], [4000], true);
      expect(r.valid).toBe(true);
    });
    it('allows http://192.168.1.1 in dev mode', () => {
      const r = validateTargetUrl('http://192.168.1.1', ['http', 'https'], [], true);
      expect(r.valid).toBe(true);
    });
  });
});

describe('validateRedirectUrl', () => {
  it('allows redirect within same host and authorized path', () => {
    const r = validateRedirectUrl('https://example.com/about', 'example.com', ['/']);
    expect(r.valid).toBe(true);
  });

  it('blocks redirect to different hostname', () => {
    const r = validateRedirectUrl('https://attacker.com/steal', 'example.com', ['/']);
    expect(r.valid).toBe(false);
    expect(r.error).toContain('attacker.com');
  });

  it('blocks redirect to private address', () => {
    const r = validateRedirectUrl('http://192.168.1.1', 'example.com', ['/']);
    expect(r.valid).toBe(false);
  });

  it('blocks redirect outside authorized path scope', () => {
    const r = validateRedirectUrl('https://example.com/admin/secret', 'example.com', ['/api']);
    expect(r.valid).toBe(false);
  });

  it('allows redirect to path within scope', () => {
    const r = validateRedirectUrl('https://example.com/api/v2/users', 'example.com', ['/api']);
    expect(r.valid).toBe(true);
  });
});

describe('validatePathScope', () => {
  it('allows exact match', () => expect(validatePathScope('/api', ['/api'])).toBe(true));
  it('allows path within prefix', () => expect(validatePathScope('/api/v1/users', ['/api'])).toBe(true));
  it('blocks path outside scope', () => expect(validatePathScope('/admin', ['/api'])).toBe(false));
  it('prevents prefix injection: /apikey should not match /api scope', () => {
    expect(validatePathScope('/apikey', ['/api'])).toBe(false);
  });
  it('root scope allows everything', () => expect(validatePathScope('/anything/at/all', ['/'])).toBe(true));
  it('blocks empty path', () => expect(validatePathScope('', ['/'])).toBe(false));
  it('blocks path not starting with /', () => expect(validatePathScope('relative', ['/'])).toBe(false));
});
