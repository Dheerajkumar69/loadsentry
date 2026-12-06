export interface MetricEvent {
  timestamp: Date;
  metric: string;
  value: number;
  tags: Record<string, string>;
}

export interface MetricBucket {
  bucketStart: Date;
  bucketEnd: Date;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  latencies: number[];
  statusCodes: Record<string, number>;
  bytesReceived: number;
  bytesSent: number;
  timeouts: number;
  activeVUs: number;
  requestsPerSecond: number;
  p50LatencyMs: number | null;
  p90LatencyMs: number | null;
  p95LatencyMs: number | null;
  p99LatencyMs: number | null;
  minLatencyMs: number | null;
  maxLatencyMs: number | null;
  errorRatePct: number;
}

/**
 * Calculates a percentile value from a pre-sorted array of numbers.
 * Uses linear interpolation between closest ranks.
 */
export function calculatePercentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0] ?? 0;
  if (p <= 0) return sorted[0] ?? 0;
  if (p >= 100) return sorted[sorted.length - 1] ?? 0;

  const index = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;

  const valLower = sorted[lower] ?? 0;
  const valUpper = sorted[upper] ?? 0;
  return valLower * (1 - weight) + valUpper * weight;
}

/**
 * Parses a single line from k6 JSON output.
 * Returns null if the line is not a valid Metric Point.
 */
export function parseMetricLine(line: string): MetricEvent | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith('{')) {
    return null;
  }

  try {
    const parsed = JSON.parse(trimmed) as {
      type?: string;
      metric?: string;
      data?: {
        time?: string;
        value?: number;
        tags?: Record<string, unknown>;
      };
      tags?: Record<string, unknown>;
    };

    if (parsed.type !== 'Point' || !parsed.metric || !parsed.data) {
      return null;
    }

    const timeStr = parsed.data.time;
    const value = typeof parsed.data.value === 'number' ? parsed.data.value : 0;
    const rawTags = (parsed.data.tags ?? parsed.tags ?? {}) as Record<string, unknown>;

    const tags: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawTags)) {
      if (v !== undefined && v !== null) {
        tags[k] = String(v);
      }
    }

    const timestamp = timeStr ? new Date(timeStr) : new Date();

    return {
      timestamp: isNaN(timestamp.getTime()) ? new Date() : timestamp,
      metric: parsed.metric,
      value,
      tags,
    };
  } catch {
    return null;
  }
}

interface RawBucketData {
  bucketStart: Date;
  bucketEnd: Date;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  latencies: number[];
  statusCodes: Record<string, number>;
  bytesReceived: number;
  bytesSent: number;
  timeouts: number;
  lastVUs: number;
}

/**
 * Accumulates MetricEvents and produces discrete time buckets (default 5s).
 */
export class MetricAggregator {
  private readonly bucketDurationMs: number;
  private currentBucketStart: Date | null = null;
  private currentRaw: RawBucketData | null = null;
  private readonly completedBuckets: MetricBucket[] = [];
  private readonly allLatencies: number[] = [];

  // Overall totals across the entire run
  private grandTotalRequests = 0;
  private grandSuccessfulRequests = 0;
  private grandFailedRequests = 0;
  private grandTimeouts = 0;
  private grandBytesReceived = 0;
  private grandBytesSent = 0;
  private readonly grandStatusCodes: Record<string, number> = {};

  // For consecutive timeout tracking
  private consecutiveTimeouts = 0;

  constructor(bucketDurationMs = 5000) {
    this.bucketDurationMs = bucketDurationMs;
  }

  public addEvent(event: MetricEvent): void {
    const eventTime = event.timestamp.getTime();

    if (!this.currentBucketStart) {
      this.currentBucketStart = new Date(Math.floor(eventTime / this.bucketDurationMs) * this.bucketDurationMs);
      this.currentRaw = this.createEmptyRaw(this.currentBucketStart);
    }

    // If event is past the current bucket window, roll over bucket(s)
    const currentEnd = this.currentBucketStart.getTime() + this.bucketDurationMs;
    if (eventTime >= currentEnd) {
      this.flushCurrentBucket(new Date(currentEnd));
      this.currentBucketStart = new Date(Math.floor(eventTime / this.bucketDurationMs) * this.bucketDurationMs);
      this.currentRaw = this.createEmptyRaw(this.currentBucketStart);
    }

    const raw = this.currentRaw!;

    switch (event.metric) {
      case 'http_req_duration': {
        const latency = event.value;
        raw.latencies.push(latency);
        this.allLatencies.push(latency);
        break;
      }
      case 'http_reqs': {
        raw.totalRequests += 1;
        this.grandTotalRequests += 1;

        const statusStr = event.tags['status'];
        const statusCode = statusStr ? parseInt(statusStr, 10) : 0;

        if (statusCode > 0) {
          raw.statusCodes[statusStr!] = (raw.statusCodes[statusStr!] ?? 0) + 1;
          this.grandStatusCodes[statusStr!] = (this.grandStatusCodes[statusStr!] ?? 0) + 1;
        }

        // Check if timeout or error
        const isTimeout =
          statusCode === 0 ||
          statusCode === 408 ||
          statusCode === 504 ||
          (event.tags['error']?.toLowerCase().includes('timeout') ?? false);

        if (isTimeout) {
          raw.timeouts += 1;
          this.grandTimeouts += 1;
          this.consecutiveTimeouts += 1;
        } else {
          this.consecutiveTimeouts = 0;
        }
        break;
      }
      case 'http_req_failed': {
        if (event.value > 0) {
          raw.failedRequests += 1;
          this.grandFailedRequests += 1;
        } else {
          raw.successfulRequests += 1;
          this.grandSuccessfulRequests += 1;
        }
        break;
      }
      case 'data_received': {
        raw.bytesReceived += event.value;
        this.grandBytesReceived += event.value;
        break;
      }
      case 'data_sent': {
        raw.bytesSent += event.value;
        this.grandBytesSent += event.value;
        break;
      }
      case 'vus': {
        raw.lastVUs = Math.round(event.value);
        break;
      }
    }
  }

  public flushCurrentBucket(bucketEndTime?: Date): MetricBucket | null {
    if (!this.currentRaw || !this.currentBucketStart) {
      return null;
    }

    const raw = this.currentRaw;
    const start = this.currentBucketStart;
    const end = bucketEndTime ?? new Date(start.getTime() + this.bucketDurationMs);

    const sortedLatencies = [...raw.latencies].sort((a, b) => a - b);
    const durationSeconds = Math.max(1, (end.getTime() - start.getTime()) / 1000);
    const totalReqs = raw.totalRequests;
    const failedReqs = raw.failedRequests;

    const bucket: MetricBucket = {
      bucketStart: start,
      bucketEnd: end,
      totalRequests: totalReqs,
      successfulRequests: raw.successfulRequests,
      failedRequests: failedReqs,
      latencies: sortedLatencies,
      statusCodes: { ...raw.statusCodes },
      bytesReceived: raw.bytesReceived,
      bytesSent: raw.bytesSent,
      timeouts: raw.timeouts,
      activeVUs: raw.lastVUs,
      requestsPerSecond: totalReqs / durationSeconds,
      p50LatencyMs: sortedLatencies.length > 0 ? calculatePercentile(sortedLatencies, 50) : null,
      p90LatencyMs: sortedLatencies.length > 0 ? calculatePercentile(sortedLatencies, 90) : null,
      p95LatencyMs: sortedLatencies.length > 0 ? calculatePercentile(sortedLatencies, 95) : null,
      p99LatencyMs: sortedLatencies.length > 0 ? calculatePercentile(sortedLatencies, 99) : null,
      minLatencyMs: sortedLatencies.length > 0 ? (sortedLatencies[0] ?? null) : null,
      maxLatencyMs: sortedLatencies.length > 0 ? (sortedLatencies[sortedLatencies.length - 1] ?? null) : null,
      errorRatePct: totalReqs > 0 ? (failedReqs / totalReqs) * 100 : 0,
    };

    this.completedBuckets.push(bucket);
    this.currentRaw = null;
    this.currentBucketStart = null;

    return bucket;
  }

  public getCompletedBuckets(): readonly MetricBucket[] {
    return this.completedBuckets;
  }

  public getAllLatencies(): readonly number[] {
    return this.allLatencies;
  }

  public getConsecutiveTimeouts(): number {
    return this.consecutiveTimeouts;
  }

  public getGrandTotals() {
    return {
      totalRequests: this.grandTotalRequests,
      successfulRequests: this.grandSuccessfulRequests,
      failedRequests: this.grandFailedRequests,
      timeouts: this.grandTimeouts,
      bytesReceived: this.grandBytesReceived,
      bytesSent: this.grandBytesSent,
      statusCodes: { ...this.grandStatusCodes },
      consecutiveTimeouts: this.consecutiveTimeouts,
    };
  }

  /**
   * Calculates metrics over the recent window of seconds across buckets.
   */
  public getRecentWindowStats(windowSeconds: number) {
    const cutoff = Date.now() - windowSeconds * 1000;
    const recentBuckets = this.completedBuckets.filter(
      (b) => b.bucketEnd.getTime() >= cutoff
    );

    let totalRequests = 0;
    let failedRequests = 0;
    let timeouts = 0;
    const windowLatencies: number[] = [];

    for (const b of recentBuckets) {
      totalRequests += b.totalRequests;
      failedRequests += b.failedRequests;
      timeouts += b.timeouts;
      windowLatencies.push(...b.latencies);
    }

    // Include the active incomplete bucket if present
    if (this.currentRaw) {
      totalRequests += this.currentRaw.totalRequests;
      failedRequests += this.currentRaw.failedRequests;
      timeouts += this.currentRaw.timeouts;
      windowLatencies.push(...this.currentRaw.latencies);
    }

    windowLatencies.sort((a, b) => a - b);

    const recentErrorRate = totalRequests > 0 ? failedRequests / totalRequests : 0;
    const recentP95LatencyMs =
      windowLatencies.length > 0 ? calculatePercentile(windowLatencies, 95) : 0;

    return {
      totalRequests,
      failedRequests,
      timeouts,
      recentErrorRate,
      recentP95LatencyMs,
    };
  }

  private createEmptyRaw(start: Date): RawBucketData {
    return {
      bucketStart: start,
      bucketEnd: new Date(start.getTime() + this.bucketDurationMs),
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      latencies: [],
      statusCodes: {},
      bytesReceived: 0,
      bytesSent: 0,
      timeouts: 0,
      lastVUs: 0,
    };
  }
}
