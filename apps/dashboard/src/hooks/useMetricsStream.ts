import { useState, useEffect, useRef } from 'react';
import type { MetricBucket } from '@loadsentry/shared-schemas';
import { BASE_URL } from '../api/client.js';
import { getRunMetrics } from '../api/runs.js';

export interface LiveMetricsSummary {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  currentP95: number | null;
  currentRps: number | null;
  currentVus: number | null;
  errorRatePct: number | null;
}

export function useMetricsStream(runId: string | undefined, isLive: boolean) {
  const [buckets, setBuckets] = useState<MetricBucket[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<'idle' | 'connecting' | 'connected' | 'disconnected' | 'error'>('idle');
  const eventSourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    if (!runId) return;

    // First load initial historical metrics for this run
    let isCancelled = false;
    getRunMetrics(runId)
      .then((initialBuckets) => {
        if (!isCancelled && initialBuckets && initialBuckets.length > 0) {
          setBuckets(initialBuckets);
        }
      })
      .catch((err) => {
        console.warn('Initial metrics fetch error:', err);
      });

    // If test is not live (e.g. already finished), do not open SSE
    if (!isLive) {
      setConnectionStatus('idle');
      return;
    }

    setConnectionStatus('connecting');

    const sseUrl = `${BASE_URL}/api/v1/runs/${runId}/metrics`;
    let eventSource: EventSource;

    try {
      eventSource = new EventSource(sseUrl, { withCredentials: true });
      eventSourceRef.current = eventSource;

      eventSource.onopen = () => {
        if (!isCancelled) {
          setConnectionStatus('connected');
        }
      };

      const handleMetricData = (dataStr: string) => {
        try {
          const parsed = JSON.parse(dataStr);
          const newBucket: MetricBucket = parsed.bucket || parsed;
          if (newBucket && newBucket.bucketTimestamp) {
            setBuckets((prev) => {
              // Avoid duplicate timestamps
              const exists = prev.some((b) => b.bucketTimestamp === newBucket.bucketTimestamp);
              if (exists) {
                return prev.map((b) => (b.bucketTimestamp === newBucket.bucketTimestamp ? newBucket : b));
              }
              const next = [...prev, newBucket];
              // Keep last 120 buckets
              return next.slice(-120);
            });
          }
        } catch (e) {
          console.warn('Failed to parse SSE metric payload', e);
        }
      };

      eventSource.onmessage = (event) => {
        handleMetricData(event.data);
      };

      eventSource.addEventListener('metric', (event: MessageEvent) => {
        handleMetricData(event.data);
      });

      eventSource.onerror = () => {
        if (!isCancelled) {
          setConnectionStatus('error');
        }
      };
    } catch {
      setConnectionStatus('error');
    }

    // Fallback polling interval every 2.5 seconds if SSE has issues or alongside SSE
    const pollInterval = setInterval(() => {
      if (isCancelled) return;
      getRunMetrics(runId)
        .then((fetched) => {
          if (!isCancelled && fetched && fetched.length > 0) {
            setBuckets((prev) => {
              if (fetched.length >= prev.length) {
                return fetched;
              }
              return prev;
            });
          }
        })
        .catch(() => {
          // Ignore poll error
        });
    }, 2500);

    return () => {
      isCancelled = true;
      clearInterval(pollInterval);
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
    };
  }, [runId, isLive]);

  // Compute live summary stats
  const latestBucket = buckets.length > 0 ? buckets[buckets.length - 1] : null;

  // Compute cumulative request counts from buckets
  let cumulativeTotal = 0;
  let cumulativeSuccess = 0;
  let cumulativeFailed = 0;

  for (const b of buckets) {
    cumulativeTotal += b.totalRequests || 0;
    cumulativeSuccess += b.successfulRequests || 0;
    cumulativeFailed += b.failedRequests || 0;
  }

  const summary: LiveMetricsSummary = {
    totalRequests: latestBucket?.totalRequests !== undefined && buckets.length === 1 ? latestBucket.totalRequests : cumulativeTotal,
    successfulRequests: latestBucket?.successfulRequests !== undefined && buckets.length === 1 ? latestBucket.successfulRequests : cumulativeSuccess,
    failedRequests: latestBucket?.failedRequests !== undefined && buckets.length === 1 ? latestBucket.failedRequests : cumulativeFailed,
    currentP95: latestBucket?.p95LatencyMs ?? null,
    currentRps: latestBucket?.requestsPerSecond ?? null,
    currentVus: latestBucket?.virtualUsers ?? null,
    errorRatePct: latestBucket?.errorRatePct ?? (cumulativeTotal > 0 ? Math.round((cumulativeFailed / cumulativeTotal) * 10000) / 100 : null),
  };

  return {
    buckets,
    summary,
    connectionStatus,
  };
}
