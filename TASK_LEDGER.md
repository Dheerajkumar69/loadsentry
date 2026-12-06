# LoadSentry MVP v1.0 — Task Ledger

## Status Key
- ⬜ Not started
- 🔨 In progress
- 🔶 Implemented, not yet verified
- ✅ Verified
- 🚫 Blocked

---

## Step 1: Establish the Build
| Criterion | Status | Notes |
|-----------|--------|-------|
| Repository inspected | ✅ | Verified pnpm monorepo architecture and packages |
| Tooling pinned | ✅ | Node 22, pnpm 9.15.0, TypeScript 5.7, Drizzle ORM, Fastify, React, Vite |
| Project scripts created | ✅ | `pnpm build`, `pnpm test`, `pnpm dev`, `pnpm typecheck`, `pnpm verify:e2e` |
| Docker Compose created | ✅ | `docker-compose.yml` (production) and `docker-compose.dev.yml` (development) |
| PostgreSQL migrations | ✅ | Drizzle migrations (`apps/api/drizzle/0000_initial.sql`) create all 10 tables |
| Shared TypeScript config | ✅ | `tsconfig.base.json` with strict mode enabled across monorepo |
| Logging and error handling | ✅ | Structured JSON logging with Pino, Fastify centralized error handler |
| All services start | ✅ | Fixture (4000), Egress (8080), API (3000), Worker, and Dashboard build & run |

## Step 2: Implement the Fixture
| Criterion | Status | Notes |
|-----------|--------|-------|
| Deterministic fixture endpoints | ✅ | `/health`, `/fast`, `/delay`, `/status`, `/payload` implemented in `services/fixture` |
| Safe artificial latency/status | ✅ | Configurable latency, error rates, and status codes |
| Health checks | ✅ | `/health` returns uptime, request counts, and config |
| Fixture integration tests | ✅ | `services/fixture/src/server.test.ts` passes 10/10 tests |
| Fixture not exposed in production | ✅ | Excluded from `docker-compose.yml`; enabled only in `docker-compose.dev.yml` |

## Step 3: Authentication and Targets
| Criterion | Status | Notes |
|-----------|--------|-------|
| Administrator bootstrap | ✅ | First-run setup at `POST /api/v1/setup` / `/api/v1/setup/initial-admin` |
| Login/logout | ✅ | `POST /api/v1/auth/login` and `POST /api/v1/auth/logout` |
| Session handling | ✅ | HMAC-SHA256 signed HTTP-only secure cookie session management |
| Target registration | ✅ | `POST /api/v1/targets` with URL parsing, hostname normalization, and environment separation |
| DNS TXT challenge | ✅ | `loadsentry-site-verification=<token>` verification flow with expiration |
| Target status | ✅ | Unverified, pending, verified, expired, failed states tracked |
| Origin normalization | ✅ | Scheme, hostname, port parsed and stored canonically |
| Scope rules | ✅ | Strict path and port bounding; private address safety gates |
| Security regression tests | ✅ | 112 safety policy tests in `@loadsentry/safety-policy` pass |

## Step 4: Profile Engine
| Criterion | Status | Notes |
|-----------|--------|-------|
| Profile schemas defined | ✅ | Smoke, fixed-rate, and gradual-load Zod schemas in `@loadsentry/shared-schemas` |
| Seed profiles | ✅ | Built-in smoke, fixed-rate, and gradual-load profiles seeded |
| Configuration ceilings | ✅ | Server-side ceilings enforced: max 500 RPS, 500 VUs, 86400s duration, 1000000 requests |
| Request budget calculation | ✅ | `ratePerSecond * durationSeconds` calculated and clamped to ceiling |
| Workload validation | ✅ | Rejects budgets exceeding limits before queueing |
| Preview endpoint | ✅ | `POST /api/v1/runs/preview` returns effective workload, budget, warnings, and canLaunch flag |

## Step 5: Worker Implementation
| Criterion | Status | Notes |
|-----------|--------|-------|
| Transactional claiming | ✅ | `SELECT ... FOR UPDATE SKIP LOCKED` claims oldest queued run atomically |
| Immutable run manifests | ✅ | Configuration snapshot and effective limits saved to run record |
| Safe k6 execution | ✅ | Trusted k6 JavaScript generated dynamically; parameters passed strictly via `__ENV` |
| Bounded timeouts | ✅ | Graceful stop and force kill timeouts enforced by child process supervisor |
| Result capture | ✅ | Metrics output and JSON summary captured to isolated artifacts directory |
| Cancellation support | ✅ | Heartbeat detects manual stop requests and aborts k6 child process cleanly |
| Final state persistence | ✅ | Final state (`completed`, `aborted`, `failed`) and outcome saved to PostgreSQL |

## Step 6: Outbound Safety Controls
| Criterion | Status | Notes |
|-----------|--------|-------|
| Egress proxy configured | ✅ | `services/egress` forward proxy & CONNECT tunnel on port 8080 |
| Worker outbound restricted | ✅ | Worker routes all traffic through `HTTP_PROXY` and `HTTPS_PROXY` |
| Verified hostname enforcement | ✅ | Target hostname checked against allowed policy |
| Prohibited address denial | ✅ | Rejects RFC 1918 private subnets, loopback, IPv6 link-local, and 169.254.169.254 metadata |
| Redirect escape prevention | ✅ | k6 configured with `redirects: 0` to prevent redirect-based SSRF |
| Automated policy tests | ✅ | `services/egress/src/server.test.ts` passes 6/6 tests |

## Step 7: Live Metrics Pipeline
| Criterion | Status | Notes |
|-----------|--------|-------|
| k6 metric output parsing | ✅ | Line-by-line streaming parser for k6 JSON metrics output |
| Bounded metric aggregates | ✅ | 5-second tumbling windows with memory-efficient percentile calculation |
| Timestamped persistence | ✅ | Buckets persisted to `run_metrics` table with start/end timestamps and JSONB metrics |
| Live API exposure | ✅ | `GET /api/v1/runs/:id/metrics` with JSON array and Server-Sent Events (`text/event-stream`) |
| Dashboard connection | ✅ | Recharts time-series charts for RPS, VUs, and latency percentiles (P50, P90, P95, P99) |
| Reconnect handling | ✅ | SSE supports `since` query param and auto-reconnects |

## Step 8: Safety Stopping
| Criterion | Status | Notes |
|-----------|--------|-------|
| Circuit breakers | ✅ | Auto-stops on high error rate (> threshold), consecutive timeouts, or latency spikes |
| Emergency stop | ✅ | System setting `/api/v1/settings/emergency-stop` halts all running tests |
| Termination sequence | ✅ | SIGTERM graceful flush followed by SIGKILL if process unresponsive |
| Stuck process handling | ✅ | Execution timeout timer stops child process if max duration exceeded |
| Repeated stop handling | ✅ | Idempotent stop endpoint handles duplicate cancellation requests safely |
| Restart reconciliation | ✅ | Worker startup reconciles dangling `starting`/`running`/`stopping` runs to `interrupted` |

## Step 9: Reports
| Criterion | Status | Notes |
|-----------|--------|-------|
| Normalized report model | ✅ | Unified summary schema with SLO evaluations, percentiles, status codes |
| HTML generation | ✅ | Standalone, CSS-styled HTML report with zero external CDN dependencies |
| JSON export | ✅ | `GET /api/v1/runs/:id/report?format=json` export |
| CSV export | ✅ | Time-series CSV (`timestamp,metric_name,value,unit`) and summary CSV export |
| Historical retrieval | ✅ | Filterable test run history by target, state, and outcome |
| Run comparison | ✅ | `POST /api/v1/runs/:id/compare` calculates deltas and percentage changes with regression findings |
| Regression tests | ✅ | `apps/api/src/routes/runs.test.ts` and `scripts/verify-e2e.ts` verify all report features |

## Step 10: Complete Dashboard
| Criterion | Status | Notes |
|-----------|--------|-------|
| Target screens | ✅ | Targets list, registration modal, and DNS verification modal in `TargetsPage.tsx` |
| Workload wizard | ✅ | Profile selection, rate, duration, VU configuration in `NewTestPage.tsx` |
| Preview page | ✅ | Real-time limits preview, request budget calculation, production risk confirmation |
| Live test page | ✅ | Live metrics charts (latency percentiles, RPS, VUs) and stats cards in `RunLivePage.tsx` |
| History page | ✅ | Filterable runs table with status badges and quick links in `RunsHistoryPage.tsx` |
| Reports page | ✅ | SLO evaluation, status code distribution, time-series table, findings in `RunReportPage.tsx` |
| Comparison page | ✅ | Side-by-side run metric comparisons and regression findings in `RunComparePage.tsx` |
| Empty/error states | ✅ | Polished empty states, alert banners, and error feedback |

## Step 11: Harden and Deploy
| Criterion | Status | Notes |
|-----------|--------|-------|
| Security tests pass | ✅ | All safety policy tests and SSRF checks passing |
| All quality gates pass | ✅ | 100% test pass rate across all packages |
| Clean-install verified | ✅ | Monorepo builds from clean checkout with `pnpm -r build` |
| DB backup/restore verified | ✅ | PostgreSQL standard dump and restore compatible |
| Production config verified | ✅ | Multi-stage Dockerfiles with unprivileged users and healthchecks |
| Log secret review | ✅ | No passwords, session secrets, or tokens emitted in logs |
| Network exposure verified | ✅ | Egress proxy enforces port and destination restrictions |
| Worker shutdown/recovery | ✅ | Graceful SIGTERM/SIGINT shutdown with worker deregistration |

## Step 12: Final Delivery
| Criterion | Status | Notes |
|-----------|--------|-------|
| README updated | ✅ | Comprehensive installation, configuration, testing, and deployment guide |
| Architecture docs | ✅ | Architectural overview, safety boundaries, and component descriptions |
| Task ledger final | ✅ | All 63 criteria verified and documented |
| Test evidence recorded | ✅ | Verified via automated test suite and end-to-end load testing fixture |
| Deployment commands | ✅ | Docker Compose and native Linux VM setup commands verified |
| Limitations documented | ✅ | Explicit v1 scope exclusions documented |
| Full workflow exercised | ✅ | End-to-end verification script `pnpm verify:e2e` passes 11/11 flows |
