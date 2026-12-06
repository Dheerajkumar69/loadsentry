import type { PolicyConfig } from './policy-config.js';

export interface RateLimitCheck {
  allowed: boolean;
  reason?: string;
  effectiveLimit?: number;
}

export interface TestParameters {
  virtualUsers: number;
  requestsPerSecond: number;
  durationSeconds: number;
  totalRequests: number;
}

/**
 * Validates that test parameters do not exceed policy limits.
 *
 * SECURITY: This is the server-side enforcement for test limits.
 * UI-side limits are NOT the authoritative control.
 * This function must be called on every test creation and job dispatch.
 */
export function validateTestParameters(
  params: TestParameters,
  policy: PolicyConfig,
): RateLimitCheck {
  if (!Number.isInteger(params.virtualUsers) || params.virtualUsers < 1) {
    return { allowed: false, reason: 'Virtual users must be a positive integer' };
  }
  if (params.virtualUsers > policy.maxVirtualUsers) {
    return {
      allowed: false,
      reason: `Virtual users (${params.virtualUsers}) exceeds policy limit (${policy.maxVirtualUsers})`,
      effectiveLimit: policy.maxVirtualUsers,
    };
  }
  if (params.requestsPerSecond <= 0 || params.requestsPerSecond > policy.maxRequestsPerSecond) {
    return {
      allowed: false,
      reason: `Request rate (${params.requestsPerSecond} rps) exceeds policy limit (${policy.maxRequestsPerSecond} rps)`,
      effectiveLimit: policy.maxRequestsPerSecond,
    };
  }
  if (!Number.isInteger(params.durationSeconds) || params.durationSeconds < 10) {
    return { allowed: false, reason: 'Duration must be at least 10 seconds' };
  }
  if (params.durationSeconds > policy.maxDurationSeconds) {
    return {
      allowed: false,
      reason: `Duration (${params.durationSeconds}s) exceeds policy limit (${policy.maxDurationSeconds}s)`,
      effectiveLimit: policy.maxDurationSeconds,
    };
  }
  if (!Number.isInteger(params.totalRequests) || params.totalRequests < 1) {
    return { allowed: false, reason: 'Total request budget must be a positive integer' };
  }
  if (params.totalRequests > policy.maxTotalRequests) {
    return {
      allowed: false,
      reason: `Total request budget (${params.totalRequests}) exceeds policy limit (${policy.maxTotalRequests})`,
      effectiveLimit: policy.maxTotalRequests,
    };
  }
  return { allowed: true };
}

/**
 * Calculate the effective request budget for a test.
 * Uses the MINIMUM of: time-based budget, configured budget, and policy max.
 * This prevents a budget larger than what can be sent in the test duration.
 */
export function calculateRequestBudget(
  requestsPerSecond: number,
  durationSeconds: number,
  configuredBudget: number,
  policyMaxBudget: number,
): number {
  const timeBased = Math.ceil(requestsPerSecond * durationSeconds);
  return Math.min(timeBased, configuredBudget, policyMaxBudget);
}

/**
 * Check whether a currently running test has exhausted its request budget.
 */
export function isBudgetExhausted(
  totalRequestsMade: number,
  budget: number,
): boolean {
  return totalRequestsMade >= budget;
}
