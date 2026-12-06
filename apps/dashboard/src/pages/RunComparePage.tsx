import React, { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { listRuns, getRun } from '../api/runs.js';
import { apiRequest } from '../api/client.js';
import { Card, CardHeader, CardTitle, CardBody } from '../components/Card.js';
import { Alert } from '../components/Alert.js';
import { Spinner } from '../components/Spinner.js';

interface ComparisonMetric {
  current: number | null;
  baseline: number | null;
  delta: number | null;
  pctDelta: number | null;
}

interface CompareResponse {
  baselineRunId: string;
  currentRunId: string;
  compatible: boolean;
  compatibilityWarnings: string[];
  comparisons: {
    p50LatencyMs: ComparisonMetric;
    p95LatencyMs: ComparisonMetric;
    p99LatencyMs: ComparisonMetric;
    errorRatePct: ComparisonMetric;
    avgRateRps: ComparisonMetric;
    totalRequests: ComparisonMetric;
    successfulRequests: ComparisonMetric;
    failedRequests: ComparisonMetric;
  };
  findings: string[];
}

export function RunComparePage(): React.ReactElement {
  const { id: currentRunId } = useParams({ strict: false }) as { id: string };
  const [selectedBaselineId, setSelectedBaselineId] = useState<string>('');

  const currentRunQuery = useQuery({
    queryKey: ['run', currentRunId],
    queryFn: () => getRun(currentRunId),
  });

  const currentRun = currentRunQuery.data;

  // Fetch past completed runs for comparison
  const candidateRunsQuery = useQuery({
    queryKey: ['runs', 'candidates', currentRun?.targetId],
    queryFn: () => listRuns({ limit: 50, state: 'completed' }),
    enabled: Boolean(currentRun),
  });

  const candidates = (candidateRunsQuery.data?.runs ?? []).filter((r) => r.id !== currentRunId);

  const compareMutation = useMutation({
    mutationFn: (baselineRunId: string) =>
      apiRequest<CompareResponse>(`/api/v1/runs/${currentRunId}/compare`, {
        method: 'POST',
        body: JSON.stringify({ baselineRunId }),
      }),
  });

  const comparison = compareMutation.data;

  const handleCompare = (baselineId: string) => {
    setSelectedBaselineId(baselineId);
    if (baselineId) {
      compareMutation.mutate(baselineId);
    }
  };

  if (currentRunQuery.isLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: '4rem' }}>
        <Spinner size="lg" />
      </div>
    );
  }

  if (!currentRun) {
    return (
      <Alert variant="danger" title="Run Not Found">
        Run <code>{currentRunId}</code> does not exist.
      </Alert>
    );
  }

  const renderDelta = (metric: ComparisonMetric, isLowerBetter = true, unit = '') => {
    if (metric.delta == null) return <span style={{ color: 'var(--gray-500)' }}>-</span>;
    const isZero = metric.delta === 0;
    const isBetter = isLowerBetter ? metric.delta < 0 : metric.delta > 0;
    const color = isZero ? 'var(--gray-600)' : isBetter ? 'var(--success)' : 'var(--danger)';
    const sign = metric.delta > 0 ? '+' : '';
    const pctSign = metric.pctDelta != null && metric.pctDelta > 0 ? '+' : '';

    return (
      <span style={{ color, fontWeight: 600 }}>
        {sign}
        {metric.delta} {unit}{' '}
        {metric.pctDelta != null && (
          <span style={{ fontSize: '0.8rem', fontWeight: 'normal' }}>
            ({pctSign}
            {metric.pctDelta}%)
          </span>
        )}
      </span>
    );
  };

  return (
    <div style={{ paddingBottom: '3rem', maxWidth: '1000px', margin: '0 auto' }}>
      <div style={{ marginBottom: '1.5rem' }}>
        <h1 style={{ margin: 0, fontSize: '1.75rem', fontWeight: 700 }}>Test Run Comparison</h1>
        <p style={{ margin: '0.25rem 0 0 0', color: 'var(--gray-600)' }}>
          Side-by-side performance regression and stability analysis between test runs.
        </p>
      </div>

      {/* Baseline Selector */}
      <Card style={{ marginBottom: '1.5rem' }}>
        <CardHeader>
          <CardTitle>Select Baseline Run</CardTitle>
        </CardHeader>
        <CardBody>
          <div className="grid grid-2" style={{ gap: '1rem', alignItems: 'center' }}>
            <div>
              <label htmlFor="baseline-select" className="form-label">
                Compare Current Run (<code>{currentRun.id.slice(0, 8)}</code>) against:
              </label>
              <select
                id="baseline-select"
                className="form-input"
                value={selectedBaselineId}
                onChange={(e) => handleCompare(e.target.value)}
              >
                <option value="">-- Choose a baseline run --</option>
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.targetName} • {c.startedAt ? new Date(c.startedAt).toLocaleString() : c.id.slice(0, 8)} •{' '}
                    {c.outcome?.toUpperCase()}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span style={{ fontSize: '0.85rem', color: 'var(--gray-600)' }}>
                Target: <strong>{currentRun.targetName}</strong> • Environment: <code>{currentRun.environment}</code>
              </span>
            </div>
          </div>
        </CardBody>
      </Card>

      {compareMutation.isPending && (
        <div style={{ textAlign: 'center', padding: '3rem' }}>
          <Spinner size="md" />
          <div style={{ marginTop: '0.75rem', color: 'var(--gray-600)' }}>Calculating regression deltas...</div>
        </div>
      )}

      {compareMutation.isError && (
        <Alert variant="danger" title="Comparison Failed">
          {(compareMutation.error as any)?.message || 'Failed to compare test runs'}
        </Alert>
      )}

      {comparison && (
        <>
          {comparison.compatibilityWarnings.length > 0 && (
            <div style={{ marginBottom: '1.5rem' }}>
              <Alert variant="warning" title="Compatibility Warning">
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {comparison.compatibilityWarnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </Alert>
            </div>
          )}

          {/* Side by side comparison table */}
          <Card style={{ marginBottom: '1.5rem' }}>
            <CardHeader>
              <CardTitle>Performance Metrics Delta</CardTitle>
            </CardHeader>
            <CardBody style={{ padding: 0 }}>
              <div className="table-container">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Metric</th>
                      <th>Baseline Run ({comparison.baselineRunId.slice(0, 8)})</th>
                      <th>Current Run ({comparison.currentRunId.slice(0, 8)})</th>
                      <th>Change (Δ)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td><strong>P50 Latency (Median)</strong></td>
                      <td>{comparison.comparisons.p50LatencyMs.baseline != null ? `${comparison.comparisons.p50LatencyMs.baseline} ms` : '-'}</td>
                      <td>{comparison.comparisons.p50LatencyMs.current != null ? `${comparison.comparisons.p50LatencyMs.current} ms` : '-'}</td>
                      <td>{renderDelta(comparison.comparisons.p50LatencyMs, true, 'ms')}</td>
                    </tr>
                    <tr>
                      <td><strong>P95 Latency</strong></td>
                      <td>{comparison.comparisons.p95LatencyMs.baseline != null ? `${comparison.comparisons.p95LatencyMs.baseline} ms` : '-'}</td>
                      <td>{comparison.comparisons.p95LatencyMs.current != null ? `${comparison.comparisons.p95LatencyMs.current} ms` : '-'}</td>
                      <td>{renderDelta(comparison.comparisons.p95LatencyMs, true, 'ms')}</td>
                    </tr>
                    <tr>
                      <td><strong>P99 Latency</strong></td>
                      <td>{comparison.comparisons.p99LatencyMs.baseline != null ? `${comparison.comparisons.p99LatencyMs.baseline} ms` : '-'}</td>
                      <td>{comparison.comparisons.p99LatencyMs.current != null ? `${comparison.comparisons.p99LatencyMs.current} ms` : '-'}</td>
                      <td>{renderDelta(comparison.comparisons.p99LatencyMs, true, 'ms')}</td>
                    </tr>
                    <tr>
                      <td><strong>Error Rate</strong></td>
                      <td>{comparison.comparisons.errorRatePct.baseline != null ? `${comparison.comparisons.errorRatePct.baseline}%` : '0%'}</td>
                      <td>{comparison.comparisons.errorRatePct.current != null ? `${comparison.comparisons.errorRatePct.current}%` : '0%'}</td>
                      <td>{renderDelta(comparison.comparisons.errorRatePct, true, '%')}</td>
                    </tr>
                    <tr>
                      <td><strong>Average Rate (req/s)</strong></td>
                      <td>{comparison.comparisons.avgRateRps.baseline != null ? `${comparison.comparisons.avgRateRps.baseline} rps` : '-'}</td>
                      <td>{comparison.comparisons.avgRateRps.current != null ? `${comparison.comparisons.avgRateRps.current} rps` : '-'}</td>
                      <td>{renderDelta(comparison.comparisons.avgRateRps, false, 'rps')}</td>
                    </tr>
                    <tr>
                      <td><strong>Total Requests</strong></td>
                      <td>{comparison.comparisons.totalRequests.baseline ?? '-'}</td>
                      <td>{comparison.comparisons.totalRequests.current ?? '-'}</td>
                      <td>{renderDelta(comparison.comparisons.totalRequests, false)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </CardBody>
          </Card>

          {/* Factual Conclusions */}
          <Card>
            <CardHeader>
              <CardTitle>Regression Conclusions</CardTitle>
            </CardHeader>
            <CardBody>
              {comparison.findings.length === 0 ? (
                <p style={{ margin: 0, color: 'var(--gray-600)' }}>
                  ✓ Performance and reliability measurements are consistent between runs.
                </p>
              ) : (
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {comparison.findings.map((f, idx) => (
                    <li key={idx} style={{ marginBottom: '0.4rem', color: 'var(--gray-800)', fontWeight: 500 }}>
                      {f}
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </>
      )}
    </div>
  );
}
