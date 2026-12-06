# LoadSentry — Roadmap to 100% Completion (`future.md`)

> **Current State**: MVP v1.0 is implemented across a TypeScript `pnpm` monorepo (`apps/api`, `apps/dashboard`, `services/worker`, `services/egress`, `services/fixture`, `packages/shared-schemas`, `packages/safety-policy`).  
> **Typecheck**: `pnpm typecheck` passes across all 7 workspace projects.  
> **Unit Tests**: `@loadsentry/safety-policy`, `@loadsentry/worker`, `@loadsentry/egress`, and `@loadsentry/fixture` pass; `@loadsentry/api` integration tests require a running PostgreSQL instance on `localhost:5432` (`ECONNREFUSED` when DB is stopped).

This document lists **everything required to take LoadSentry from its current MVP v1.0 state to 100% production-grade completion**, ordered by priority:

1. **Critical Security & Correctness Fixes** (bugs/gaps in the current codebase)
2. **Production Hardening & Infrastructure Gaps** (deployment, TLS, CI/CD, observability)
3. **Dashboard & API Completeness** (wired endpoints that lack UI, missing CRUD, UX gaps)
4. **Full Product Feature Expansion** (removing MVP v1.0 limitations)
5. **Verification & Release Gates** (100% automated test coverage & sign-off criteria)

---

## 1. Critical Security & Correctness Fixes (Fix Before Production)

These are concrete gaps found in the current implementation where code behavior diverges from `docs/architecture.md`, `docs/security-model.md`, or `README.md`.

### 1.1 Enforce Network Isolation on `worker` in `docker-compose.yml`
- **Current state**: In `docker-compose.yml`, `worker` is attached to both `internal-net` and `egress-net` (which has outbound internet access). If `k6` or any dependency ignores `HTTP_PROXY`/`HTTPS_PROXY`, `worker` can bypass `services/egress` completely.
- **Required implementation**:
  - Remove `egress-net` from `worker` in `docker-compose.yml` (and `docker-compose.dev.yml`), keeping `worker` strictly on `internal-net` (`internal: true`).
  - Keep `egress` on both `internal-net` and `egress-net` so `egress` is the **only** container with a route to external targets.
  - Add an automated Docker network verification test confirming `worker` cannot reach external IPs directly without `HTTP_PROXY`.

### 1.2 Dynamic Verified-Hostname Whitelisting in `services/egress`
- **Current state**: `services/egress/src/server.ts` only checks `config.approvedHostnames` if `process.env.APPROVED_HOSTNAMES` is statically set at startup, and `docker-compose.yml` does not set `APPROVED_HOSTNAMES`. Consequently, `services/egress` currently allows CONNECT/HTTP forwarding to **any** public hostname, not just verified targets.
- **Required implementation**:
  - Query PostgreSQL (read-only) or poll an internal authenticated API endpoint (`GET /api/v1/targets/approved-hosts` signed with `WORKER_SECRET`) with a short TTL cache (e.g., 5–10s) to enforce that **only** hostnames with `verification_status = 'verified'` (and non-expired `verification_expires_at`) are permitted.
  - Fix IPv6 `CONNECT` host/port parsing in `services/egress/src/server.ts` (`(req.url || '').split(':')` breaks on bracketed IPv6 literals like `[::1]:443`; parse using `lastIndexOf(':')` or `URL`).
  - Add DNS-rebinding protection at socket connect time: pass a custom `lookup` function to `http.request` / `net.connect` so the validated IP address from `dns.lookup` is the exact IP connected to (avoiding TOCTOU between `dns.lookup` and `net.connect`).

### 1.3 Sign & Verify Run Manifests with `JOB_MANIFEST_SECRET`
- **Current state**: `JOB_MANIFEST_SECRET` is required in `apps/api/src/config.ts` and configured in `docker-compose.yml` and `README.md`, but it is **never used** in `apps/api` or `services/worker`.
- **Required implementation**:
  - In `apps/api/src/routes/runs.ts`, compute an HMAC-SHA256 signature over the canonical `effectiveConfig` + `effectiveLimits` + `runId` + `targetId` using `JOB_MANIFEST_SECRET` and store it on `test_runs` (via a new migration adding `manifest_signature`).
  - In `services/worker/src/run-executor.ts`, add `JOB_MANIFEST_SECRET` to `WorkerConfigSchema` (`services/worker/src/config.ts`) and verify the HMAC signature before generating the k6 script or spawning `k6`. Reject tampered or unsigned manifests as `failed`.

### 1.4 Remove Insecure Bootstrap Fallback in `apps/api/src/routes/targets.ts`
- **Current state**: Lines 380–400 of `apps/api/src/routes/targets.ts` contain a fallback that inserts a user with `email: 'admin@loadsentry.local'` and `passwordHash: 'insecure_placeholder_bootstrap'` if `request.user?.id` is missing.
- **Required implementation**:
  - Remove the fallback user creation block completely. If `request.user?.id` is missing (despite `requireAuth`), return `401 Unauthorized` immediately.

### 1.5 Fix Setup Bootstrap Token & Password Policy Alignment (`apps/api/src/routes/auth.ts`)
- **Current state**:
  - `apps/dashboard/src/pages/LoginPage.tsx` renders an input for `setupToken` ("One-time bootstrap token if configured") and sends it to `/api/v1/setup`, but `apps/api/src/routes/auth.ts` (`handleSetup`) ignores `setupToken` completely.
  - `handleSetup` enforces `password.length < 8`, while `apps/api/src/config.ts` enforces `INITIAL_ADMIN_PASSWORD` `min(12)`.
- **Required implementation**:
  - Add optional `SETUP_SECRET` to `ConfigSchema` in `apps/api/src/config.ts`. When `SETUP_SECRET` is set, require `body.setupToken` to match it via `crypto.timingSafeEqual` in `handleSetup`.
  - Align password minimum length to 12 characters across `handleSetup` and `LoginPage.tsx` (and enforce basic complexity/zxcvbn or NIST length check).

### 1.6 Fix Orphaned Run Reconciliation Across Worker Restarts (`services/worker/src/job-claimer.ts`)
- **Current state**: When `WORKER_ID` is not explicitly set in `.env`, `services/worker/src/main.ts` generates a dynamic ID (`worker-${hostname}-${process.pid}-${timestamp}`). `reconcileInterruptedRuns` only updates runs `WHERE worker_id = $1`, so if a worker crashes and restarts with a new PID/timestamp, runs from the previous instance are never marked `interrupted`—and `claimNextJob` ignores expired-lease runs (`AND (lease_expires_at IS NULL OR lease_expires_at > NOW())`), leaving them stuck in `running` forever.
- **Required implementation**:
  - Add a periodic/startup lease-expiry sweeper in `services/worker/src/job-claimer.ts` (and/or `apps/api`) that transitions any `test_runs` in `('starting', 'running', 'stopping')` whose `lease_expires_at < NOW()` to `state = 'interrupted'`, `outcome = 'inconclusive'`, `stop_reason = 'Worker lease expired'`.
  - Mark stale workers whose `last_heartbeat_at` is older than `2 * LEASE_DURATION_MS` as `offline`.

### 1.7 Enforce `MAX_TOTAL_REQUESTS` Inside k6 & Artifact Disk Bounds
- **Current state**: `workerConfig.MAX_TOTAL_REQUESTS` is checked in the circuit breaker polling loop (every 2s), which means a high-rate test could overshoot `MAX_TOTAL_REQUESTS` between ticks. Also `services/worker/src/k6-executor.ts` writes `metrics.json` without a file size cap or automatic post-run cleanup.
- **Required implementation**:
  - Pass `maxIterations` (from `effectiveConfig.maxIterations` / `MAX_TOTAL_REQUESTS`) into `k6-script-generator.ts` options or `shared-iterations` / `maxVUs` cap where applicable, in addition to the 2s circuit-breaker check.
  - Add a disk size check on `metrics.json` in `K6Executor` (abort if artifact exceeds configurable `MAX_ARTIFACT_SIZE_MB`) and clean up ephemeral `runDir` files after `run_metrics` and `summary` are persisted to PostgreSQL.

---

## 2. Production Hardening & Infrastructure Gaps

### 2.1 Real HTTPS / TLS & Cookie `Secure` Flag Handling
- **Current state**:
  - `README.md` references `infrastructure/proxy/certs/` and `infrastructure/proxy/nginx.conf`, which do not exist. The actual config is `infrastructure/docker/nginx.conf`, which only listens on port `80` (HTTP).
  - `apps/api/src/routes/auth.ts` sets `secure: config.NODE_ENV === 'production'` on the `session` cookie. Running `docker compose up -d` (`NODE_ENV=production`) over `http://localhost` or HTTP LAN causes non-localhost browsers to reject the session cookie.
- **Required implementation**:
  - Add an optional TLS/HTTPS server block (port `443`) + HTTP-to-HTTPS redirect in `infrastructure/docker/nginx.conf` (or a dedicated `nginx.tls.conf` + `infrastructure/proxy/certs/` mount in `docker-compose.yml`).
  - Add `COOKIE_SECURE` (boolean, defaulting to `true` when `DASHBOARD_ORIGIN` starts with `https://`) in `apps/api/src/config.ts` so HTTP local/LAN deployments don't silently fail authentication.
  - Enable `TRUST_PROXY=true` in `docker-compose.yml` for `api` so Fastify rate-limiting (`@fastify/rate-limit`) keys on `X-Real-IP` / `X-Forwarded-For` rather than the Nginx container IP.

### 2.2 Linting, Formatting, and Pre-Commit / CI/CD Pipeline
- **Current state**:
  - `docs/mvp-acceptance.md` (G.2) marks "Linting passes" as complete, but there is **no `lint` script** in root `package.json` and no ESLint/Prettier config.
  - There is no `.github/workflows/` directory for automated CI.
- **Required implementation**:
  - Configure ESLint (flat config with `typescript-eslint`) and Prettier across the monorepo, and add `"lint": "pnpm -r lint"` and `"format:check"` to `package.json`.
  - Add `.github/workflows/ci.yml` with:
    - `pnpm install --frozen-lockfile`
    - `pnpm lint`
    - `pnpm typecheck`
    - `pnpm build`
    - PostgreSQL 16 service container for running `pnpm db:migrate` and `pnpm test` (so `apps/api` integration tests run in CI!)
    - Docker image build verification (`api`, `worker`, `egress`, `dashboard`)
    - `pnpm verify:e2e` job against `docker-compose.yml` + `docker-compose.dev.yml`.

### 2.3 Environment & Secret Management
- **Current state**: `.env.example` is referenced in `README.md` (`cp .env.example .env`), and `docker-compose.yml` has hardcoded fallback secrets (`0123456789abcdef...`).
- **Required implementation**:
  - Verify `.env.example` exists at repo root with all required API, Worker, Egress, and Postgres variables documented.
  - Remove hardcoded default secret fallbacks from `docker-compose.yml` (use `${SESSION_SECRET:?SESSION_SECRET must be set}` so Compose refuses to boot with weak defaults in production).

### 2.4 Database & Artifact Retention
- **Current state**: `run_metrics`, `audit_events`, and `test_runs` grow unboundedly over time.
- **Required implementation**:
  - Add a scheduled cleanup job (or configurable retention env vars `METRICS_RETENTION_DAYS`, `AUDIT_RETENTION_DAYS`) to prune or archive old `run_metrics` buckets while preserving `test_runs.summary`.

---

## 3. Dashboard & API Completeness

### 3.1 Wire Worker Health & Fleet Status into Dashboard
- **Current state**:
  - `apps/dashboard/src/api/workers.ts` implements `getWorkers()` (`GET /api/v1/workers`), but **no page calls it**.
  - `apps/dashboard/src/pages/OverviewPage.tsx` (line 55) checks `healthQuery.data?.status === 'ok'` (which is API health, not worker health) and labels it `workerStatus`.
- **Required implementation**:
  - Update `OverviewPage.tsx` and `SettingsPage.tsx` to fetch `getWorkers()` and display actual registered workers, their `status` (`idle`, `busy`, `offline`), `currentRunId`, `lastHeartbeatAt`, and `maxVirtualUsers`.
  - Show a clear warning banner when zero workers are online/heartbeating so users know why queued runs aren't starting.

### 3.2 Audit Log Viewer Page
- **Current state**: `apps/api/src/routes/audit.ts` exposes `GET /api/v1/audit-events` (with pagination and `action` filter), but there is **no UI page** in `apps/dashboard` to view audit logs.
- **Required implementation**:
  - Add an `AuditLogPage.tsx` (linked from the sidebar or Settings) displaying paginated `audit_events` with filtering by `action`, actor, target, and timestamp.

### 3.3 Custom Test Profiles CRUD
- **Current state**: `apps/api/src/routes/profiles.ts` only supports listing/reading seeded built-in profiles (`Smoke Test`, `Fixed Rate Test`, `Gradual Load Test`) and validating configs. Users cannot save or manage reusable custom profiles.
- **Required implementation**:
  - Add `POST /api/v1/profiles`, `PATCH /api/v1/profiles/:id`, and `DELETE /api/v1/profiles/:id` (protecting `isBuiltin: true` profiles from deletion) with Zod validation.
  - Add a Profiles management UI in `apps/dashboard` (or integrate into `NewTestPage.tsx` as "Save as Profile").

### 3.4 Account & Password Management
- **Current state**: Single admin account can be created at setup and logged into, but there is no way to change password, view active sessions, or rotate secrets from the UI.
- **Required implementation**:
  - Add `POST /api/v1/auth/change-password` (requiring current password verification via Argon2id, updating `passwordHash`, and logging an `audit_events` entry).
  - Add a "Security / Change Password" card in `SettingsPage.tsx`.

### 3.5 Production Deployment UX Polish
- **Current state**: `apps/dashboard/src/pages/OverviewPage.tsx` and `SettingsPage.tsx` use `window.confirm(...)` for emergency stop in Overview vs a `Modal` in Settings.
- **Required implementation**:
  - Standardize all destructive/critical confirmations (Emergency Stop, Delete Target, Abort Run) to use the `Modal` component consistently.
  - Add live SSE connection status indicator and automatic reconnect backoff feedback in `RunLivePage.tsx` / `useMetricsStream.ts`.

---

## 4. Full Product Feature Expansion (Beyond MVP v1.0)

`README.md` explicitly lists current MVP v1.0 limitations. Completing the project 100% as a full-featured self-hosted load-testing platform requires implementing the following:

### 4.1 Multi-Method HTTP & Custom Request Payloads
- **Current limitation**: `GET` requests only (`method: z.literal('GET')` in `k6-script-generator.ts`).
- **Required implementation**:
  - Support `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD` with configurable JSON/form request bodies and custom headers (validated & size-capped, e.g., max 64 KB body, max 20 headers, blocking sensitive hop-by-hop headers).
  - Support multi-step / multi-endpoint scenarios (weighted endpoint mix per run, e.g., 70% `GET /`, 20% `GET /search`, 10% `POST /api/cart`).

### 4.2 Authenticated Target Testing (Encrypted Credentials)
- **Current limitation**: Cannot test endpoints behind authentication.
- **Required implementation**:
  - Support target-level or run-level authentication presets: Bearer token, API key header, Basic auth, or custom cookie/header.
  - Encrypt credentials at rest in PostgreSQL using AES-256-GCM (derived from a dedicated `CREDENTIALS_ENCRYPTION_KEY`) and redact them from all logs, `effective_config` exports, HTML/JSON/CSV reports, and dashboard responses.

### 4.3 Multi-Worker Scaling & Per-Target Concurrency
- **Current limitation**: `MAX_CONCURRENT_TESTS=1` globally; single worker execution model.
- **Required implementation**:
  - Support configurable `MAX_CONCURRENT_TESTS > 1` across a pool of worker containers while still enforcing a **per-target** concurrency lock (`1` active run per target) so a single website isn't double-loaded.
  - Add aggregate deployment-wide rate/VU budget tracking across concurrent runs.

### 4.4 Scheduled & Recurring Load Tests (Regression Automation)
- **Current limitation**: Manual run triggering only.
- **Required implementation**:
  - Add a `test_schedules` table (cron expression, targetId, profileId/config, enabled, `next_run_at`, `last_run_id`).
  - Add a scheduler loop in `apps/api` (or dedicated scheduler) that enqueues runs automatically when due, respecting emergency stop and target verification status.
  - Add a Schedules UI page + automatic baseline comparison against the previous scheduled run.

### 4.5 Alerting, Webhooks & CI/CD Integration
- **Current limitation**: No external notifications or CI trigger support.
- **Required implementation**:
  - Add webhook notifications (Slack, Discord, generic signed JSON webhook) triggered on `run.completed`, `run.failed`, `run.aborted` (circuit breaker), or SLO regression.
  - Add scoped API tokens (`api_keys` table with SHA-256 hashed tokens and expiry) so CI/CD pipelines (GitHub Actions, GitLab CI) can trigger smoke/regression tests via `POST /api/v1/runs` and poll/fail builds on `outcome !== 'pass'`.

### 4.6 Observability & Metrics Export
- **Current limitation**: Metrics stored only in PostgreSQL; no Prometheus/Grafana integration.
- **Required implementation**:
  - Expose a `/metrics` Prometheus scrape endpoint on `apps/api` and `services/worker` (active runs, queue depth, worker heartbeats, circuit breaker trips, HTTP request latency histograms).
  - Optional Prometheus remote-write / OpenTelemetry export for run telemetry.

### 4.7 Multi-User & Role-Based Access Control (RBAC)
- **Current limitation**: Single administrator account only (`hasAdmin` blocks additional users).
- **Required implementation**:
  - Support multiple users with roles (`admin`, `operator`, `viewer`):
    - `viewer`: read targets, runs, reports, comparisons.
    - `operator`: launch/stop tests, verify targets.
    - `admin`: manage users, system limits, emergency stop, audit logs.
  - Add user management UI (invite/create, disable/enable, role assignment) in `SettingsPage.tsx`.

---

## 5. Final Verification & 100% Completion Checklist

To consider the project **100% complete**, all of the following must pass in a clean environment:

- [ ] **Security Fixes Verified**:
  - `worker` container has zero direct internet route (`internal-net` only); all traffic verified to traverse `egress`.
  - `egress` dynamically rejects unverified hostnames and passes DNS-rebinding + IPv6 `CONNECT` tests.
  - `JOB_MANIFEST_SECRET` HMAC signing/verification active and tested with tampered-manifest rejection test.
  - `insecure_placeholder_bootstrap` fallback removed from `targets.ts`.
  - `SETUP_SECRET` enforced when configured; password minimum aligned to 12 chars.
- [ ] **Code Quality & CI**:
  - `pnpm lint` configured and passing with 0 warnings/errors.
  - `pnpm typecheck` passing across all workspaces.
  - `pnpm build` passing from clean checkout.
  - `pnpm test` passing 100% across **all** packages including `apps/api` PostgreSQL integration tests.
  - `pnpm verify:e2e` passing all 11+ end-to-end flows against Docker Compose.
- [ ] **Dashboard Completeness**:
  - Worker fleet status uses `GET /api/v1/workers` (not `/health`).
  - Audit log viewer page implemented and linked.
  - Custom profile CRUD + password change UI implemented.
- [ ] **Production Readiness**:
  - TLS/HTTPS Nginx config + `COOKIE_SECURE` + `TRUST_PROXY` documented and tested.
  - `.env.example` complete and Compose fails fast on missing secrets.
  - Database backup/restore and retention pruning verified.
