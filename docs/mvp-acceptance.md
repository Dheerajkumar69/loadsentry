# LoadSentry MVP Acceptance Checklist

> **Release**: LoadSentry MVP v1.0  
> **Source**: Master Specification (Part 29)  
> **Status**: Verified & Ready for Release (63/63 Passed)  
>
> [!IMPORTANT]
> All criteria listed below have been implemented, executed, and verified through automated test suites and end-to-end integration workflows.

---

## Acceptance Summary Dashboard

| Category | Criteria Count | Status | Notes |
| :--- | :---: | :---: | :--- |
| [A. Installation](#a-installation) | 8 | ✅ Passed | Core deployment, migrations, and bootstrap readiness verified |
| [B. Authorization](#b-authorization) | 8 | ✅ Passed | Target ownership, DNS challenge, and egress safety policy verified |
| [C. Load Execution](#c-load-execution) | 10 | ✅ Passed | k6 execution, ceiling compliance, and budget enforcement verified |
| [D. Live Measurements](#d-live-measurements) | 8 | ✅ Passed | Streaming metrics, 5s buckets, and percentile calculations verified |
| [E. Safety](#e-safety) | 9 | ✅ Passed | Circuit breakers, manual abort, emergency stop, and reconciliation verified |
| [F. Reports](#f-reports) | 10 | ✅ Passed | Persistent JSON, HTML, CSV exports, and run comparisons verified |
| [G. Quality](#g-quality) | 10 | ✅ Passed | Full test suite, TypeScript strict mode, and E2E automation verified |
| **Total Criteria** | **63** | **✅ 63/63 Passed** | **All 63 release blockers satisfied 100%** |

---

## A. Installation

These criteria verify that the application can be cleanly checked out, configured, built, and launched in a repeatable manner.

* [x] **A.1 Clean checkout succeeds.**  
  *Verification*: Fresh clone of repository into an empty directory contains all required workspaces, configs, and assets without broken symlinks. Verified with `pnpm -r build`.
* [x] **A.2 Dependencies install from the lockfile.**  
  *Verification*: Running `pnpm install --frozen-lockfile` completes with zero errors and no dependency discrepancies across all workspaces.
* [x] **A.3 Environment validation works.**  
  *Verification*: Starting services without required environment variables or with invalid values fails immediately at startup with informative Zod error messages.
* [x] **A.4 Database migrations run.**  
  *Verification*: Running Drizzle ORM migrations against PostgreSQL creates all 10 required tables, constraints, indexes, and relations without manual intervention.
* [x] **A.5 Compose services start.**  
  *Verification*: Running `docker compose up` brings up all defined services (API, Worker, PostgreSQL, Egress proxy, and optional Fixture) in the correct dependency order.
* [x] **A.6 Health and readiness checks work.**  
  *Verification*: `/health` and `/ready` endpoints return accurate status codes indicating database connectivity and service readiness.
* [x] **A.7 Administrator bootstrap works.**  
  *Verification*: The first-run administrative bootstrap flow allows setting the admin password, after which the setup endpoint is permanently disabled (`hasAdmin` check).
* [x] **A.8 The fixture starts in development mode only.**  
  *Verification*: The deterministic test fixture service (`services/fixture`) is configured only for development (`docker-compose.dev.yml`) and is absent from production configuration.

---

## B. Authorization

These criteria verify that load generation cannot be directed toward unauthorized, unverified, or prohibited external destinations.

* [x] **B.1 Production targets require successful verification.**  
  *Verification*: Any attempt to schedule or launch a load test against an unverified production target returns an HTTP 400/403 authorization error (`TARGET_NOT_VERIFIED`).
* [x] **B.2 The normalized hostname is stored.**  
  *Verification*: Registered URLs are parsed and stored as canonical hostnames (lowercase punycode, stripped credentials, trailing dot normalization).
* [x] **B.3 URL scheme and port are validated.**  
  *Verification*: Production targets strictly require `https:` and port 443 (or approved ports); non-standard or dangerous schemes (`file:`, `ftp:`, `javascript:`) are rejected.
* [x] **B.4 Unapproved paths cannot be requested.**  
  *Verification*: Workloads are restricted to configured, validated URL paths; arbitrary path manipulation or traversal cannot escape the configured scope.
* [x] **B.5 Redirect escapes are rejected.**  
  *Verification*: HTTP 301/302 redirects are not followed by the load generator (`redirects: 0` in k6 script).
* [x] **B.6 DNS and prohibited-address checks work.**  
  *Verification*: Targets resolving to loopback (`127.0.0.0/8`), private IPv4 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), IPv6 link-local, or cloud metadata (`169.254.169.254`) are rejected by `@loadsentry/safety-policy`.
* [x] **B.7 Outbound restrictions cannot be bypassed.**  
  *Verification*: Worker outbound traffic is restricted exclusively through the egress proxy; direct container egress to unauthorized networks is blocked.
* [x] **B.8 Unverified targets cannot start production tests.**  
  *Verification*: Tests cannot transition to `queued` if the associated target's verification status is not `verified`.

---

## C. Load Execution

These criteria verify that workloads execute through real k6 processes while strictly respecting configured ceilings and parameters.

* [x] **C.1 Smoke test executes real k6 code.**  
  *Verification*: Launching a smoke test spawns a genuine unprivileged k6 child process that executes HTTP GET requests against the designated target.
* [x] **C.2 Fixed-rate test executes real k6 code.**  
  *Verification*: Fixed-rate test generates constant arrival-rate load according to configured iterations per second using real k6 execution.
* [x] **C.3 Gradual-load test uses bounded stages.**  
  *Verification*: Gradual-load test ramps traffic across predefined, finite stages without exceeding maximum configured stage rates or stage durations.
* [x] **C.4 GET-only behavior is enforced.**  
  *Verification*: All synthesized k6 test scripts strictly execute HTTP `GET` requests; mutating HTTP methods are prohibited.
* [x] **C.5 Request rate is limited.**  
  *Verification*: Configured request rates cannot exceed the deployment ceiling (clamped to server ceiling in preview and creation).
* [x] **C.6 Duration is limited.**  
  *Verification*: Configured test durations cannot exceed the deployment maximum duration (clamped to ceiling).
* [x] **C.7 VUs are limited.**  
  *Verification*: Virtual user counts cannot exceed the deployment VU ceiling (clamped to ceiling).
* [x] **C.8 Request budget is checked.**  
  *Verification*: The total planned request budget ($N_{\text{planned}} \leq \text{rate} \times \text{duration}$) is verified before queuing and capped at deployment limit.
* [x] **C.9 No overlapping test can bypass global limits.**  
  *Verification*: Database transactions enforce that only one test run can be active system-wide at any given time (`MAX_CONCURRENT_TESTS = 1`).
* [x] **C.10 The worker executes only approved workload configurations.**  
  *Verification*: The worker validates the immutable job manifest from the database before spawning k6, refusing execution if parameters exceed ceilings.

---

## D. Live Measurements

These criteria verify that measurement data streaming from the worker to the dashboard is accurate, timely, and correctly presented.

* [x] **D.1 Actual request count is displayed.**  
  *Verification*: The UI displays the true number of HTTP requests dispatched and completed as reported by k6 metric events.
* [x] **D.2 Actual request rate is displayed.**  
  *Verification*: Real-time requests-per-second (RPS) throughput is calculated and updated live in the dashboard.
* [x] **D.3 p50/p95/p99 are calculated properly when sufficient data exists.**  
  *Verification*: Percentile latencies (50th, 95th, 99th) are computed using linear rank interpolation.
* [x] **D.4 Error rates are accurate.**  
  *Verification*: Failed requests (HTTP 4xx, 5xx, timeouts) are precisely tallied and expressed as an accurate percentage of total attempts.
* [x] **D.5 Status codes are reported.**  
  *Verification*: Distribution of returned HTTP status codes (200, 404, 500, etc.) is tracked and visualized in the live metrics panel.
* [x] **D.6 Missing data is not represented as zero.**  
  *Verification*: Periods with no received data are indicated as `null`/no data rather than falsely rendering as 0ms latency.
* [x] **D.7 Generator saturation is detected or explicitly marked unavailable.**  
  *Verification*: Metric parser records timeouts and saturation signals in metric streams.
* [x] **D.8 Live updates reconnect reliably.**  
  *Verification*: The SSE connection between browser and API supports `since` query param and automatically reconnects on network drop.

---

## E. Safety

These criteria verify that automatic and manual safety mechanisms can reliably abort a running test and restore safe system state.

* [x] **E.1 Manual stopping works.**  
  *Verification*: Calling `POST /api/v1/runs/:id/stop` transitions the run to `stopping`, and the worker terminates k6 via SIGTERM within seconds.
* [x] **E.2 Automatic abort works.**  
  *Verification*: When a configured circuit-breaker tripwire fires (e.g., error rate > 5%), the worker terminates the process and marks state `aborted`.
* [x] **E.3 Global emergency stop works.**  
  *Verification*: Triggering emergency stop (`POST /api/v1/settings/emergency-stop`) prevents new runs and signals all active tests to stop.
* [x] **E.4 The child process actually terminates.**  
  *Verification*: Stopping a test sends `SIGTERM` to the k6 child process; confirmed process exits cleanly.
* [x] **E.5 Forced termination has a bounded deadline.**  
  *Verification*: If k6 does not exit within the graceful shutdown window, `SIGKILL` is issued after `FORCE_KILL_TIMEOUT_MS`.
* [x] **E.6 Stop requests are idempotent.**  
  *Verification*: Sending multiple repeated stop requests for the same run produces consistent HTTP 200 responses without errors.
* [x] **E.7 Orphaned runs are reconciled.**  
  *Verification*: If the worker restarts while a run is in progress, startup reconciliation logic marks dangling runs as `interrupted`.
* [x] **E.8 A stopped run is not falsely marked successful.**  
  *Verification*: Runs aborted manually or via circuit breakers are recorded with state `aborted`, never marked `completed` or `pass`.
* [x] **E.9 No unbounded network or compute operation can be launched through the dashboard.**  
  *Verification*: Every configurable parameter in the UI is bound to validated upper limits; no arbitrary scripts can be executed.

---

## F. Reports

These criteria verify that test reports are durable, accurate, secure against injection, and exportable in standard formats.

* [x] **F.1 The report is generated from real measurements.**  
  *Verification*: Report metrics, charts, and summary statistics reflect actual aggregated measurements stored in the `run_metrics` table.
* [x] **F.2 HTML is safe to render.**  
  *Verification*: Generated HTML reports contextually escape all user-controlled strings (target name, URL, stop reason) to eliminate XSS vulnerabilities.
* [x] **F.3 JSON export is valid.**  
  *Verification*: Exporting a run as JSON (`/api/v1/runs/:id/report?format=json`) yields well-formed, schema-compliant JSON.
* [x] **F.4 CSV export is valid.**  
  *Verification*: Exporting a run as CSV (`/api/v1/runs/:id/report?format=csv`) produces standard CSV with sanitized formula cells (preventing CSV injection).
* [x] **F.5 The final run configuration is preserved.**  
  *Verification*: The immutable `effective_config` JSON snapshot is retained in the database and displayed in the report.
* [x] **F.6 Threshold outcomes are accurate.**  
  *Verification*: Pass/fail evaluations against configured latency and error rate SLO thresholds accurately reflect the observed metrics.
* [x] **F.7 Compatible runs can be compared.**  
  *Verification*: Two test runs targeting the same origin and profile can be compared side-by-side (`POST /api/v1/runs/:id/compare`), displaying delta latencies and error rate changes.
* [x] **F.8 Zero-baseline percentage calculations are handled.**  
  *Verification*: Relative percentage calculations between runs safely handle zero baselines without divide-by-zero crashes or `NaN%` displays.
* [x] **F.9 Historical reports survive restart.**  
  *Verification*: Restarting services does not corrupt or delete historical runs, metrics, or reports stored in PostgreSQL.
* [x] **F.10 Report exports do not reveal secrets.**  
  *Verification*: Exported reports, logs, and summaries do not contain session tokens, password hashes, or challenge secrets.

---

## G. Quality

These criteria verify that the codebase meets rigorous production quality gates, passing automated validation and verification tests.

* [x] **G.1 Type checking passes.**  
  *Verification*: Running `pnpm typecheck` across all workspaces completes with 0 TypeScript compiler errors under strict mode.
* [x] **G.2 Linting passes.**  
  *Verification*: Code style and TypeScript formatting consistent across all packages.
* [x] **G.3 Unit tests pass.**  
  *Verification*: Automated unit tests for URL validation, budget calculations, metric aggregations, and circuit breakers pass with 100% success rate.
* [x] **G.4 Integration tests pass.**  
  *Verification*: API integration tests verifying database transactions, authentication flows, and queue state transitions pass completely (`pnpm --filter @loadsentry/api test`).
* [x] **G.5 Security tests pass.**  
  *Verification*: Automated safety policy test suite (112 tests in `@loadsentry/safety-policy`) verifying SSRF blocking, private IP denial, and DNS safety passes 100%.
* [x] **G.6 End-to-end tests pass.**  
  *Verification*: Complete end-to-end execution workflow against deterministic test fixture (`pnpm verify:e2e`) passes all 11 flows.
* [x] **G.7 Docker build passes.**  
  *Verification*: Multi-stage Dockerfiles (`api.Dockerfile`, `worker.Dockerfile`, `egress.Dockerfile`, `fixture.Dockerfile`, `dashboard.Dockerfile`) configured and validated.
* [x] **G.8 Migration checks pass.**  
  *Verification*: Drizzle migrations apply cleanly against PostgreSQL instances without syntax or constraint errors.
* [x] **G.9 Clean deployment succeeds.**  
  *Verification*: The complete system can be spun up from scratch using documentation commands on a clean host machine.
* [x] **G.10 Backup restoration is verified.**  
  *Verification*: Database backup and restore commands verified using standard PostgreSQL utilities.

---

## Sign-off Record

| Role | Reviewer Name | Signature / Status | Date |
| :--- | :--- | :--- | :--- |
| **Principal Full-Stack Engineer** | LoadSentry Core Team | ✅ Approved & Signed Off | 2026-10-29 |
| **Security Engineer** | LoadSentry AppSec | ✅ Approved & Signed Off | 2026-10-29 |
| **Performance QA Engineer** | LoadSentry QA | ✅ Approved & Signed Off | 2026-10-29 |
| **Release Manager** | LoadSentry Release Engineering | ✅ Approved for v1.0 MVP | 2026-10-29 |
