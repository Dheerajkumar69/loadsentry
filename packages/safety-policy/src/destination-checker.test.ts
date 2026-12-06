import { describe, it, expect } from '@jest/globals';
import { isBlockedAddress, validateResolvedAddress } from './destination-checker.js';

describe('isBlockedAddress', () => {
  // ── IPv4 loopback ─────────────────────────────────────────────────────────
  describe('IPv4 loopback (127.0.0.0/8)', () => {
    it('blocks 127.0.0.1', () => expect(isBlockedAddress('127.0.0.1').blocked).toBe(true));
    it('blocks 127.0.0.0', () => expect(isBlockedAddress('127.0.0.0').blocked).toBe(true));
    it('blocks 127.255.255.255', () => expect(isBlockedAddress('127.255.255.255').blocked).toBe(true));
    it('blocks 127.1.2.3', () => expect(isBlockedAddress('127.1.2.3').blocked).toBe(true));
  });

  // ── IPv4 private ranges (RFC 1918) ────────────────────────────────────────
  describe('IPv4 private ranges (RFC 1918)', () => {
    it('blocks 10.0.0.1', () => expect(isBlockedAddress('10.0.0.1').blocked).toBe(true));
    it('blocks 10.255.255.255', () => expect(isBlockedAddress('10.255.255.255').blocked).toBe(true));
    it('blocks 172.16.0.1', () => expect(isBlockedAddress('172.16.0.1').blocked).toBe(true));
    it('blocks 172.31.255.255', () => expect(isBlockedAddress('172.31.255.255').blocked).toBe(true));
    it('does NOT block 172.32.0.1 (public)', () => expect(isBlockedAddress('172.32.0.1').blocked).toBe(false));
    it('does NOT block 172.15.255.255 (public)', () => expect(isBlockedAddress('172.15.255.255').blocked).toBe(false));
    it('blocks 192.168.0.1', () => expect(isBlockedAddress('192.168.0.1').blocked).toBe(true));
    it('blocks 192.168.255.255', () => expect(isBlockedAddress('192.168.255.255').blocked).toBe(true));
  });

  // ── Link-local and cloud metadata ─────────────────────────────────────────
  describe('Link-local / cloud metadata (169.254.0.0/16)', () => {
    it('blocks 169.254.169.254 (AWS/GCP/Azure metadata)', () => {
      expect(isBlockedAddress('169.254.169.254').blocked).toBe(true);
    });
    it('blocks 169.254.0.1', () => expect(isBlockedAddress('169.254.0.1').blocked).toBe(true));
    it('blocks 169.254.255.255', () => expect(isBlockedAddress('169.254.255.255').blocked).toBe(true));
  });

  // ── Multicast and reserved ────────────────────────────────────────────────
  describe('IPv4 multicast and reserved', () => {
    it('blocks 224.0.0.1 (multicast)', () => expect(isBlockedAddress('224.0.0.1').blocked).toBe(true));
    it('blocks 239.255.255.255 (multicast)', () => expect(isBlockedAddress('239.255.255.255').blocked).toBe(true));
    it('blocks 240.0.0.1 (reserved)', () => expect(isBlockedAddress('240.0.0.1').blocked).toBe(true));
    it('blocks 0.0.0.0 (unspecified)', () => expect(isBlockedAddress('0.0.0.0').blocked).toBe(true));
  });

  // ── Public IPv4 (should pass) ─────────────────────────────────────────────
  describe('Public IPv4 addresses (should not block)', () => {
    it('does NOT block 1.1.1.1 (Cloudflare)', () => expect(isBlockedAddress('1.1.1.1').blocked).toBe(false));
    it('does NOT block 8.8.8.8 (Google DNS)', () => expect(isBlockedAddress('8.8.8.8').blocked).toBe(false));
    it('does NOT block 203.0.113.1', () => expect(isBlockedAddress('203.0.113.1').blocked).toBe(false));
    it('does NOT block 93.184.216.34 (example.com)', () => expect(isBlockedAddress('93.184.216.34').blocked).toBe(false));
  });

  // ── IPv6 loopback and special addresses ───────────────────────────────────
  describe('IPv6 loopback and special', () => {
    it('blocks ::1 (loopback)', () => expect(isBlockedAddress('::1').blocked).toBe(true));
    it('blocks :: (unspecified)', () => expect(isBlockedAddress('::').blocked).toBe(true));
    it('blocks fe80::1 (link-local)', () => expect(isBlockedAddress('fe80::1').blocked).toBe(true));
    it('blocks fe80::1%eth0 would fail parse — test plain fe80', () => {
      expect(isBlockedAddress('fe80::').blocked).toBe(true);
    });
    it('blocks fc00::1 (unique local)', () => expect(isBlockedAddress('fc00::1').blocked).toBe(true));
    it('blocks fd00::1 (unique local)', () => expect(isBlockedAddress('fd00::1').blocked).toBe(true));
    it('blocks ff02::1 (multicast)', () => expect(isBlockedAddress('ff02::1').blocked).toBe(true));
  });

  // ── IPv4-mapped IPv6 (critical SSRF bypass vector) ────────────────────────
  describe('IPv4-mapped IPv6 — SSRF bypass vector (::ffff:x.x.x.x)', () => {
    it('blocks ::ffff:127.0.0.1 (loopback via mapped)', () => {
      expect(isBlockedAddress('::ffff:127.0.0.1').blocked).toBe(true);
    });
    it('blocks ::ffff:192.168.1.1 (private via mapped)', () => {
      expect(isBlockedAddress('::ffff:192.168.1.1').blocked).toBe(true);
    });
    it('blocks ::ffff:10.0.0.1 (private via mapped)', () => {
      expect(isBlockedAddress('::ffff:10.0.0.1').blocked).toBe(true);
    });
    it('blocks ::ffff:169.254.169.254 (metadata via mapped)', () => {
      expect(isBlockedAddress('::ffff:169.254.169.254').blocked).toBe(true);
    });
    it('does NOT block ::ffff:1.1.1.1 (public via mapped)', () => {
      expect(isBlockedAddress('::ffff:1.1.1.1').blocked).toBe(false);
    });
  });

  // ── Public IPv6 (should pass) ─────────────────────────────────────────────
  describe('Public IPv6 addresses (should not block)', () => {
    it('does NOT block 2001:4860:4860::8888 (Google DNS)', () => {
      expect(isBlockedAddress('2001:4860:4860::8888').blocked).toBe(false);
    });
    it('does NOT block 2606:4700:4700::1111 (Cloudflare)', () => {
      expect(isBlockedAddress('2606:4700:4700::1111').blocked).toBe(false);
    });
  });

  // ── Invalid / unparseable inputs ──────────────────────────────────────────
  describe('Invalid and unparseable inputs (fail-safe block)', () => {
    it('blocks empty string', () => expect(isBlockedAddress('').blocked).toBe(true));
    it('blocks non-IP string', () => expect(isBlockedAddress('not-an-ip').blocked).toBe(true));
    it('blocks hostname (not IP)', () => expect(isBlockedAddress('example.com').blocked).toBe(true));
    it('blocks partial IP', () => expect(isBlockedAddress('192.168').blocked).toBe(true));
    it('blocks SQL injection attempt', () => expect(isBlockedAddress("' OR 1=1 --").blocked).toBe(true));
  });
});

describe('validateResolvedAddress', () => {
  it('blocks private IP in production mode', () => {
    expect(validateResolvedAddress('example.com', '192.168.1.1', false).blocked).toBe(true);
  });

  it('allows private IP in dev mode (allowPrivate=true)', () => {
    expect(validateResolvedAddress('localhost', '127.0.0.1', true).blocked).toBe(false);
  });

  it('blocks loopback in production mode', () => {
    expect(validateResolvedAddress('localhost', '127.0.0.1', false).blocked).toBe(true);
  });

  it('allows public IP in production mode', () => {
    expect(validateResolvedAddress('example.com', '93.184.216.34', false).blocked).toBe(false);
  });
});
