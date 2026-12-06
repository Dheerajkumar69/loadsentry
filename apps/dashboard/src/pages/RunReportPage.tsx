import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams, Link } from '@tanstack/react-router';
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
import { getRunReport } from '../api/runs.js';
import { BASE_URL } from '../api/client.js';
import { Card, CardHeader, CardTitle, CardBody, MetricCard } from '../components/Card.js';
import { RunStateBadge, OutcomeBadge } from '../components/Badge.js';
import { Alert } from '../components/Alert.js';
import { Spinner } from '../components/Spinner.js';

export function RunReportPage(): React.ReactElement {
  const { id: runId } = useParams({ strict: false }) as { id: string };
  const [activeTab, setActiveTab] = useState<'overview' | 'metrics' | 'findings'>('overview');

  const reportQuery = useQuery({
    queryKey: ['report', runId],
    queryFn: () => getRunReport(runId),
  });

  const report = reportQuery.data;

  if (reportQuery.isLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: '4rem' }}>
        <Spinner size="lg" />
      </div>
    );
  }

  if (!report) {
    return (
      <Alert variant="danger" title="Report Not Found">
        Report data for run <code>{runId}</code> could not be loaded.
      </Alert>
    );
  }

  const { run, summary, thresholdResults, statusCodes, buckets, warnings, findings } = report;

  const chartData = (buckets ?? []).map((b) => ({
    time: new Date(b.bucketTimestamp || (b as any).bucketStart || Date.now()).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
    p50: b.p50LatencyMs,
    p95: b.p95LatencyMs,
    p99: b.p99LatencyMs,
    rps: b.requestsPerSecond,
    errors: b.errorRatePct ?? 0,
  }));

  const exportUrl = (format: string) => `${BASE_URL}/api/v1/runs/${runId}/report?format=${format}`;

  return (
    <div style={{ paddingBottom: '3rem' }}>
      {/* Header and Export Controls */}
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
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.25rem' }}>
            <h1 style={{ margin: 0, fontSize: '1.75rem', fontWeight: 700 }}>Test Run Report</h1>
            <RunStateBadge state={run.state} />
            <OutcomeBadge outcome={run.outcome} />
          </div>
          <div style={{ fontSize: '0.9rem', color: 'var(--gray-600)' }}>
            Run ID: <code>{run.id}</code> • Executed on{' '}
            {run.startedAt ? new Date(run.startedAt).toLocaleString() : 'N/A'}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <Link to="/runs/$id/compare" params={{ id: run.id }} className="btn btn-outline">
            ⚖️ Compare Run
          </Link>

          <a href={exportUrl('html')} target="_blank" rel="noopener noreferrer" className="btn btn-outline">
            📄 HTML
          </a>
          <a href={exportUrl('csv')} download className="btn btn-outline">
            📥 Metrics CSV
          </a>
          <a href={exportUrl('summary-csv')} download className="btn btn-outline">
            📥 Summary CSV
          </a>
          <a href={exportUrl('json')} target="_blank" rel="noopener noreferrer" className="btn btn-outline">
            {'{ }'} JSON
          </a>
        </div>
      </div>

      {warnings && warnings.length > 0 && (
        <div style={{ marginBottom: '1.5rem' }}>
          {warnings.map((w, idx) => (
            <Alert key={idx} variant="warning">
              {w}
            </Alert>
          ))}
        </div>
      )}

      {/* Primary KPI Cards */}
      <div className="grid grid-4" style={{ marginBottom: '1.5rem' }}>
        <MetricCard
          label="TOTAL REQUESTS"
          value={summary.totalRequests ?? 0}
          sub={`${summary.successfulRequests ?? 0} successful`}
        />
        <MetricCard
          label="ERROR RATE"
          value={summary.errorRatePct != null ? `${Number(summary.errorRatePct).toFixed(1)}%` : '0%'}
          variant={summary.errorRatePct && summary.errorRatePct > 5 ? 'danger' : 'default'}
          sub={`${summary.failedRequests ?? 0} failed requests`}
        />
        <MetricCard
          label="P95 LATENCY"
          value={summary.p95LatencyMs != null ? `${Math.round(summary.p95LatencyMs)} ms` : 'N/A'}
          variant={summary.p95LatencyMs && summary.p95LatencyMs > 1000 ? 'warning' : 'default'}
          sub="95% under this latency"
        />
        <MetricCard
          label="AVERAGE RATE"
          value={summary.requestsPerSecond != null ? `${Number(summary.requestsPerSecond).toFixed(1)} rps` : 'N/A'}
          sub={`Peak: ${summary.requestsPerSecond ?? 0} rps`}
        />
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', marginBottom: '1.5rem', gap: '1rem' }}>
        <button
          type="button"
          className={`btn btn-sm ${activeTab === 'overview' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setActiveTab('overview')}
        >
          Overview & Objectives
        </button>
        <button
          type="button"
          className={`btn btn-sm ${activeTab === 'metrics' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setActiveTab('metrics')}
        >
          Time-Series Charts ({chartData.length} buckets)
        </button>
        <button
          type="button"
          className={`btn btn-sm ${activeTab === 'findings' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setActiveTab('findings')}
        >
          Findings & Diagnostics ({findings?.length ?? 0})
        </button>
      </div>

      {/* Tab 1: Overview & Objectives */}
      {activeTab === 'overview' && (
        <>
          {/* Performance Objectives (SLOs) */}
          <Card style={{ marginBottom: '1.5rem' }}>
            <CardHeader>
              <CardTitle>Performance Objectives (SLO Evaluation)</CardTitle>
            </CardHeader>
            <CardBody style={{ padding: 0 }}>
              {(!thresholdResults || thresholdResults.length === 0) ? (
                <p style={{ padding: '1.5rem', color: 'var(--gray-500)', margin: 0 }}>
                  No explicit thresholds configured for this run.
                </p>
              ) : (
                <div className="table-container">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Objective</th>
                        <th>Target Threshold</th>
                        <th>Actual Measurement</th>
                        <th>Outcome</th>
                      </tr>
                    </thead>
                    <tbody>
                      {thresholdResults.map((t, idx) => (
                        <tr key={idx}>
                          <td><strong>{t.metric}</strong></td>
                          <td><code>{t.target}</code></td>
                          <td><code>{t.actual}</code></td>
                          <td>
                            <span className={`badge ${t.passed ? 'badge-success' : 'badge-danger'}`}>
                              {t.passed ? '✓ PASSED' : '✕ FAILED'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>

          {/* Execution & Latency Breakdown */}
          <div className="grid grid-2" style={{ gap: '1.5rem', marginBottom: '1.5rem' }}>
            <Card>
              <CardHeader>
                <CardTitle>Response Latency Percentiles</CardTitle>
              </CardHeader>
              <CardBody style={{ padding: 0 }}>
                <div className="table-container">
                  <table className="table">
                    <tbody>
                      <tr>
                        <th>Min Latency</th>
                        <td>{summary.minLatencyMs != null ? `${summary.minLatencyMs} ms` : '-'}</td>
                      </tr>
                      <tr>
                        <th>P50 (Median)</th>
                        <td><strong>{summary.p50LatencyMs != null ? `${summary.p50LatencyMs} ms` : '-'}</strong></td>
                      </tr>
                      <tr>
                        <th>P90 Latency</th>
                        <td>{summary.p90LatencyMs != null ? `${summary.p90LatencyMs} ms` : '-'}</td>
                      </tr>
                      <tr>
                        <th>P95 Latency</th>
                        <td><strong>{summary.p95LatencyMs != null ? `${summary.p95LatencyMs} ms` : '-'}</strong></td>
                      </tr>
                      <tr>
                        <th>P99 Latency</th>
                        <td>{summary.p99LatencyMs != null ? `${summary.p99LatencyMs} ms` : '-'}</td>
                      </tr>
                      <tr>
                        <th>Max Latency</th>
                        <td>{summary.maxLatencyMs != null ? `${summary.maxLatencyMs} ms` : '-'}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </CardBody>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>HTTP Status Codes</CardTitle>
              </CardHeader>
              <CardBody style={{ padding: 0 }}>
                {(!statusCodes || Object.keys(statusCodes).length === 0) ? (
                  <p style={{ padding: '1.5rem', color: 'var(--gray-500)', margin: 0 }}>
                    No status codes recorded.
                  </p>
                ) : (
                  <div className="table-container">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>HTTP Status</th>
                          <th>Count</th>
                          <th>Share</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(statusCodes).map(([code, count]) => {
                          const pct = summary.totalRequests ? ((count / summary.totalRequests) * 100).toFixed(1) : 0;
                          const isOk = code.startsWith('2');
                          return (
                            <tr key={code}>
                              <td>
                                <span className={`badge ${isOk ? 'badge-success' : 'badge-danger'}`}>
                                  HTTP {code}
                                </span>
                              </td>
                              <td>{count}</td>
                              <td>{pct}%</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardBody>
            </Card>
          </div>
        </>
      )}

      {/* Tab 2: Time Series Chart */}
      {activeTab === 'metrics' && (
        <Card>
          <CardHeader>
            <CardTitle>Time-Series Performance (5s Buckets)</CardTitle>
          </CardHeader>
          <CardBody>
            {chartData.length === 0 ? (
              <p style={{ color: 'var(--gray-500)', textAlign: 'center', padding: '3rem' }}>
                No time-series buckets available for this test run.
              </p>
            ) : (
              <div style={{ width: '100%', height: 360 }}>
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
                    <Line type="monotone" dataKey="p50" name="P50 Latency (ms)" stroke="#3b82f6" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="p95" name="P95 Latency (ms)" stroke="#f97316" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="p99" name="P99 Latency (ms)" stroke="#ef4444" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {/* Tab 3: Findings */}
      {activeTab === 'findings' && (
        <Card>
          <CardHeader>
            <CardTitle>Deterministic Diagnostic Findings</CardTitle>
          </CardHeader>
          <CardBody style={{ padding: 0 }}>
            {(!findings || findings.length === 0) ? (
              <p style={{ padding: '2rem', color: 'var(--gray-500)', textAlign: 'center', margin: 0 }}>
                ✓ No critical safety violations or threshold anomalies detected.
              </p>
            ) : (
              <div className="table-container">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Severity</th>
                      <th>Category</th>
                      <th>Title & Description</th>
                    </tr>
                  </thead>
                  <tbody>
                    {findings.map((f, idx) => (
                      <tr key={idx}>
                        <td>
                          <span
                            className={`badge ${
                              f.severity === 'critical' || f.severity === 'high'
                                ? 'badge-danger'
                                : f.severity === 'medium'
                                ? 'badge-warning'
                                : 'badge-info'
                            }`}
                          >
                            {f.severity.toUpperCase()}
                          </span>
                        </td>
                        <td>{f.category}</td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{f.title}</div>
                          {f.description && (
                            <div style={{ fontSize: '0.85rem', color: 'var(--gray-600)', marginTop: '0.2rem' }}>
                              {f.description}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      )}
    </div>
  );
}
