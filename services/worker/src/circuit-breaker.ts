export interface CircuitBreakerConfig {
  errorRateThreshold: number;      // e.g., 0.05 = 5%
  errorRateWindowSeconds: number;  // e.g., 30
  latencyThresholdMs: number;      // e.g., 5000
  latencyWindowSeconds: number;    // e.g., 30
  consecutiveTimeoutLimit: number; // e.g., 10
  maxDurationSeconds: number;
  maxTotalRequests: number;
}

export interface CircuitBreakerState {
  triggered: boolean;
  reason: string | null;
  metric: string | null;
  threshold: number | null;
  observedValue: number | null;
  triggeredAt: Date | null;
}

/**
 * Evaluates current test execution metrics against circuit breaker thresholds.
 * Returns whether any breaker triggered and the root cause.
 */
export function evaluateCircuitBreakers(
  config: CircuitBreakerConfig,
  currentMetrics: {
    totalRequests: number;
    failedRequests: number;
    timeouts: number;
    consecutiveTimeouts: number;
    recentErrorRate: number;  // 0.0 to 1.0 over window
    recentP95LatencyMs: number;  // in milliseconds over window
    elapsedSeconds: number;
  }
): CircuitBreakerState {
  const now = new Date();

  // 1. Enforce max run duration
  if (currentMetrics.elapsedSeconds > config.maxDurationSeconds) {
    return {
      triggered: true,
      reason: `Max duration exceeded (${Math.round(currentMetrics.elapsedSeconds)}s > ${config.maxDurationSeconds}s)`,
      metric: 'duration_seconds',
      threshold: config.maxDurationSeconds,
      observedValue: currentMetrics.elapsedSeconds,
      triggeredAt: now,
    };
  }

  // 2. Enforce total request budget
  if (currentMetrics.totalRequests >= config.maxTotalRequests) {
    return {
      triggered: true,
      reason: `Request budget reached (${currentMetrics.totalRequests} >= ${config.maxTotalRequests})`,
      metric: 'total_requests',
      threshold: config.maxTotalRequests,
      observedValue: currentMetrics.totalRequests,
      triggeredAt: now,
    };
  }

  // 3. Consecutive timeouts limit (fail-fast on target down)
  if (
    config.consecutiveTimeoutLimit > 0 &&
    currentMetrics.consecutiveTimeouts >= config.consecutiveTimeoutLimit
  ) {
    return {
      triggered: true,
      reason: `Consecutive timeout limit reached (${currentMetrics.consecutiveTimeouts} >= ${config.consecutiveTimeoutLimit})`,
      metric: 'consecutive_timeouts',
      threshold: config.consecutiveTimeoutLimit,
      observedValue: currentMetrics.consecutiveTimeouts,
      triggeredAt: now,
    };
  }

  // 4. Error rate threshold (require at least 5 requests sample size to avoid false alarms)
  if (
    currentMetrics.totalRequests >= 5 &&
    currentMetrics.recentErrorRate > config.errorRateThreshold
  ) {
    return {
      triggered: true,
      reason: `Error rate threshold exceeded (${(currentMetrics.recentErrorRate * 100).toFixed(1)}% > ${(config.errorRateThreshold * 100).toFixed(1)}%)`,
      metric: 'error_rate',
      threshold: config.errorRateThreshold,
      observedValue: currentMetrics.recentErrorRate,
      triggeredAt: now,
    };
  }

  // 5. Latency threshold
  if (
    config.latencyThresholdMs > 0 &&
    currentMetrics.recentP95LatencyMs > config.latencyThresholdMs
  ) {
    return {
      triggered: true,
      reason: `P95 latency threshold exceeded (${currentMetrics.recentP95LatencyMs.toFixed(0)}ms > ${config.latencyThresholdMs}ms)`,
      metric: 'p95_latency_ms',
      threshold: config.latencyThresholdMs,
      observedValue: currentMetrics.recentP95LatencyMs,
      triggeredAt: now,
    };
  }

  return {
    triggered: false,
    reason: null,
    metric: null,
    threshold: null,
    observedValue: null,
    triggeredAt: null,
  };
}
