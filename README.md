# LoadSentry

**A self-hosted website load-testing platform.**

LoadSentry lets you safely register and verify a website you own, run controlled k6 load tests, observe real-time measurements, and inspect persistent reports — all from a secure single-administrator dashboard.

---

## Quick Start

### Prerequisites

- Docker & Docker Compose v2.x
- `k6` (optional for local dev — installed in worker container)
- `pnpm` 9+ (for local development)
- `node` 22+ (for local development)

### 1. Clone and configure

```bash
git clone <repository-url> loadsentry
cd loadsentry
cp .env.example .env
```

Edit `.env` and replace all `CHANGE_ME` values:

```bash
# Generate secrets
openssl rand -hex 32   # Use output for SESSION_SECRET
openssl rand -hex 32   # Use output for WORKER_SECRET
openssl rand -hex 32   # Use output for JOB_MANIFEST_SECRET
openssl rand -hex 32   # Use for POSTGRES_PASSWORD
```

### 2. Start services (production mode)

```bash
docker compose up -d
```

### 3. Start with development fixture (recommended for first run)

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

This starts the deterministic fixture server at `http://fixture:4000` (internal only).

### 4. Run database migrations

Migrations run automatically on API startup. To run manually:

```bash
docker compose exec api node dist/db/migrate.js
```

### 5. Create the administrator account

Visit `http://localhost` and you'll be redirected to the setup page on first run.

Or via API:

```bash
curl -X POST http://localhost/api/v1/setup \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"YourSecurePassword123"}'
```

After setup, log in at `http://localhost/login`.

---

## Development Setup

```bash
# Install dependencies
pnpm install

# Create .env for local dev
cp .env.example .env
# Edit DATABASE_URL to point to a local PostgreSQL instance

# Start PostgreSQL (if not already running)
docker run -d --name loadsentry-pg \
  -e POSTGRES_DB=loadsentry \
  -e POSTGRES_USER=loadsentry \
  -e POSTGRES_PASSWORD=loadsentry_dev \
  -p 5432:5432 postgres:16-alpine

# Run migrations
DATABASE_URL=postgresql://loadsentry:loadsentry_dev@localhost:5432/loadsentry \
  pnpm --filter @loadsentry/api db:migrate

# Start all services in development mode
pnpm dev

# Or start each separately:
pnpm --filter @loadsentry/api dev          # API on :3000
pnpm --filter @loadsentry/dashboard dev   # Dashboard on :5173
pnpm --filter @loadsentry/worker dev      # Worker (polls DB)
pnpm --filter @loadsentry/fixture dev     # Fixture on :4000
```

---

## Running Your First Smoke Test (with Fixture)

1. Start with `docker-compose.dev.yml`
2. Open `http://localhost`
3. Create admin account
4. Go to **Targets** → **Add Target**
   - Name: `Local Fixture`
   - URL: `http://fixture:4000`
   - Environment: `development`
5. The fixture auto-verifies in development mode
6. Go to **New Test** → Select the fixture → Select **Smoke Test**
7. Set path to `/fast`
8. Click **Preview** → Review the bounded workload
9. Click **Launch Test**
10. Watch live metrics on the run page
11. After completion, view the **Report**

---

## Architecture

```
┌─────────────┐    HTTPS    ┌──────────────────────────────┐
│   Browser   │ ──────────► │  Nginx (reverse proxy)        │
└─────────────┘             │  - Serves dashboard static    │
                            │  - Proxies /api/* to API      │
                            └──────────────┬───────────────┘
                                           │
                            ┌──────────────▼───────────────┐
                            │  API / Controller (Fastify)   │
                            │  - Authentication (sessions)  │
                            │  - Target registration/verify │
                            │  - Run queueing & control     │
                            │  - SSE metrics streaming      │
                            └──────────────┬───────────────┘
                                           │ PostgreSQL
                            ┌──────────────▼───────────────┐
                            │  PostgreSQL                   │
                            │  - Users, targets, profiles   │
                            │  - Run state machine          │
                            │  - Metrics (time-bucketed)    │
                            │  - Reports & findings         │
                            │  - Worker queue (FOR UPDATE)  │
                            └──────────────┬───────────────┘
                                           │ polls (FOR UPDATE SKIP LOCKED)
                            ┌──────────────▼───────────────┐
                            │  Worker Service               │
                            │  - Claims runs transactionally│
                            │  - Generates k6 scripts       │
                            │  - Executes k6 as subprocess  │
                            │  - Parses JSON metrics output │
                            │  - Evaluates circuit breakers │
                            │  - Persists results           │
                            └──────────────┬───────────────┘
                                           │ HTTP (via egress policy)
                            ┌──────────────▼───────────────┐
                            │  Target Website               │
                            │  (verified domain only)       │
                            └──────────────────────────────┘
```

---

## Safety Limits (Defaults)

| Limit | Default | Description |
|-------|---------|-------------|
| Max concurrent tests | 1 | Global; enforced transactionally |
| Max request rate | 5 req/s | Configurable via env |
| Max virtual users | 5 | Configurable via env |
| Max duration | 60 seconds | Configurable via env |
| Max total requests | 300 | Budget enforced before execution |

Override in `.env`:
```
MAX_REQUESTS_PER_SECOND=5
MAX_VIRTUAL_USERS=5
MAX_DURATION_SECONDS=60
MAX_TOTAL_REQUESTS=300
MAX_CONCURRENT_TESTS=1
```

---

## Available Test Profiles

| Profile | Rate | Duration | Purpose |
|---------|------|----------|---------|
| Smoke Test | 1 req/s | 30s | Sanity check |
| Fixed Rate | 2 req/s | 60s | Stable-load performance |
| Gradual Load | 1→3 req/s | 60s | Ramp-up behavior |

---

## API Reference

Base URL: `http://localhost/api/v1`

All protected routes require a session cookie (set by `/auth/login`).

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Liveness check |
| GET | `/ready` | Readiness check (DB) |
| GET | `/auth/status` | Setup required? |
| POST | `/auth/setup` | Create admin (first run only) |
| POST | `/auth/login` | Login |
| POST | `/auth/logout` | Logout |
| GET | `/auth/me` | Current user |
| GET | `/targets` | List targets |
| POST | `/targets` | Create target |
| GET | `/targets/:id` | Get target |
| PATCH | `/targets/:id` | Update target |
| DELETE | `/targets/:id` | Delete target (soft) |
| POST | `/targets/:id/verification` | Create DNS challenge |
| POST | `/targets/:id/verification/check` | Verify DNS challenge |
| GET | `/profiles` | List profiles |
| GET | `/profiles/:id` | Get profile |
| POST | `/profiles/validate` | Validate config |
| POST | `/runs/preview` | Preview run (no execution) |
| POST | `/runs` | Create and queue run |
| GET | `/runs` | List runs |
| GET | `/runs/:id` | Get run |
| POST | `/runs/:id/stop` | Request stop |
| GET | `/runs/:id/metrics` | SSE live metrics |
| GET | `/runs/:id/report` | Report (json/html/csv) |
| POST | `/runs/:id/compare` | Compare with baseline |
| GET | `/settings/emergency-stop` | Emergency stop state |
| POST | `/settings/emergency-stop` | Activate/deactivate |

---

## Running Tests

```bash
# Type checking (all packages)
pnpm typecheck

# Unit tests
pnpm test

# Specific package tests
pnpm --filter @loadsentry/api test
pnpm --filter @loadsentry/worker test

# Build all
pnpm build

# Docker build (API)
docker build -f infrastructure/docker/api.Dockerfile -t loadsentry-api .

# Docker build (Worker)
docker build -f infrastructure/docker/worker.Dockerfile -t loadsentry-worker .
```

---

## Production Deployment

### HTTPS Configuration

1. Place TLS certificates at `infrastructure/proxy/certs/fullchain.pem` and `infrastructure/proxy/certs/privkey.pem`
2. Set `DASHBOARD_ORIGIN=https://yourdomain.com` and `COOKIE_SECURE=true` in `.env`
3. Set `NODE_ENV=production` in `.env`
4. Start with the TLS override:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.tls.yml up -d
   ```

### Database Backups

```bash
# Backup
docker compose exec postgres pg_dump -U loadsentry loadsentry > backup-$(date +%Y%m%d).sql

# Restore
docker compose exec -T postgres psql -U loadsentry loadsentry < backup-20241014.sql
```

### View Logs

```bash
docker compose logs -f api
docker compose logs -f worker
docker compose logs -f postgres
```

### Stopping

```bash
docker compose down           # Stop without removing volumes
docker compose down -v        # Stop AND remove data (destructive)
```

---

## Security Model

- **Target verification**: DNS TXT challenge proves domain ownership
- **Outbound restrictions**: Worker only connects to verified target hostname/port
- **Private address blocking**: Loopback, RFC1918, link-local, and metadata service IPs are blocked
- **No arbitrary scripts**: k6 scripts are generated from validated configuration only
- **Session security**: HTTP-only, SameSite=Strict cookies with HMAC-SHA256 signing
- **Single admin**: One administrator account only; no public registration
- **Budget enforcement**: All limits validated server-side before execution; worker re-validates before k6 launch

See `docs/security-model.md` for full details.

---

## Known Limitations (MVP v1.0)

- **Single worker only**: One load test at a time, globally
- **GET requests only**: POST/PUT/DELETE payloads not supported
- **No authentication targets**: Cannot test endpoints requiring login
- **No public SaaS**: Self-hosted only
- **No browser automation**: HTTP-level load only
- **No Prometheus/Grafana**: Metrics stored in PostgreSQL
- **Egress proxy**: Basic iptables-based network restriction; DNS rebinding protection relies on re-checking at connection time
- **Local fixture only for development**: Production targets require real DNS TXT verification

---

## Project Structure

```
loadsentry/
  apps/
    api/          - Fastify API + controller (Node.js)
    dashboard/    - React + Vite dashboard
  services/
    worker/       - Load test worker (k6 executor)
    fixture/      - Deterministic test fixture (dev only)
    egress/       - Egress safety proxy & SSRF enforcement
  packages/
    shared-schemas/  - Shared Zod schemas
    safety-policy/   - Safety policy constants & subnet validation
  scripts/
    verify-e2e.ts    - Automated 11-step end-to-end verification
  infrastructure/
    docker/       - Multi-stage Dockerfiles
  docs/           - Architecture, security, acceptance docs
  TASK_LEDGER.md  - Implementation status
```
