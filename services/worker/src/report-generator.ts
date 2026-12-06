import { calculatePercentile, type MetricBucket } from './metrics-parser.js';
import type { EffectiveRunConfig } from './k6-script-generator.js';
import type { CircuitBreakerState } from './circuit-breaker.js';
import { generateUlid } from './id.js';

export interface RunSummary {
  reportVersion: 1;
  runId: string;
  targetId: string;
  timestamps: {
    startedAt: string;
    completedAt: string;
    durationSeconds: number;
  };
  profile: {
    type: string;
    targetUrl: string;
  };
  workload: {
    requestedRateRps: number;
    requestedDurationSeconds: number;
    requestedMaxVUs: number;
    actualAvgRateRps: number;
    actualPeakRateRps: number;
    actualMaxVUs: number;
  };
  requests: {
    total: number;
    successful: number;
    failed: number;
    timeouts: number;
    errorRatePct: number;
  };
  latencies: {
    p50Ms: number | null;
    p90Ms: number | null;
    p95Ms: number | null;
    p99Ms: number | null;
    meanMs: number | null;
    minMs: number | null;
    maxMs: number | null;
  };
  throughput: {
    bytesReceived: number;
    bytesSent: number;
    bytesPerSecond: number;
  };
  statusCodes: Record<string, number>;
  thresholdOutcomes: Array<{
    metric: string;
    threshold: number;
    actual: number | null;
    passed: boolean;
  }>;
  circuitBreakerEvent: {
    triggered: boolean;
    reason: string | null;
    metric: string | null;
  } | null;
  dataQualityWarnings: string[];
  finalState: string;
  outcome: 'pass' | 'fail' | 'aborted' | 'error' | 'inconclusive';
}

export interface FindingInput {
  id: string;
  runId: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  category:
    | 'application-bottleneck'
    | 'database-pressure'
    | 'resource-exhaustion'
    | 'cdn-caching'
    | 'external-dependency'
    | 'rate-limiting'
    | 'worker-saturation'
    | 'recovery';
  confidence: 'confirmed' | 'likely' | 'possible';
  title: string;
  evidence: string;
  recommendation: string;
  affectedEndpoint: string | null;
  affectedStage: string | null;
  status: 'open';
}

export interface ReportGenerationInput {
  runId: string;
  targetId: string;
  config: EffectiveRunConfig;
  startedAt: Date;
  completedAt: Date;
  buckets: readonly MetricBucket[];
  allLatencies: readonly number[];
  totals: {
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    timeouts: number;
    bytesReceived: number;
    bytesSent: number;
    statusCodes: Record<string, number>;
  };
  circuitBreakerState: CircuitBreakerState;
  stopReason: string | null;
  wasStopped: boolean;
}

export interface RunReportResult {
  summary: RunSummary;
  findings: FindingInput[];
  outcome: 'pass' | 'fail' | 'aborted' | 'error' | 'inconclusive';
}

/**
 * Generates structured summary report and findings from raw run telemetry.
 */
export function generateRunReport(input: ReportGenerationInput): RunReportResult {
  const {
    runId,
    targetId,
    config,
    startedAt,
    completedAt,
    buckets,
    allLatencies,
    totals,
    circuitBreakerState,
    stopReason,
    wasStopped,
  } = input;

  const durationMs = Math.max(1000, completedAt.getTime() - startedAt.getTime());
  const durationSeconds = durationMs / 1000;

  // Latency calculation
  const sortedLatencies = [...allLatencies].sort((a, b) => a - b);
  const latencyCount = sortedLatencies.length;

  let meanMs: number | null = null;
  if (latencyCount > 0) {
    const sum = sortedLatencies.reduce((acc, v) => acc + v, 0);
    meanMs = Math.round((sum / latencyCount) * 100) / 100;
  }

  const p50Ms = latencyCount > 0 ? Math.round(calculatePercentile(sortedLatencies, 50) * 100) / 100 : null;
  const p90Ms = latencyCount > 0 ? Math.round(calculatePercentile(sortedLatencies, 90) * 100) / 100 : null;
  const p95Ms = latencyCount > 0 ? Math.round(calculatePercentile(sortedLatencies, 95) * 100) / 100 : null;
  const p99Ms = latencyCount > 0 ? Math.round(calculatePercentile(sortedLatencies, 99) * 100) / 100 : null;
  const minMs = latencyCount > 0 ? (sortedLatencies[0] ?? null) : null;
  const maxMs = latencyCount > 0 ? (sortedLatencies[latencyCount - 1] ?? null) : null;

  // Workload and throughput
  const actualAvgRateRps = Math.round((totals.totalRequests / durationSeconds) * 100) / 100;

  let actualPeakRateRps = 0;
  let actualMaxVUs = 0;
  for (const b of buckets) {
    if (b.requestsPerSecond > actualPeakRateRps) {
      actualPeakRateRps = b.requestsPerSecond;
    }
    if (b.activeVUs > actualMaxVUs) {
      actualMaxVUs = b.activeVUs;
    }
  }
  actualPeakRateRps = Math.round(actualPeakRateRps * 100) / 100;

  const bytesPerSecond = Math.round(totals.bytesReceived / durationSeconds);
  const errorRatePct =
    totals.totalRequests > 0
      ? Math.round((totals.failedRequests / totals.totalRequests) * 10000) / 100
      : 0;

  // Evaluate thresholds
  const thresholdOutcomes: RunSummary['thresholdOutcomes'] = [];

  // P95 threshold
  const p95Passed = p95Ms !== null ? p95Ms <= config.thresholds.p95_latency_ms : true;
  thresholdOutcomes.push({
    metric: 'p95_latency_ms',
    threshold: config.thresholds.p95_latency_ms,
    actual: p95Ms,
    passed: p95Passed,
  });

  // P99 threshold
  const p99Passed = p99Ms !== null ? p99Ms <= config.thresholds.p99_latency_ms : true;
  thresholdOutcomes.push({
    metric: 'p99_latency_ms',
    threshold: config.thresholds.p99_latency_ms,
    actual: p99Ms,
    passed: p99Passed,
  });

  // Max error rate threshold (configured as 0.0 - 1.0 fraction)
  const actualErrorRateFraction = totals.totalRequests > 0 ? totals.failedRequests / totals.totalRequests : 0;
  const errorRatePassed = actualErrorRateFraction <= config.thresholds.max_error_rate;
  thresholdOutcomes.push({
    metric: 'error_rate',
    threshold: config.thresholds.max_error_rate,
    actual: Math.round(actualErrorRateFraction * 1000) / 1000,
    passed: errorRatePassed,
  });

  // Data quality warnings
  const dataQualityWarnings: string[] = [];
  if (totals.totalRequests === 0) {
    dataQualityWarnings.push('Zero requests recorded during the test execution.');
  }
  if (wasStopped && durationSeconds < config.durationSeconds * 0.5) {
    dataQualityWarnings.push('Test terminated prior to 50% planned duration.');
  }
  if (latencyCount < totals.totalRequests) {
    dataQualityWarnings.push(`Latency samples (${latencyCount}) differ from total requests (${totals.totalRequests}).`);
  }

  // Determine outcome
  let outcome: 'pass' | 'fail' | 'aborted' | 'error' | 'inconclusive';

  if (totals.totalRequests === 0) {
    outcome = 'inconclusive';
  } else if (circuitBreakerState.triggered || wasStopped) {
    outcome = 'aborted';
  } else if (!p95Passed || !p99Passed || !errorRatePassed) {
    outcome = 'fail';
  } else {
    outcome = 'pass';
  }

  const finalState = wasStopped || circuitBreakerState.triggered ? 'aborted' : 'completed';

  const summary: RunSummary = {
    reportVersion: 1,
    runId,
    targetId,
    timestamps: {
      startedAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      durationSeconds: Math.round(durationSeconds),
    },
    profile: {
      type: config.profileType,
      targetUrl: config.targetUrl,
    },
    workload: {
      requestedRateRps: config.ratePerSecond,
      requestedDurationSeconds: config.durationSeconds,
      requestedMaxVUs: config.maxVUs,
      actualAvgRateRps,
      actualPeakRateRps,
      actualMaxVUs,
    },
    requests: {
      total: totals.totalRequests,
      successful: totals.successfulRequests,
      failed: totals.failedRequests,
      timeouts: totals.timeouts,
      errorRatePct,
    },
    latencies: {
      p50Ms,
      p90Ms,
      p95Ms,
      p99Ms,
      meanMs,
      minMs,
      maxMs,
    },
    throughput: {
      bytesReceived: totals.bytesReceived,
      bytesSent: totals.bytesSent,
      bytesPerSecond,
    },
    statusCodes: totals.statusCodes,
    thresholdOutcomes,
    circuitBreakerEvent: circuitBreakerState.triggered
      ? {
          triggered: true,
          reason: circuitBreakerState.reason,
          metric: circuitBreakerState.metric,
        }
      : null,
    dataQualityWarnings,
    finalState,
    outcome,
  };

  // Generate findings
  const findings: FindingInput[] = [];

  // 1. Failed Thresholds
  if (!p95Passed && p95Ms !== null) {
    findings.push({
      id: generateUlid(),
      runId,
      severity: 'high',
      category: 'application-bottleneck',
      confidence: 'confirmed',
      title: `P95 Latency Threshold Violated (${p95Ms.toFixed(0)}ms > ${config.thresholds.p95_latency_ms}ms)`,
      evidence: `Observed P95 latency was ${p95Ms.toFixed(0)}ms against the configured threshold of ${config.thresholds.p95_latency_ms}ms.`,
      recommendation: 'Inspect slow queries, optimize CPU-intensive handlers, or implement endpoint caching.',
      affectedEndpoint: config.targetUrl,
      affectedStage: null,
      status: 'open',
    });
  }

  if (!p99Passed && p99Ms !== null) {
    findings.push({
      id: generateUlid(),
      runId,
      severity: 'high',
      category: 'application-bottleneck',
      confidence: 'confirmed',
      title: `P99 Latency Threshold Violated (${p99Ms.toFixed(0)}ms > ${config.thresholds.p99_latency_ms}ms)`,
      evidence: `Observed P99 tail latency was ${p99Ms.toFixed(0)}ms against the configured threshold of ${config.thresholds.p99_latency_ms}ms.`,
      recommendation: 'Evaluate tail-latency spikes, garbage collection pauses, or database connection pool contention.',
      affectedEndpoint: config.targetUrl,
      affectedStage: null,
      status: 'open',
    });
  }

  if (!errorRatePassed) {
    findings.push({
      id: generateUlid(),
      runId,
      severity: 'critical',
      category: 'application-bottleneck',
      confidence: 'confirmed',
      title: `Error Rate Threshold Violated (${errorRatePct.toFixed(1)}% > ${(config.thresholds.max_error_rate * 100).toFixed(1)}%)`,
      evidence: `Observed error rate was ${errorRatePct.toFixed(1)}% with ${totals.failedRequests} failed requests out of ${totals.totalRequests}.`,
      recommendation: 'Examine server logs for HTTP 5xx responses, unhandled promise rejections, and infrastructure health.',
      affectedEndpoint: config.targetUrl,
      affectedStage: null,
      status: 'open',
    });
  }

  // 2. Insufficient load (rate not achieved)
  if (
    !wasStopped &&
    config.ratePerSecond >= 2 &&
    actualAvgRateRps < config.ratePerSecond * 0.75
  ) {
    findings.push({
      id: generateUlid(),
      runId,
      severity: 'medium',
      category: 'worker-saturation',
      confidence: 'likely',
      title: `Target Request Rate Not Met (${actualAvgRateRps.toFixed(1)} rps vs ${config.ratePerSecond} rps)`,
      evidence: `Worker achieved an average of ${actualAvgRateRps.toFixed(1)} requests/sec, which is below 75% of the target ${config.ratePerSecond} requests/sec.`,
      recommendation: 'Review worker system resource limits or increase maximum virtual user allocation.',
      affectedEndpoint: config.targetUrl,
      affectedStage: null,
      status: 'open',
    });
  }

  // 3. High Error Rate (> 10%)
  if (errorRatePct > 10 && errorRatePassed) {
    // If threshold didn't catch it but it's objectively high
    findings.push({
      id: generateUlid(),
      runId,
      severity: 'high',
      category: 'application-bottleneck',
      confidence: 'confirmed',
      title: `Elevated Error Rate Detected (${errorRatePct.toFixed(1)}%)`,
      evidence: `${totals.failedRequests} requests failed during the execution run.`,
      recommendation: 'Review target server access logs and monitor backend service health.',
      affectedEndpoint: config.targetUrl,
      affectedStage: null,
      status: 'open',
    });
  }

  // 4. Rate Limiting (HTTP 429)
  if (totals.statusCodes['429'] && totals.statusCodes['429'] > 0) {
    findings.push({
      id: generateUlid(),
      runId,
      severity: 'high',
      category: 'rate-limiting',
      confidence: 'confirmed',
      title: `Target Rate Limiting Enforced (${totals.statusCodes['429']} HTTP 429 Responses)`,
      evidence: `Target service throttled ${totals.statusCodes['429']} requests with HTTP 429 Too Many Requests.`,
      recommendation: 'Adjust API rate limits for testing or reduce test rate per second.',
      affectedEndpoint: config.targetUrl,
      affectedStage: null,
      status: 'open',
    });
  }

  // 5. Timeouts
  if (totals.timeouts > 0) {
    findings.push({
      id: generateUlid(),
      runId,
      severity: 'high',
      category: 'resource-exhaustion',
      confidence: 'confirmed',
      title: `Request Timeouts Encountered (${totals.timeouts} Timeouts)`,
      evidence: `${totals.timeouts} requests exceeded the request timeout window without receiving a response.`,
      recommendation: 'Investigate target connection pooling, network saturation, and long-running database transactions.',
      affectedEndpoint: config.targetUrl,
      affectedStage: null,
      status: 'open',
    });
  }

  // 6. Unexpected Redirects (301, 302, 307, 308)
  const redirectCodes = Object.entries(totals.statusCodes).filter(([code]) =>
    ['301', '302', '303', '307', '308'].includes(code)
  );
  if (redirectCodes.length > 0) {
    const redirectSummary = redirectCodes.map(([code, count]) => `${code}: ${count}`).join(', ');
    findings.push({
      id: generateUlid(),
      runId,
      severity: 'low',
      category: 'application-bottleneck',
      confidence: 'confirmed',
      title: 'Target Returned HTTP Redirects',
      evidence: `Load test received redirect responses: ${redirectSummary}. Worker does not follow redirects.`,
      recommendation: 'Configure test target URL directly to the destination URL to avoid unnecessary redirect overhead.',
      affectedEndpoint: config.targetUrl,
      affectedStage: null,
      status: 'open',
    });
  }

  // 7. Early termination finding
  if (wasStopped || circuitBreakerState.triggered) {
    findings.push({
      id: generateUlid(),
      runId,
      severity: 'info',
      category: 'recovery',
      confidence: 'confirmed',
      title: 'Test Run Stopped Prematurely',
      evidence: `Test stopped after ${Math.round(durationSeconds)}s of planned ${config.durationSeconds}s. Reason: ${stopReason || circuitBreakerState.reason || 'User stop requested'}.`,
      recommendation: 'Review circuit breaker triggers or operator stop commands before scheduling subsequent runs.',
      affectedEndpoint: config.targetUrl,
      affectedStage: null,
      status: 'open',
    });
  }

  return { summary, findings, outcome };
}
