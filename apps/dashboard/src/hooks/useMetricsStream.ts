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

export type SseConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error';

export function useMetricsStream(runId: string | undefined, isLive: boolean) {
  const [buckets, setBuckets] = useState<MetricBucket[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<SseConnectionStatus>('idle');
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [nextRetryInMs, setNextRetryInMs] = useState<number | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!runId) return;

    let isCancelled = false;
    let attempt = 0;

    getRunMetrics(runId)
      .then((initialBuckets) => {
        if (!isCancelled && initialBuckets && initialBuckets.length > 0) {
          setBuckets(initialBuckets);
        }
      })
      .catch((err) => {
        console.warn('Initial metrics fetch error:', err);
      });

    if (!isLive) {
      setConnectionStatus('idle');
      setReconnectAttempt(0);
      setNextRetryInMs(null);
      return;
    }

    const sseUrl = `${BASE_URL}/api/v1/runs/${runId}/metrics`;

    const handleMetricData = (dataStr: string) => {
      try {
        const parsed = JSON.parse(dataStr);
        const newBucket: MetricBucket = parsed.bucket || parsed;
        if (newBucket && newBucket.bucketTimestamp) {
          setBuckets((prev) => {
            const exists = prev.some((b) => b.bucketTimestamp === newBucket.bucketTimestamp);
            if (exists) {
              return prev.map((b) => (b.bucketTimestamp === newBucket.bucketTimestamp ? newBucket : b));
            }
            const next = [...prev, newBucket];
            return next.slice(-120);
          });
        }
      } catch (e) {
        console.warn('Failed to parse SSE metric payload', e);
      }
    };

    const connect = () => {
      if (isCancelled) return;
      setConnectionStatus(attempt > 0 ? 'reconnecting' : 'connecting');

      try {
        const eventSource = new EventSource(sseUrl, { withCredentials: true });
        eventSourceRef.current = eventSource;

        eventSource.onopen = () => {
          if (!isCancelled) {
            attempt = 0;
            setReconnectAttempt(0);
            setNextRetryInMs(null);
            setConnectionStatus('connected');
          }
        };

        eventSource.onmessage = (event) => {
          handleMetricData(event.data);
        };

        eventSource.addEventListener('metric', (event: MessageEvent) => {
          handleMetricData(event.data);
        });

        eventSource.onerror = () => {
          if (isCancelled) return;
          eventSource.close();
          eventSourceRef.current = null;
          attempt += 1;
          const backoffMs = Math.min(15_000, 1_000 * Math.pow(2, attempt - 1));
          setReconnectAttempt(attempt);
          setNextRetryInMs(backoffMs);
          setConnectionStatus('reconnecting');
          reconnectTimerRef.current = setTimeout(connect, backoffMs);
        };
      } catch {
        setConnectionStatus('error');
      }
    };

    connect();

    // Fallback polling interval every 2.5 seconds alongside SSE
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
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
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
    reconnectAttempt,
    nextRetryInMs,
  };
}
