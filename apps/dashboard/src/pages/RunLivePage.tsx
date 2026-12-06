import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams, Link } from '@tanstack/react-router';
import { OctagonX, BarChart3 } from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { getRun, stopRun } from '../api/runs.js';
import { useMetricsStream } from '../hooks/useMetricsStream.js';
import { Card, CardHeader, CardTitle, CardBody, MetricCard } from '../components/Card.js';
import { RunStateBadge, OutcomeBadge } from '../components/Badge.js';
import { Alert } from '../components/Alert.js';
import { Spinner } from '../components/Spinner.js';
import { Modal } from '../components/Modal.js';

export function RunLivePage(): React.ReactElement {
  const { id: runId } = useParams({ strict: false }) as { id: string };
  const queryClient = useQueryClient();

  const [showStopModal, setShowStopModal] = useState(false);
  const [stopReason, setStopReason] = useState('Stopped by operator from dashboard');

  const runQuery = useQuery({
    queryKey: ['run', runId],
    queryFn: () => getRun(runId),
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      return ['queued', 'starting', 'running', 'stopping'].includes(state ?? '') ? 2000 : 10000;
    },
  });

  const run = runQuery.data;
  const isLive = ['queued', 'starting', 'running', 'stopping'].includes(run?.state ?? '');

  const { buckets, connectionStatus, reconnectAttempt, nextRetryInMs, summary } = useMetricsStream(runId, isLive);

  const stopMutation = useMutation({
    mutationFn: (reason: string) => stopRun(runId, reason),
    onSuccess: () => {
      setShowStopModal(false);
      queryClient.invalidateQueries({ queryKey: ['run', runId] });
      queryClient.invalidateQueries({ queryKey: ['runs'] });
    },
  });

  if (runQuery.isLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: '4rem' }}>
        <Spinner size="lg" />
      </div>
    );
  }

  if (!run) {
    return (
      <Alert variant="danger" title="Test Run Not Found">
        The requested test run <code>{runId}</code> does not exist.
      </Alert>
    );
  }

  // Prepare chart data from buckets
  const chartData = buckets.map((b) => {
    const timeLabel = new Date(b.bucketTimestamp || (b as any).bucketStart || Date.now()).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    return {
      time: timeLabel,
      p50: b.p50LatencyMs,
      p90: b.p90LatencyMs,
      p95: b.p95LatencyMs,
      p99: b.p99LatencyMs,
      rps: b.requestsPerSecond,
      vus: b.virtualUsers ?? (b as any).activeVUs ?? 0,
      errors: b.errorRatePct ?? 0,
    };
  });

  // Calculate live totals from latest bucket or summary
  const latestBucket = buckets[buckets.length - 1];
  const totalRequests = summary?.totalRequests ?? latestBucket?.totalRequests ?? 0;
  const errorRate = summary?.errorRatePct ?? latestBucket?.errorRatePct ?? 0;
  const currentP95 = summary?.currentP95 ?? latestBucket?.p95LatencyMs ?? null;
  const currentRps = summary?.currentRps ?? latestBucket?.requestsPerSecond ?? 0;
  const currentVUs = summary?.currentVus ?? latestBucket?.virtualUsers ?? (latestBucket as any)?.activeVUs ?? 0;

  return (
    <div style={{ paddingBottom: '3rem' }}>
      {/* Header bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '1.5rem',
          flexWrap: 'wrap',
          gap: '1rem',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.25rem', flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0, fontSize: '1.75rem', fontWeight: 700 }}>
              Live Test Execution
            </h1>
            <RunStateBadge state={run.state} />
            <OutcomeBadge outcome={run.outcome} />
            {isLive && (
              <span
                className={`badge ${
                  connectionStatus === 'connected'
                    ? 'badge-success'
                    : connectionStatus === 'reconnecting' || connectionStatus === 'connecting'
                    ? 'badge-warning'
                    : 'badge-danger'
                }`}
                title="Server-Sent Events live telemetry stream status"
              >
                {connectionStatus === 'connected'
                  ? '● SSE Live'
                  : connectionStatus === 'reconnecting'
                  ? `↻ Reconnecting (attempt #${reconnectAttempt}${nextRetryInMs ? `, ${Math.round(nextRetryInMs / 1000)}s` : ''})`
                  : connectionStatus === 'connecting'
                  ? '◌ Connecting SSE...'
                  : '✕ SSE Disconnected'}
              </span>
            )}
          </div>
          <div style={{ fontSize: '0.9rem', color: 'var(--gray-600)' }}>
            Target: <strong>{run.targetName}</strong> • Run ID: <code>{run.id}</code>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          {isLive ? (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => setShowStopModal(true)}
              disabled={run.state === 'stopping' || stopMutation.isPending}
            >
              <OctagonX className="h-4 w-4" aria-hidden="true" />
              <span>{run.state === 'stopping' ? 'Stopping Execution...' : 'Stop Test Run'}</span>
            </button>
          ) : (
            <Link to="/runs/$id/report" params={{ id: run.id }} className="btn btn-primary">
              <BarChart3 className="h-4 w-4" aria-hidden="true" />
              <span>View Full Report</span>
            </Link>
          )}
        </div>
      </div>

      {/* Terminal State Alert */}
      {!isLive && (
        <div
          style={{
            padding: '1rem 1.25rem',
            background: 'var(--gray-50)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius)',
            marginBottom: '1.5rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div>
            <strong>Execution Completed</strong>: This test finished with state{' '}
            <code>{run.state.toUpperCase()}</code> (Outcome: {run.outcome?.toUpperCase() ?? 'N/A'}).
            {run.stopReason && <span style={{ color: 'var(--danger)', marginLeft: '0.5rem' }}>({run.stopReason})</span>}
          </div>
          <Link to="/runs/$id/report" params={{ id: run.id }} className="btn btn-sm btn-outline">
            Inspect Report & Export CSV →
          </Link>
        </div>
      )}

      {/* Live Metrics Grid */}
      <div className="grid grid-4" style={{ marginBottom: '1.5rem' }}>
        <MetricCard label="TOTAL REQUESTS" value={totalRequests} sub="Scheduled GET requests" />
        <MetricCard
          label="ERROR RATE"
          value={errorRate != null ? `${Number(errorRate).toFixed(1)}%` : '0%'}
          variant={Number(errorRate) > 5 ? 'danger' : 'default'}
          sub="HTTP 4xx / 5xx / timeouts"
        />
        <MetricCard
          label="P95 LATENCY"
          value={currentP95 != null ? `${Math.round(currentP95)} ms` : 'Waiting for data...'}
          variant={currentP95 && currentP95 > 2000 ? 'warning' : 'default'}
          sub="95th percentile response"
        />
        <MetricCard
          label="CURRENT LOAD"
          value={`${currentRps} req/s`}
          sub={`${currentVUs} active virtual users`}
        />
      </div>

      {/* Real-time Latency Chart */}
      <Card style={{ marginBottom: '1.5rem' }}>
        <CardHeader>
          <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
            <CardTitle>Response Latency Percentiles (ms)</CardTitle>
            <span style={{ fontSize: '0.8rem', color: 'var(--gray-500)' }}>
              Stream: <code style={{ color: connectionStatus === 'connected' ? 'var(--success)' : 'var(--gray-500)' }}>{connectionStatus}</code>
            </span>
          </div>
        </CardHeader>
        <CardBody>
          {chartData.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--gray-500)' }}>
              <Spinner size="md" />
              <div style={{ marginTop: '0.75rem' }}>Awaiting first metric bucket from load engine...</div>
            </div>
          ) : (
            <div style={{ width: '100%', height: 300 }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="time" stroke="var(--gray-500)" fontSize={12} />
                  <YAxis stroke="var(--gray-500)" fontSize={12} unit="ms" />
                  <Tooltip
                    contentStyle={{
                      background: '#1e293b',
                      border: 'none',
                      borderRadius: '8px',
                      color: '#fff',
                    }}
                  />
                  <Legend />
                  <Line type="monotone" dataKey="p50" name="P50 Latency" stroke="#3b82f6" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="p90" name="P90 Latency" stroke="#eab308" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="p95" name="P95 Latency" stroke="#f97316" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="p99" name="P99 Latency" stroke="#ef4444" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Throughput & VUs Chart */}
      <Card style={{ marginBottom: '1.5rem' }}>
        <CardHeader>
          <CardTitle>Throughput & Active Virtual Users</CardTitle>
        </CardHeader>
        <CardBody>
          {chartData.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--gray-500)' }}>
              No throughput metrics collected yet.
            </div>
          ) : (
            <div style={{ width: '100%', height: 220 }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="time" stroke="var(--gray-500)" fontSize={12} />
                  <YAxis stroke="var(--gray-500)" fontSize={12} />
                  <Tooltip
                    contentStyle={{
                      background: '#1e293b',
                      border: 'none',
                      borderRadius: '8px',
                      color: '#fff',
                    }}
                  />
                  <Legend />
                  <Line type="monotone" dataKey="rps" name="Actual Rate (req/s)" stroke="#10b981" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="vus" name="Active VUs" stroke="#8b5cf6" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Manual Stop Confirmation Modal */}
      {showStopModal && (
        <Modal
          title="Stop Test Execution"
          isOpen={showStopModal}
          onClose={() => setShowStopModal(false)}
        >
          <div style={{ marginBottom: '1rem' }}>
            <p style={{ margin: 0, color: 'var(--gray-700)' }}>
              Stopping will gracefully signal the k6 process to terminate and flush collected measurements.
            </p>
          </div>
          <div style={{ marginBottom: '1.25rem' }}>
            <label htmlFor="stop-reason" className="form-label">
              Cancellation Reason
            </label>
            <input
              id="stop-reason"
              type="text"
              className="form-input"
              value={stopReason}
              onChange={(e) => setStopReason(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setShowStopModal(false)}
              disabled={stopMutation.isPending}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => stopMutation.mutate(stopReason)}
              disabled={stopMutation.isPending}
            >
              {stopMutation.isPending ? <Spinner size="sm" /> : 'Confirm Stop'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
