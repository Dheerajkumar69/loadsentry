import type { TestRun, RunMetric } from '../db/schema.js';

export interface ExtractedBucket {
  timestamp: string;
  bucketStart: Date;
  bucketEnd: Date;
  virtualUsers: number;
  requestsPerSecond: number;
  p50LatencyMs: number | null;
  p90LatencyMs: number | null;
  p95LatencyMs: number | null;
  p99LatencyMs: number | null;
  minLatencyMs: number | null;
  maxLatencyMs: number | null;
  errorRatePct: number;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  bytesReceived: number;
  bytesSent: number;
  timeouts: number;
  statusCodes: Record<string, number>;
}

export function escapeHtml(str: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeCsv(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  // Neutralize formula injection: prefix cells starting with = + - @ with a tab (RFC 4180 safe)
  const safe = /^[=+\-@]/.test(str) ? `\t${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function extractBucketMetrics(m: RunMetric): ExtractedBucket {
  const data =
    typeof m.metrics === 'object' && m.metrics !== null
      ? (m.metrics as Record<string, unknown>)
      : (m as unknown as Record<string, unknown>);

  const bucketStart = m.bucketStart instanceof Date ? m.bucketStart : new Date(m.bucketStart);
  const bucketEnd = m.bucketEnd instanceof Date ? m.bucketEnd : new Date(m.bucketEnd);

  return {
    timestamp: bucketStart.toISOString(),
    bucketStart,
    bucketEnd,
    virtualUsers: Number(data['activeVUs'] ?? data['virtualUsers'] ?? 0),
    requestsPerSecond: Number(data['requestsPerSecond'] ?? 0),
    p50LatencyMs: data['p50LatencyMs'] != null ? Number(data['p50LatencyMs']) : null,
    p90LatencyMs: data['p90LatencyMs'] != null ? Number(data['p90LatencyMs']) : null,
    p95LatencyMs: data['p95LatencyMs'] != null ? Number(data['p95LatencyMs']) : null,
    p99LatencyMs: data['p99LatencyMs'] != null ? Number(data['p99LatencyMs']) : null,
    minLatencyMs: data['minLatencyMs'] != null ? Number(data['minLatencyMs']) : null,
    maxLatencyMs: data['maxLatencyMs'] != null ? Number(data['maxLatencyMs']) : null,
    errorRatePct: Number(data['errorRatePct'] ?? 0),
    totalRequests: Number(data['totalRequests'] ?? 0),
    successfulRequests: Number(data['successfulRequests'] ?? 0),
    failedRequests: Number(data['failedRequests'] ?? 0),
    bytesReceived: Number(data['bytesReceived'] ?? 0),
    bytesSent: Number(data['bytesSent'] ?? 0),
    timeouts: Number(data['timeouts'] ?? 0),
    statusCodes:
      typeof data['statusCodes'] === 'object' && data['statusCodes'] !== null
        ? (data['statusCodes'] as Record<string, number>)
        : {},
  };
}

export function generateSummaryCsv(run: TestRun): string {
  const summary = (run.summary as Record<string, any>) ?? {};
  const effectiveConfig = (run.effectiveConfig as Record<string, any>) ?? {};
  const timestamps = summary.timestamps ?? {};
  const workload = summary.workload ?? {};
  const requests = summary.requests ?? {};
  const latencies = summary.latencies ?? {};
  const throughput = summary.throughput ?? {};

  const rows: Array<[string, unknown, string]> = [
    ['Run ID', run.id, ''],
    ['State', run.state, ''],
    ['Outcome', run.outcome ?? 'unknown', ''],
    ['Target URL', effectiveConfig.targetUrl ?? summary.profile?.targetUrl ?? '', ''],
    ['Profile Type', effectiveConfig.profileType ?? summary.profile?.type ?? '', ''],
    ['Started At', timestamps.startedAt ?? (run.startedAt ? run.startedAt.toISOString() : ''), ''],
    ['Completed At', timestamps.completedAt ?? (run.finishedAt ? run.finishedAt.toISOString() : (run.completedAt ? run.completedAt.toISOString() : '')), ''],
    ['Planned Duration', effectiveConfig.durationSeconds ?? workload.requestedDurationSeconds ?? '', 's'],
    ['Actual Duration', timestamps.durationSeconds ?? '', 's'],
    ['Target Rate', effectiveConfig.ratePerSecond ?? workload.requestedRateRps ?? '', 'rps'],
    ['Actual Avg Rate', workload.actualAvgRateRps ?? '', 'rps'],
    ['Actual Peak Rate', workload.actualPeakRateRps ?? '', 'rps'],
    ['Max VUs', effectiveConfig.maxVUs ?? workload.requestedMaxVUs ?? '', 'users'],
    ['Actual Max VUs', workload.actualMaxVUs ?? '', 'users'],
    ['Total Requests', requests.total ?? '', 'requests'],
    ['Successful Requests', requests.successful ?? '', 'requests'],
    ['Failed Requests', requests.failed ?? '', 'requests'],
    ['Timeouts', requests.timeouts ?? '', 'count'],
    ['Error Rate', requests.errorRatePct ?? '', '%'],
    ['p50 Latency', latencies.p50Ms ?? '', 'ms'],
    ['p90 Latency', latencies.p90Ms ?? '', 'ms'],
    ['p95 Latency', latencies.p95Ms ?? '', 'ms'],
    ['p99 Latency', latencies.p99Ms ?? '', 'ms'],
    ['Mean Latency', latencies.meanMs ?? '', 'ms'],
    ['Min Latency', latencies.minMs ?? '', 'ms'],
    ['Max Latency', latencies.maxMs ?? '', 'ms'],
    ['Bytes Received', throughput.bytesReceived ?? '', 'bytes'],
    ['Bytes Sent', throughput.bytesSent ?? '', 'bytes'],
    ['Throughput', throughput.bytesPerSecond ?? '', 'bytes/s'],
  ];

  const lines = ['field,value,unit'];
  for (const [field, val, unit] of rows) {
    lines.push(`${escapeCsv(field)},${escapeCsv(val)},${escapeCsv(unit)}`);
  }
  return lines.join('\n') + '\n';
}

export function generateCsvReport(run: TestRun, metrics: RunMetric[]): string {
  const buckets = metrics
    .map(extractBucketMetrics)
    .sort((a, b) => a.bucketStart.getTime() - b.bucketStart.getTime());

  const lines = ['timestamp,metric_name,value,unit'];

  for (const b of buckets) {
    const ts = b.timestamp;
    lines.push(`${escapeCsv(ts)},requests_per_second,${escapeCsv(b.requestsPerSecond)},rps`);
    lines.push(`${escapeCsv(ts)},virtual_users,${escapeCsv(b.virtualUsers)},users`);
    lines.push(`${escapeCsv(ts)},total_requests,${escapeCsv(b.totalRequests)},requests`);
    lines.push(`${escapeCsv(ts)},successful_requests,${escapeCsv(b.successfulRequests)},requests`);
    lines.push(`${escapeCsv(ts)},failed_requests,${escapeCsv(b.failedRequests)},requests`);
    lines.push(`${escapeCsv(ts)},error_rate_pct,${escapeCsv(b.errorRatePct)},%`);

    if (b.p50LatencyMs !== null) {
      lines.push(`${escapeCsv(ts)},p50_latency_ms,${escapeCsv(b.p50LatencyMs)},ms`);
    }
    if (b.p90LatencyMs !== null) {
      lines.push(`${escapeCsv(ts)},p90_latency_ms,${escapeCsv(b.p90LatencyMs)},ms`);
    }
    if (b.p95LatencyMs !== null) {
      lines.push(`${escapeCsv(ts)},p95_latency_ms,${escapeCsv(b.p95LatencyMs)},ms`);
    }
    if (b.p99LatencyMs !== null) {
      lines.push(`${escapeCsv(ts)},p99_latency_ms,${escapeCsv(b.p99LatencyMs)},ms`);
    }
    if (b.minLatencyMs !== null) {
      lines.push(`${escapeCsv(ts)},min_latency_ms,${escapeCsv(b.minLatencyMs)},ms`);
    }
    if (b.maxLatencyMs !== null) {
      lines.push(`${escapeCsv(ts)},max_latency_ms,${escapeCsv(b.maxLatencyMs)},ms`);
    }
    lines.push(`${escapeCsv(ts)},bytes_received,${escapeCsv(b.bytesReceived)},bytes`);
    lines.push(`${escapeCsv(ts)},bytes_sent,${escapeCsv(b.bytesSent)},bytes`);
    lines.push(`${escapeCsv(ts)},timeouts,${escapeCsv(b.timeouts)},count`);
  }

  return lines.join('\n') + '\n';
}

export function generateHtmlReport(run: TestRun, metrics: RunMetric[]): string {
  const summary = (run.summary as Record<string, any>) ?? {};
  const effectiveConfig = (run.effectiveConfig as Record<string, any>) ?? {};
  const timestamps = summary.timestamps ?? {};
  const workload = summary.workload ?? {};
  const requests = summary.requests ?? {};
  const latencies = summary.latencies ?? {};
  const statusCodes = (summary.statusCodes as Record<string, number>) ?? {};
  const dataQualityWarnings: string[] = Array.isArray(summary.dataQualityWarnings)
    ? summary.dataQualityWarnings
    : [];

  const buckets = metrics
    .map(extractBucketMetrics)
    .sort((a, b) => a.bucketStart.getTime() - b.bucketStart.getTime());

  // Aggregate status codes from buckets if summary status codes is empty
  const effectiveStatusCodes = { ...statusCodes };
  if (Object.keys(effectiveStatusCodes).length === 0) {
    for (const b of buckets) {
      for (const [code, count] of Object.entries(b.statusCodes)) {
        effectiveStatusCodes[code] = (effectiveStatusCodes[code] ?? 0) + count;
      }
    }
  }

  const totalReqs =
    requests.total ??
    buckets.reduce((acc, b) => acc + b.totalRequests, 0);

  const outcome = run.outcome ?? summary.outcome ?? 'unknown';
  const state = run.state;

  const outcomeColor =
    outcome === 'pass'
      ? '#10b981'
      : outcome === 'fail'
      ? '#ef4444'
      : outcome === 'aborted'
      ? '#f59e0b'
      : '#6b7280';

  const startedAtStr = timestamps.startedAt ?? (run.startedAt ? run.startedAt.toISOString() : 'N/A');
  const completedAtStr =
    timestamps.completedAt ??
    (run.finishedAt ? run.finishedAt.toISOString() : (run.completedAt ? run.completedAt.toISOString() : 'N/A'));
  const durationSec =
    timestamps.durationSeconds ??
    effectiveConfig.durationSeconds ??
    'N/A';

  const p50 = latencies.p50Ms != null ? `${latencies.p50Ms} ms` : 'N/A';
  const p90 = latencies.p90Ms != null ? `${latencies.p90Ms} ms` : 'N/A';
  const p95 = latencies.p95Ms != null ? `${latencies.p95Ms} ms` : 'N/A';
  const p99 = latencies.p99Ms != null ? `${latencies.p99Ms} ms` : 'N/A';

  // Warnings HTML
  let warningsHtml = '';
  if (dataQualityWarnings.length > 0) {
    const listItems = dataQualityWarnings
      .map((w) => `<li>${escapeHtml(w)}</li>`)
      .join('');
    warningsHtml = `
      <div class="warnings-card">
        <div class="warnings-header">⚠️ Data Quality Warnings</div>
        <ul>${listItems}</ul>
      </div>
    `;
  }

  // Status Distribution Rows
  let statusRowsHtml: string;
  const statusCodeEntries = Object.entries(effectiveStatusCodes).sort(([a], [b]) => a.localeCompare(b));
  if (statusCodeEntries.length > 0) {
    statusRowsHtml = statusCodeEntries
      .map(([code, count]) => {
        const pct = totalReqs > 0 ? ((count / totalReqs) * 100).toFixed(1) : '0.0';
        const isError = parseInt(code, 10) >= 400;
        const color = isError ? '#ef4444' : '#10b981';
        return `
          <tr>
            <td><span class="badge" style="background-color: ${color}20; color: ${color}; border: 1px solid ${color};">HTTP ${escapeHtml(code)}</span></td>
            <td>${escapeHtml(count)}</td>
            <td>${escapeHtml(pct)}%</td>
          </tr>
        `;
      })
      .join('');
  } else {
    statusRowsHtml = '<tr><td colspan="3" class="text-muted">No status codes recorded</td></tr>';
  }

  // Metrics Table Rows
  let metricsRowsHtml: string;
  if (buckets.length > 0) {
    metricsRowsHtml = buckets
      .map((b) => {
        const timeFormatted = b.bucketStart.toISOString().replace('T', ' ').slice(0, 19);
        return `
          <tr>
            <td class="mono">${escapeHtml(timeFormatted)}</td>
            <td>${b.requestsPerSecond.toFixed(1)}</td>
            <td>${b.virtualUsers}</td>
            <td>${b.totalRequests}</td>
            <td>${b.failedRequests}</td>
            <td>${b.errorRatePct.toFixed(1)}%</td>
            <td>${b.p50LatencyMs != null ? b.p50LatencyMs.toFixed(1) : '-'}</td>
            <td>${b.p95LatencyMs != null ? b.p95LatencyMs.toFixed(1) : '-'}</td>
            <td>${b.p99LatencyMs != null ? b.p99LatencyMs.toFixed(1) : '-'}</td>
          </tr>
        `;
      })
      .join('');
  } else {
    metricsRowsHtml = '<tr><td colspan="9" class="text-muted">No time-series metric buckets recorded</td></tr>';
  }

  const thresholdsJson = effectiveConfig.thresholds ? JSON.stringify(effectiveConfig.thresholds, null, 2) : 'None';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LoadSentry Report - Run ${escapeHtml(run.id)}</title>
  <style>
    :root {
      --bg: #0f172a;
      --card-bg: #1e293b;
      --border: #334155;
      --text: #f8fafc;
      --text-muted: #94a3b8;
      --primary: #3b82f6;
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background-color: var(--bg);
      color: var(--text);
      line-height: 1.5;
      padding: 2rem;
    }
    .container {
      max-width: 1200px;
      margin: 0 auto;
    }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 1.5rem;
      border-bottom: 1px solid var(--border);
      margin-bottom: 2rem;
    }
    h1 {
      font-size: 1.75rem;
      font-weight: 700;
    }
    h2 {
      font-size: 1.25rem;
      font-weight: 600;
      margin-bottom: 1rem;
      color: #e2e8f0;
    }
    .badge {
      display: inline-block;
      padding: 0.25rem 0.75rem;
      border-radius: 9999px;
      font-size: 0.875rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.875rem;
    }
    .text-muted {
      color: var(--text-muted);
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 1.5rem;
      margin-bottom: 2rem;
    }
    .card {
      background-color: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 0.5rem;
      padding: 1.25rem;
      margin-bottom: 2rem;
    }
    .stat-label {
      font-size: 0.8125rem;
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-bottom: 0.25rem;
    }
    .stat-value {
      font-size: 1.5rem;
      font-weight: 700;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      text-align: left;
    }
    th, td {
      padding: 0.75rem 1rem;
      border-bottom: 1px solid var(--border);
    }
    th {
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-muted);
      background-color: rgba(0, 0, 0, 0.2);
    }
    tbody tr:hover {
      background-color: rgba(255, 255, 255, 0.02);
    }
    .warnings-card {
      background-color: rgba(245, 158, 11, 0.1);
      border: 1px solid #f59e0b;
      border-radius: 0.5rem;
      padding: 1rem 1.25rem;
      margin-bottom: 2rem;
      color: #fbbf24;
    }
    .warnings-header {
      font-weight: 600;
      margin-bottom: 0.5rem;
    }
    .warnings-card ul {
      margin-left: 1.5rem;
    }
    footer {
      margin-top: 3rem;
      padding-top: 1.5rem;
      border-top: 1px solid var(--border);
      text-align: center;
      font-size: 0.875rem;
      color: var(--text-muted);
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>LoadSentry Test Run Report</h1>
        <div class="mono text-muted" style="margin-top: 0.25rem;">Run ID: ${escapeHtml(run.id)}</div>
      </div>
      <div>
        <span class="badge" style="background-color: ${outcomeColor}25; color: ${outcomeColor}; border: 1px solid ${outcomeColor};">
          ${escapeHtml(outcome)}
        </span>
        <span class="badge" style="background-color: #334155; color: #f8fafc; margin-left: 0.5rem;">
          ${escapeHtml(state)}
        </span>
      </div>
    </header>

    ${warningsHtml}

    <div class="grid">
      <div class="card" style="margin-bottom: 0;">
        <div class="stat-label">Total Requests</div>
        <div class="stat-value">${escapeHtml(totalReqs)}</div>
      </div>
      <div class="card" style="margin-bottom: 0;">
        <div class="stat-label">Error Rate</div>
        <div class="stat-value">${requests.errorRatePct != null ? `${requests.errorRatePct}%` : '0%'}</div>
      </div>
      <div class="card" style="margin-bottom: 0;">
        <div class="stat-label">P95 Latency</div>
        <div class="stat-value">${escapeHtml(p95)}</div>
      </div>
      <div class="card" style="margin-bottom: 0;">
        <div class="stat-label">Avg Rate (RPS)</div>
        <div class="stat-value">${workload.actualAvgRateRps != null ? workload.actualAvgRateRps : 'N/A'}</div>
      </div>
    </div>

    <!-- Summary Table -->
    <div class="card">
      <h2>Execution Summary</h2>
      <table>
        <tbody>
          <tr>
            <th style="width: 25%;">Target URL</th>
            <td class="mono">${escapeHtml(effectiveConfig.targetUrl ?? summary.profile?.targetUrl ?? 'N/A')}</td>
          </tr>
          <tr>
            <th>Profile Type</th>
            <td>${escapeHtml(effectiveConfig.profileType ?? summary.profile?.type ?? 'N/A')}</td>
          </tr>
          <tr>
            <th>Started At</th>
            <td class="mono">${escapeHtml(startedAtStr)}</td>
          </tr>
          <tr>
            <th>Completed At</th>
            <td class="mono">${escapeHtml(completedAtStr)}</td>
          </tr>
          <tr>
            <th>Duration</th>
            <td>${escapeHtml(durationSec)}s</td>
          </tr>
          <tr>
            <th>Requests (Total / Success / Fail)</th>
            <td>${escapeHtml(requests.total ?? totalReqs)} / ${escapeHtml(requests.successful ?? '-')} / ${escapeHtml(requests.failed ?? '-')}</td>
          </tr>
          <tr>
            <th>Timeouts</th>
            <td>${escapeHtml(requests.timeouts ?? 0)}</td>
          </tr>
          <tr>
            <th>Latencies (p50 / p90 / p95 / p99)</th>
            <td>${escapeHtml(p50)} / ${escapeHtml(p90)} / ${escapeHtml(p95)} / ${escapeHtml(p99)}</td>
          </tr>
          <tr>
            <th>Throughput</th>
            <td>${summary.throughput?.bytesPerSecond != null ? `${summary.throughput.bytesPerSecond} B/s` : 'N/A'}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Configuration Table -->
    <div class="card">
      <h2>Run Configuration</h2>
      <table>
        <tbody>
          <tr>
            <th style="width: 25%;">Rate Per Second</th>
            <td>${escapeHtml(effectiveConfig.ratePerSecond ?? workload.requestedRateRps ?? 'N/A')} rps</td>
          </tr>
          <tr>
            <th>Planned Duration</th>
            <td>${escapeHtml(effectiveConfig.durationSeconds ?? workload.requestedDurationSeconds ?? 'N/A')} s</td>
          </tr>
          <tr>
            <th>Max Virtual Users (VUs)</th>
            <td>${escapeHtml(effectiveConfig.maxVUs ?? workload.requestedMaxVUs ?? 'N/A')}</td>
          </tr>
          <tr>
            <th>Max Iterations</th>
            <td>${escapeHtml(effectiveConfig.maxIterations ?? 'N/A')}</td>
          </tr>
          <tr>
            <th>Expected HTTP Status</th>
            <td>${escapeHtml(effectiveConfig.expectedStatus ?? 200)}</td>
          </tr>
          <tr>
            <th>Thresholds</th>
            <td><pre class="mono" style="margin: 0;">${escapeHtml(thresholdsJson)}</pre></td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Status Distribution -->
    <div class="card">
      <h2>Status Code Distribution</h2>
      <table>
        <thead>
          <tr>
            <th>Status Code</th>
            <th>Count</th>
            <th>Percentage</th>
          </tr>
        </thead>
        <tbody>
          ${statusRowsHtml}
        </tbody>
      </table>
    </div>

    <!-- Metrics Table -->
    <div class="card">
      <h2>Time-Series Metrics</h2>
      <table>
        <thead>
          <tr>
            <th>Bucket Time</th>
            <th>RPS</th>
            <th>VUs</th>
            <th>Requests</th>
            <th>Failed</th>
            <th>Error %</th>
            <th>P50 (ms)</th>
            <th>P95 (ms)</th>
            <th>P99 (ms)</th>
          </tr>
        </thead>
        <tbody>
          ${metricsRowsHtml}
        </tbody>
      </table>
    </div>

    <footer>
      Generated by LoadSentry MVP v1.0 • Safe Self-Hosted Website Load Testing
    </footer>
  </div>
</body>
</html>
`;
}
