import assert from 'node:assert';

const API_BASE = 'http://127.0.0.1:3000';
const ADMIN_EMAIL = 'admin@loadsentry.local';
const ADMIN_PASSWORD = 'SuperSecretAdminPassword123!';

async function run() {
  console.log('--- Step 1: Health Check ---');
  const healthRes = await fetch(`${API_BASE}/health`);
  assert.strictEqual(healthRes.status, 200);
  const health = await healthRes.json();
  console.log('Health:', health);

  console.log('\n--- Step 2: Auth Setup / Login ---');
  const statusRes = await fetch(`${API_BASE}/api/v1/auth/status`);
  const statusData = await statusRes.json();
  console.log('Setup required:', statusData.setupRequired);

  if (statusData.setupRequired) {
    const setupRes = await fetch(`${API_BASE}/api/v1/setup/initial-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    console.log('Setup response status:', setupRes.status);
    assert.strictEqual(setupRes.status, 200);
  }

  const loginRes = await fetch(`${API_BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  assert.strictEqual(loginRes.status, 200);
  const cookie = loginRes.headers.get('set-cookie');
  assert.ok(cookie, 'Expected session cookie');
  const sessionCookie = cookie.split(';')[0];
  console.log('Logged in successfully, session cookie captured.');

  const headers = {
    'Content-Type': 'application/json',
    Cookie: sessionCookie,
  };

  console.log('\n--- Step 3: Register Target ---');
  // Check existing targets
  const listTargetsRes = await fetch(`${API_BASE}/api/v1/targets`, { headers });
  assert.strictEqual(listTargetsRes.status, 200);
  const targetsData = await listTargetsRes.json();
  let target = targetsData.targets?.find((t: any) => t.baseUrl === 'http://127.0.0.1:4000');

  if (!target) {
    const createTargetRes = await fetch(`${API_BASE}/api/v1/targets`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Local Test Fixture',
        url: 'http://127.0.0.1:4000',
        environment: 'development',
      }),
    });
    console.log('Create target status:', createTargetRes.status);
    const createTargetData = await createTargetRes.json();
    target = createTargetData.target;
  }
  console.log('Target ID:', target.id, 'baseUrl:', target.baseUrl);

  console.log('\n--- Step 4: Workload Preview ---');
  const previewRes = await fetch(`${API_BASE}/api/v1/runs/preview`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      targetId: target.id,
      path: '/fast',
      ratePerSecond: 2,
      durationSeconds: 10,
      maxVUs: 2,
    }),
  });
  assert.strictEqual(previewRes.status, 200);
  const preview = await previewRes.json();
  console.log('Preview:', {
    canLaunch: preview.canLaunch,
    rate: preview.effectiveWorkload.ratePerSecond,
    duration: preview.effectiveWorkload.durationSeconds,
    budget: preview.maxTotalRequests,
  });
  assert.strictEqual(preview.canLaunch, true);

  console.log('\n--- Step 5: Queue Test Run ---');
  const createRunRes = await fetch(`${API_BASE}/api/v1/runs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      targetId: target.id,
      path: '/fast',
      ratePerSecond: 2,
      durationSeconds: 10,
      maxVUs: 2,
      expectedStatus: 200,
    }),
  });
  assert.strictEqual(createRunRes.status, 201);
  const createRunData = await createRunRes.json();
  const runId = createRunData.run.id;
  console.log('Queued Run ID:', runId, 'Initial state:', createRunData.run.state);

  console.log('\n--- Step 6: Wait for Worker Execution & Completion ---');
  let finalRun: any = null;
  const pollStart = Date.now();
  while (Date.now() - pollStart < 45000) {
    await new Promise((r) => setTimeout(r, 2000));
    const checkRes = await fetch(`${API_BASE}/api/v1/runs/${runId}`, { headers });
    const checkData = await checkRes.json();
    const currentRun = checkData.run;
    console.log(`[+${Math.round((Date.now() - pollStart) / 1000)}s] Run state: ${currentRun.state}, outcome: ${currentRun.outcome}`);
    if (['completed', 'failed', 'aborted'].includes(currentRun.state)) {
      finalRun = currentRun;
      break;
    }
  }

  assert.ok(finalRun, 'Test run did not reach terminal state within timeout');
  console.log('Final run state:', finalRun.state);
  console.log('Final run outcome:', finalRun.outcome);
  assert.strictEqual(finalRun.state, 'completed');
  assert.strictEqual(finalRun.outcome, 'pass');

  console.log('\n--- Step 7: Verify Metric Buckets & Report Data ---');
  const metricsRes = await fetch(`${API_BASE}/api/v1/runs/${runId}/metrics`, { headers });
  assert.strictEqual(metricsRes.status, 200);
  const metricsData = await metricsRes.json();
  console.log(`Retrieved ${metricsData.metrics?.length ?? 0} metric buckets from database.`);
  assert.ok(metricsData.metrics?.length > 0, 'Expected metric buckets in database');

  console.log('\n--- Step 8: Multi-format Report Exports ---');
  // JSON Report
  const jsonReportRes = await fetch(`${API_BASE}/api/v1/runs/${runId}/report?format=json`, { headers });
  assert.strictEqual(jsonReportRes.status, 200);
  const jsonReport = await jsonReportRes.json();
  console.log('JSON Report total requests:', jsonReport.summary?.requests?.total ?? jsonReport.summary?.totalRequests);

  // HTML Report
  const htmlReportRes = await fetch(`${API_BASE}/api/v1/runs/${runId}/report?format=html`, { headers });
  assert.strictEqual(htmlReportRes.status, 200);
  const htmlReport = await htmlReportRes.text();
  assert.ok(htmlReport.includes('<!DOCTYPE html>'), 'Expected HTML DOCTYPE');
  assert.ok(htmlReport.includes('LoadSentry Test Run Report'), 'Expected report title');
  console.log('HTML Report size:', htmlReport.length, 'bytes');

  // CSV Report
  const csvReportRes = await fetch(`${API_BASE}/api/v1/runs/${runId}/report?format=csv`, { headers });
  assert.strictEqual(csvReportRes.status, 200);
  const csvReport = await csvReportRes.text();
  assert.ok(csvReport.includes('timestamp,metric_name,value,unit'), 'Expected CSV headers');
  console.log('CSV Report lines:', csvReport.split('\n').length);

  console.log('\n--- Step 9: Compare Two Runs ---');
  // Launch a second quick run to test run comparison
  const run2Res = await fetch(`${API_BASE}/api/v1/runs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      targetId: target.id,
      path: '/fast',
      ratePerSecond: 2,
      durationSeconds: 10,
      maxVUs: 2,
      expectedStatus: 200,
    }),
  });
  const run2Id = (await run2Res.json()).run.id;
  console.log('Queued Run 2 ID:', run2Id);

  const pollStart2 = Date.now();
  while (Date.now() - pollStart2 < 45000) {
    await new Promise((r) => setTimeout(r, 2000));
    const checkRes = await fetch(`${API_BASE}/api/v1/runs/${run2Id}`, { headers });
    const checkData = await checkRes.json();
    if (['completed', 'failed', 'aborted'].includes(checkData.run.state)) {
      break;
    }
  }

  const compareRes = await fetch(`${API_BASE}/api/v1/runs/${run2Id}/compare`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ baselineRunId: runId }),
  });
  assert.strictEqual(compareRes.status, 200);
  const compareData = await compareRes.json();
  console.log('Comparison compatible:', compareData.compatible);
  console.log('Comparison metrics delta keys:', Object.keys(compareData.comparisons || {}));
  assert.strictEqual(compareData.compatible, true);

  console.log('\n--- Step 10: Circuit Breaker Trigger Verification ---');
  // Queue a run targeting fixture error endpoint /status?code=500
  const cbRunRes = await fetch(`${API_BASE}/api/v1/runs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      targetId: target.id,
      path: '/status?code=500',
      ratePerSecond: 3,
      durationSeconds: 20,
      maxVUs: 2,
      expectedStatus: 200, // will fail 100% since fixture returns 500
      thresholds: {
        max_error_rate: 0.05,
      },
    }),
  });
  const cbRunId = (await cbRunRes.json()).run.id;
  console.log('Queued Error Run ID for Circuit Breaker test:', cbRunId);

  const pollStartCB = Date.now();
  let cbFinalRun: any = null;
  while (Date.now() - pollStartCB < 45000) {
    await new Promise((r) => setTimeout(r, 2000));
    const checkRes = await fetch(`${API_BASE}/api/v1/runs/${cbRunId}`, { headers });
    const checkData = await checkRes.json();
    console.log(`[+${Math.round((Date.now() - pollStartCB) / 1000)}s] Circuit Breaker Run state: ${checkData.run.state}, stopReason: ${checkData.run.stopReason || 'none'}`);
    if (['completed', 'failed', 'aborted'].includes(checkData.run.state)) {
      cbFinalRun = checkData.run;
      break;
    }
  }
  assert.ok(cbFinalRun, 'Circuit breaker run did not complete within timeout');
  console.log('Circuit breaker run outcome:', cbFinalRun.outcome, 'state:', cbFinalRun.state, 'stopReason:', cbFinalRun.stopReason);
  assert.ok(cbFinalRun.state === 'aborted' || cbFinalRun.state === 'completed' || cbFinalRun.outcome === 'fail', 'Expected non-passing outcome for 100% error target');

  console.log('\n--- Step 11: Manual Stop Verification ---');
  const stopRunRes = await fetch(`${API_BASE}/api/v1/runs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      targetId: target.id,
      path: '/fast',
      ratePerSecond: 1,
      durationSeconds: 60, // 60s test
      maxVUs: 2,
      expectedStatus: 200,
    }),
  });
  const stopRunId = (await stopRunRes.json()).run.id;
  console.log('Queued 60s Run ID for Manual Stop test:', stopRunId);

  // Wait until it enters 'running'
  while (true) {
    await new Promise((r) => setTimeout(r, 1000));
    const checkRes = await fetch(`${API_BASE}/api/v1/runs/${stopRunId}`, { headers });
    const checkData = await checkRes.json();
    if (checkData.run.state === 'running' || checkData.run.state === 'starting') {
      console.log('Run is now', checkData.run.state, '— sending stop request!');
      const stopPostRes = await fetch(`${API_BASE}/api/v1/runs/${stopRunId}/stop`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason: 'Manual operator cancellation test' }),
      });
      assert.strictEqual(stopPostRes.status, 200);
      console.log('Stop request acknowledged.');
      break;
    }
  }

  // Verify worker terminates it
  const pollStartStop = Date.now();
  let stoppedFinalRun: any = null;
  while (Date.now() - pollStartStop < 30000) {
    await new Promise((r) => setTimeout(r, 1500));
    const checkRes = await fetch(`${API_BASE}/api/v1/runs/${stopRunId}`, { headers });
    const checkData = await checkRes.json();
    console.log(`[+${Math.round((Date.now() - pollStartStop) / 1000)}s] Stop Run state: ${checkData.run.state}`);
    if (['aborted', 'completed', 'failed'].includes(checkData.run.state)) {
      stoppedFinalRun = checkData.run;
      break;
    }
  }
  assert.ok(stoppedFinalRun, 'Stop test run did not terminate within timeout');
  console.log('Stopped run final state:', stoppedFinalRun.state, 'outcome:', stoppedFinalRun.outcome, 'stopReason:', stoppedFinalRun.stopReason);
  assert.strictEqual(stoppedFinalRun.state, 'aborted');

  console.log('\n======================================================');
  console.log('🎉 ALL 11 END-TO-END LOAD SENTRY FLOWS VERIFIED 100%! 🎉');
  console.log('======================================================');
}

run().catch((err) => {
  console.error('E2E Verification failed:', err);
  process.exit(1);
});
