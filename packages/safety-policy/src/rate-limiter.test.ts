import { describe, it, expect } from '@jest/globals';
import { validateTestParameters, calculateRequestBudget, isBudgetExhausted } from './rate-limiter.js';
import { DEFAULT_POLICY } from './policy-config.js';

describe('validateTestParameters', () => {
  describe('valid parameters', () => {
    it('allows parameters within all defaults', () => {
      const r = validateTestParameters(
        { virtualUsers: 3, requestsPerSecond: 3, durationSeconds: 30, totalRequests: 90 },
        DEFAULT_POLICY,
      );
      expect(r.allowed).toBe(true);
    });

    it('allows parameters at exact policy limits', () => {
      const r = validateTestParameters(
        {
          virtualUsers: DEFAULT_POLICY.maxVirtualUsers,
          requestsPerSecond: DEFAULT_POLICY.maxRequestsPerSecond,
          durationSeconds: DEFAULT_POLICY.maxDurationSeconds,
          totalRequests: DEFAULT_POLICY.maxTotalRequests,
        },
        DEFAULT_POLICY,
      );
      expect(r.allowed).toBe(true);
    });
  });

  describe('exceeding virtual user limit', () => {
    it('blocks VUs above limit', () => {
      const r = validateTestParameters(
        { virtualUsers: 100, requestsPerSecond: 1, durationSeconds: 10, totalRequests: 10 },
        DEFAULT_POLICY,
      );
      expect(r.allowed).toBe(false);
      expect(r.reason).toContain('Virtual users');
      expect(r.effectiveLimit).toBe(DEFAULT_POLICY.maxVirtualUsers);
    });

    it('blocks VUs = 0', () => {
      const r = validateTestParameters(
        { virtualUsers: 0, requestsPerSecond: 1, durationSeconds: 10, totalRequests: 10 },
        DEFAULT_POLICY,
      );
      expect(r.allowed).toBe(false);
    });

    it('blocks negative VUs', () => {
      const r = validateTestParameters(
        { virtualUsers: -1, requestsPerSecond: 1, durationSeconds: 10, totalRequests: 10 },
        DEFAULT_POLICY,
      );
      expect(r.allowed).toBe(false);
    });
  });

  describe('exceeding request rate limit', () => {
    it('blocks RPS above limit', () => {
      const r = validateTestParameters(
        { virtualUsers: 1, requestsPerSecond: 1000, durationSeconds: 10, totalRequests: 10 },
        DEFAULT_POLICY,
      );
      expect(r.allowed).toBe(false);
      expect(r.reason).toContain('rps');
    });

    it('blocks zero RPS', () => {
      const r = validateTestParameters(
        { virtualUsers: 1, requestsPerSecond: 0, durationSeconds: 10, totalRequests: 10 },
        DEFAULT_POLICY,
      );
      expect(r.allowed).toBe(false);
    });
  });

  describe('exceeding duration limit', () => {
    it('blocks duration above limit', () => {
      const r = validateTestParameters(
        { virtualUsers: 1, requestsPerSecond: 1, durationSeconds: 9999, totalRequests: 10 },
        DEFAULT_POLICY,
      );
      expect(r.allowed).toBe(false);
      expect(r.reason).toContain('Duration');
    });

    it('blocks duration below minimum', () => {
      const r = validateTestParameters(
        { virtualUsers: 1, requestsPerSecond: 1, durationSeconds: 5, totalRequests: 10 },
        DEFAULT_POLICY,
      );
      expect(r.allowed).toBe(false);
    });
  });

  describe('exceeding total request budget', () => {
    it('blocks budget above policy limit', () => {
      const r = validateTestParameters(
        { virtualUsers: 1, requestsPerSecond: 1, durationSeconds: 10, totalRequests: 99999 },
        DEFAULT_POLICY,
      );
      expect(r.allowed).toBe(false);
      expect(r.reason).toContain('budget');
    });

    it('blocks zero budget', () => {
      const r = validateTestParameters(
        { virtualUsers: 1, requestsPerSecond: 1, durationSeconds: 10, totalRequests: 0 },
        DEFAULT_POLICY,
      );
      expect(r.allowed).toBe(false);
    });
  });
});

describe('calculateRequestBudget', () => {
  it('uses time-based budget when smallest', () => {
    // 2 rps × 30s = 60, less than configured 300 and policy 1000
    expect(calculateRequestBudget(2, 30, 300, 1000)).toBe(60);
  });

  it('uses configured budget when smallest', () => {
    // 10 rps × 60s = 600, more than configured 50
    expect(calculateRequestBudget(10, 60, 50, 1000)).toBe(50);
  });

  it('uses policy max when smallest', () => {
    expect(calculateRequestBudget(10, 60, 1000, 100)).toBe(100);
  });

  it('all three equal — returns that value', () => {
    expect(calculateRequestBudget(1, 60, 60, 60)).toBe(60);
  });

  it('rounds up fractional result', () => {
    // 1.5 rps × 10s = 15 exactly
    expect(calculateRequestBudget(1.5, 10, 100, 1000)).toBe(15);
  });
});

describe('isBudgetExhausted', () => {
  it('returns false when under budget', () => {
    expect(isBudgetExhausted(50, 100)).toBe(false);
  });

  it('returns true when exactly at budget', () => {
    expect(isBudgetExhausted(100, 100)).toBe(true);
  });

  it('returns true when over budget', () => {
    expect(isBudgetExhausted(101, 100)).toBe(true);
  });
});
