# LoadSentry Architecture

## 1. System Overview

LoadSentry is a self-hosted, safety-critical website load-testing platform designed under the *Simple, Lovable, Complete* (SLC) philosophy. Its primary mission is to provide developers and site operators with a controlled, reliable environment to verify website ownership, launch bounded load tests, observe real-time latency and error rates, terminate tests safely, and analyze historical performance reports.

LoadSentry is architected around strict isolation, conservative defaults, server-side budget enforcement, and network-level egress restrictions to guarantee that load generation never escapes authorized boundaries or destabilizes target or host infrastructure.

```mermaid
flowchart TD
    subgraph Client["Operator Interface"]
        Browser["Admin Browser"]
    end

    subgraph AppHost["LoadSentry Host / Docker Network"]
        subgraph PublicFacing["Public / Reverse Proxy Edge"]
            API["API / Controller\n(Fastify + Vite SPA Static Serve)\napps/api & apps/web"]
        end

        subgraph PrivateData["Private Backend Network (Internal)"]
            DB[("PostgreSQL 16\nData Store & Job Queue")]
        end

        subgraph WorkerZone["Restricted Execution Network"]
            Worker["Worker Service\nNode.js\nservices/worker"]
            k6Proc["k6 Child Process\n(Unprivileged Binary)"]
            Worker -->|"spawns & monitors"| k6Proc
        end

        subgraph EgressZone["Outbound Gateway"]
            Squid["Egress Proxy\nSquid Forward Proxy\nservices/egress"]
        end

        subgraph DevZone["Development Network Only"]
            Fixture["Fixture Service\nDeterministic Target\nservices/fixture"]
        end
    end

    subgraph External["External Network"]
        Target["Verified Target Origin\n(https://example.com)"]
    end

    Browser -->|"HTTPS / Session Cookie"| API
    API -->|"Reads / Writes"| DB
    Worker -->|"Polls & Claims (FOR UPDATE SKIP LOCKED)"| DB
    Worker -->|"Streams Aggregated Metrics"| DB
    API -.->|"SSE Stream (/api/v1/runs/:id/metrics)"| Browser
    k6Proc -->|"HTTP_PROXY / HTTPS_PROXY"| Squid
    Squid -->|"Strict Host Whitelist Only"| Target
    Squid -.->|"Dev mode only (Direct Link)"| Fixture
```

---

## 2. Core Components

LoadSentry MVP consists of four production components, one primary data store, and one development-only test fixture.

### 2.1 Dashboard (`apps/web`)
* **Technology**: React 18, Vite, TypeScript, Tailwind CSS, Lucide icons.
* **Hosting**: Built into static production artifacts and served directly by Fastify (`apps/api`) at root paths.
* **Role**:
  * Authenticates the administrator through HTTP-only session cookies.
  * Provides interfaces for target registration, DNS challenge instruction display, and verification status checks.
  * Workload wizard for configuring test profiles (Smoke, Fixed-Rate, Gradual-Load).
  * Enforces client-side validation hints (while the backend independently re-enforces all hard limits).
  * Displays live real-time metrics charts via Server-Sent Events (SSE).
  * Provides a global emergency stop and per-run abort controls.
  * Displays persistent test history, comprehensive run reports, and baseline comparison views.
* **Safety Invariant**: The dashboard **never** directly generates load requests to target origins. All load generation is delegated strictly to the background worker.

### 2.2 API / Controller (`apps/api`)
* **Technology**: Node.js 22, Fastify, TypeScript, Drizzle ORM, Zod.
* **Role**:
  * **Authentication & Session Management**: Admin bootstrap on first launch, Argon2id credential hashing, HTTP-only SameSite cookies, session expiration, and rate-limited login.
  * **Target Management & DNS Challenge**: Registers targets, generates cryptographically random DNS TXT verification tokens (30-minute expiry), and performs DNS TXT lookups against authoritative nameservers.
  * **Target Scope Normalization**: Strict URI parsing, port validation, IP blacklisting (preventing RFC1918, loopback, link-local, cloud metadata service probing).
  * **Workload Validation & Budget Engine**: Validates requested parameters against server-side deployment caps (rate, duration, VUs, total request count). Computes upper-bound planned requests before accepting runs.
  * **Run Lifecycle & Queue Controller**: Creates immutable test run records in `queued` state.
  * **Metric Aggregation & Live Ingestion**: Ingests batched metrics from workers, persists rollups into `run_metrics`, and streams real-time updates to connected dashboard clients via SSE (`/api/v1/runs/:id/metrics`).
  * **Circuit-Breaker & Safety Supervisor**: Continuously monitors metric windows against abort thresholds (e.g., error rate > 5%, sustained latency > 5000ms, consecutive timeouts).
  * **Reporting Engine**: Synthesizes final reports, evaluates SLO thresholds, and generates HTML, JSON, and CSV exports with injection sanitization.
  * **Audit Logging**: Emits tamper-resistant audit events for all sensitive administrative actions.

### 2.3 Worker (`services/worker`)
* **Technology**: Node.js 22, TypeScript, Drizzle ORM, unprivileged child process execution (`k6`).
* **Role**:
  * **Transactional Job Claiming**: Polls PostgreSQL for `queued` test runs, utilizing atomic `SELECT ... FOR UPDATE SKIP LOCKED` transactions to ensure exactly-once claiming.
  * **Lease Management & Heartbeats**: Maintains an active lease with periodic database heartbeats (`last_heartbeat_at`, `lease_expires_at`). Detects orphaned runs on startup.
  * **k6 Script Synthesis**: Generates self-contained, deterministic k6 JavaScript scripts dynamically from immutable run manifests.
  * **Safe Process Execution**: Spawns `k6` as an unprivileged child process without a shell (`child_process.spawn(['k6', 'run', ...])`), passing proxy parameters and isolated temporary working directories.
  * **Metric Ingestion & Aggregation**: Reads streaming stdout/JSON metrics emitted by k6, calculates windowed percentiles (p50, p95, p99), error rates, throughput, and persists aggregated buckets to PostgreSQL.
  * **Active Circuit Breaker & Cancellation**: Responds to operator abort requests or metric tripwires by sending `SIGINT` (graceful stop) followed by a bounded grace period before issuing `SIGKILL`.
  * **State Finalization**: Records the terminal run outcome (`completed`, `failed`, `aborted`, `interrupted`), writes structured summaries, releases leases, and cleans up temporary execution artifacts.

### 2.4 Egress Proxy (`services/egress`)
* **Technology**: Squid Forward Proxy (Alpine Linux).
* **Role**:
  * Sits directly between the Worker execution environment and external networks.
  * Worker environment variables `HTTP_PROXY`, `HTTPS_PROXY`, and `ALL_PROXY` are strictly bound to this gateway.
  * **Dynamic ACL Whitelisting**: Dynamically or statically enforces outbound HTTP/HTTPS access only to hostnames with active, verified status in LoadSentry.
  * **Prohibited Address Denials**: Hard network denial for loopback (`127.0.0.0/8`), private IPv4 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), IPv6 link-local (`fe80::/10`), IPv6 unique-local (`fc00::/7`), and cloud metadata IP (`169.254.169.254`).
  * **Redirect Containment**: Prevents redirects from escaping approved destination hostnames or hopping to forbidden private ports.

### 2.5 Test Fixture (`services/fixture`)
* **Technology**: Fastify / Node.js 22.
* **Role**:
  * Development and testing destination providing predictable, deterministic HTTP responses.
  * **Endpoints**:
    * `GET /health`: Instant `200 OK` health status.
    * `GET /fast`: Ultra-low latency responses (<2ms) for baseline calibration.
    * `GET /delay?ms=N`: Artificial configurable response latency.
    * `GET /status?code=N`: Returns deterministic status codes (e.g., 200, 400, 429, 500, 503).
    * `GET /payload?bytes=N`: Returns generated payloads of precise size.
* **Environment Restriction**: Exists only in development/test Docker profiles; physically absent and unroutable in production deployments.

### 2.6 PostgreSQL Database
* **Technology**: PostgreSQL 16 with Drizzle ORM migrations.
* **Role**:
  * Authoritative data store for system state, user credentials, targets, verification tokens, profiles, runs, metrics, findings, and audit logs.
  * Durable job queue utilizing row-level locks and transactional state transitions, eliminating external broker dependencies (like Redis or RabbitMQ) for the MVP.

---

## 3. Data Flow & Execution Lifecycle

The lifecycle of a load test transitions through several distinct phases:

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Operator (Browser)
    participant API as Controller (apps/api)
    participant DB as PostgreSQL 16
    participant Worker as Worker Service
    participant Proxy as Egress Proxy (Squid)
    participant Target as Target Host

    %% Registration & Verification
    Admin->>API: 1. Register target (POST /api/v1/targets)
    API->>DB: Store target (status: unverified)
    Admin->>API: 2. Request DNS challenge (POST /api/v1/targets/:id/verify/challenge)
    API->>DB: Store challenge token & record_name
    Admin->>API: 3. Trigger verification check (POST /api/v1/targets/:id/verify/check)
    API->>API: Perform DNS TXT lookup
    API->>DB: Update target status -> verified

    %% Launch
    Admin->>API: 4. Preview test profile (POST /api/v1/runs/preview)
    API-->>Admin: Return planned budget & duration calculations
    Admin->>API: 5. Launch test (POST /api/v1/runs)
    API->>DB: Check global single-active-run lock
    API->>DB: Insert test_run (state: queued, immutable config)
    API-->>Admin: Run created (run_id)

    %% Worker Execution
    Worker->>DB: 6. Poll & claim queued run (SELECT FOR UPDATE SKIP LOCKED)
    DB-->>Worker: Run leased to worker_id (state: starting)
    Worker->>Worker: Synthesize k6 script & configure egress
    Worker->>Worker: Spawn unprivileged k6 child process (state: running)
    
    %% Load Generation & Streaming
    loop Test Execution (Duration t)
        Worker->>DB: Update worker heartbeat (lease extension)
        Worker->>Proxy: k6 HTTP GET request via HTTP_PROXY
        Proxy->>Target: Forward GET request (whitelist verified)
        Target-->>Proxy: Response
        Proxy-->>Worker: Response to k6
        Worker->>Worker: Parse k6 JSON metric stream & aggregate
        Worker->>DB: Insert batch to run_metrics (every 1s)
        Admin->>API: SSE Stream (/api/v1/runs/:id/metrics)
        API->>DB: Read latest metric buckets
        API-->>Admin: Push metric chunk to charts
        Worker->>Worker: Evaluate circuit breakers (5xx rate, latency)
    end

    %% Finalization
    Worker->>Worker: k6 process terminates cleanly / stop signaled
    Worker->>DB: Persist final summary, findings, state: completed/aborted
    Worker->>DB: Release worker lease
    Admin->>API: View report (GET /api/v1/runs/:id/report)
    API->>DB: Query run metadata & aggregates
    API-->>Admin: Render full report (HTML, JSON, CSV)
```

---

## 4. Run State Machine

LoadSentry implements a formal, unidirectional state machine. Every run is created in a deterministic state, advances sequentially, and resolves to an immutable terminal state.

```mermaid
stateDiagram-v2
    [*] --> Draft : User drafts configuration
    Draft --> Validated : Configuration ceilings verified
    Validated --> Queued : Dispatched to job queue
    Queued --> Starting : Transactionally claimed by worker
    Starting --> Running : k6 child process spawned
    
    Running --> Stopping : Circuit breaker triggered OR manual stop requested
    Stopping --> Aborted : Process gracefully terminated & flushed
    
    Running --> Completed : Planned duration elapsed successfully
    Running --> Failed : Unrecoverable engine error or setup crash
    
    Queued --> Interrupted : Worker restart recovery / lease expired
    Starting --> Interrupted : Worker crashed before launch
    Running --> Interrupted : Worker process died unexpectedly
    Stopping --> Interrupted : Graceful stop deadline exceeded / unrecoverable
    
    Completed --> [*]
    Aborted --> [*]
    Failed --> [*]
    Interrupted --> [*]
```

### State Definitions & Permitted Transitions

| Source State | Destination State | Trigger / Condition |
| :--- | :--- | :--- |
| `draft` | `validated` | Validation engine confirms rate, duration, VU caps, and request budget. |
| `validated` | `queued` | Admin executes test launch; run record persisted with immutable effective config. |
| `queued` | `starting` | Worker executes transactional claim, acquires lease, generates k6 script. |
| `starting` | `running` | k6 process spawned and begins emitting stdout metric events. |
| `running` | `completed` | Test reaches planned duration without tripping safety breakers; exit code 0. |
| `running` | `stopping` | Operator clicks "Stop", API receives emergency stop, or circuit-breaker trips. |
| `stopping` | `aborted` | Worker signals `SIGINT`/`SIGKILL` to k6, captures partial metrics, flushes DB state. |
| `running` | `failed` | Engine error (e.g., k6 syntax error, unresolvable runtime fault). |
| *Active State* | `interrupted` | Worker crash reconciliation finds unheartbeated active runs after lease expiry. |

> [!IMPORTANT]
> **Safety Invariant**: A run stopped by a circuit breaker or manual cancellation is **always** marked `aborted`, never `completed`. A run that experiences crash recovery is marked `interrupted`. Only runs that complete their full planned schedule without safety violations may receive `completed`.

---

## 5. Network Architecture & Isolation Topology

LoadSentry isolates each service onto distinct Docker bridge networks to restrict connectivity strictly to what is required.

```mermaid
flowchart LR
    subgraph Host["Host Machine"]
        subgraph NetPublic["docker-net: loadsentry-public"]
            ReverseProxy["Nginx / Traefik\n(Optional Host Edge)"]
            APIService["API / Dashboard\n(:3000)"]
        end

        subgraph NetBackend["docker-net: loadsentry-backend (Internal)"]
            APIServiceBackend["API / Controller"]
            PostgresService["PostgreSQL 16\n(:5432)"]
            WorkerService["Worker Service"]
        end

        subgraph NetIsolated["docker-net: loadsentry-egress (Restricted)"]
            WorkerEgress["Worker Service"]
            SquidProxy["Squid Egress Proxy\n(:3128)"]
        end

        subgraph NetDev["docker-net: loadsentry-dev (Dev Only)"]
            SquidDev["Squid Egress Proxy"]
            FixtureApp["Fixture Server\n(:4000)"]
        end
    end

    ReverseProxy --> APIService
    APIServiceBackend --> PostgresService
    WorkerService --> PostgresService
    WorkerEgress --> SquidProxy
    SquidDev -.-> FixtureApp
    SquidProxy -->|"Authorized Internet Access"| TargetHost["Target Host"]
```

### Docker Network Topologies
1. **`loadsentry-public`**:
   * Exposes only Fastify port `3000` (which serves both the API and dashboard static assets).
   * In production, this binds to `127.0.0.1:3000` behind a TLS reverse proxy (Nginx, Caddy).
2. **`loadsentry-backend`**:
   * Non-routable internal bridge network.
   * Connects API, Worker, and PostgreSQL. PostgreSQL does not publish port 5432 to the host.
3. **`loadsentry-egress`**:
   * The Worker container has no direct default internet route.
   * All outbound TCP traffic is routed exclusively through Squid on port 3128.
4. **`loadsentry-dev`**:
   * Isolated development bridge connecting Squid to the Fixture service.
   * Completely disabled in production Docker Compose manifests (`docker-compose.prod.yml`).

---

## 6. Security Boundaries & Defense-in-Depth

LoadSentry establishes defense-in-depth across five explicit security boundaries:

```mermaid
flowchart TD
    subgraph B1["Boundary 1: Operator Authentication & Input Sanitization"]
        B1_1["Argon2id password hashing"]
        B1_2["HTTP-only SameSite=Lax cookies"]
        B1_3["Zod strict schema validation on all API inputs"]
        B1_4["Login rate limiting & session expiration"]
    end

    subgraph B2["Boundary 2: Target Verification & Host Scope Authorization"]
        B2_1["Cryptographic DNS TXT verification challenge"]
        B2_2["30-minute challenge token expiration"]
        B2_3["Rejection of RFC1918 / Loopback / Link-Local / Cloud Metadata IPs"]
        B2_4["Normalized origin pinning (scheme, host, port)"]
    end

    subgraph B3["Boundary 3: Server-Side Workload Budget Enforcement"]
        B3_1["Hard ceilings: Rate <= 5 rps, Duration <= 180s, VUs <= 10"]
        B3_2["Total planned requests <= 1,000 budget cap"]
        B3_3["Atomic single-active-run lock in PostgreSQL"]
        B3_4["Re-validation of limits at execution time by Worker"]
    end

    subgraph B4["Boundary 4: Execution Process Isolation"]
        B4_1["Unprivileged worker process execution"]
        B4_2["k6 spawned via execFile/spawn array arguments (no shell injection)"]
        B4_3["Isolated per-run artifact directories"]
        B4_4["Bounded file writing with strict size ceilings"]
    end

    subgraph B5["Boundary 5: Network Egress & Target Traffic Control"]
        B5_1["Mandatory Squid forward proxy gateway"]
        B5_2["Strict verified hostname ACLs"]
        B5_3["No automatic redirect following to unapproved origins"]
        B5_4["Prohibition of private subnet access from load generator"]
    end

    B1 --> B2 --> B3 --> B4 --> B5
```

1. **API / Controller Boundary**:
   * Strict validation via Zod schemas for all request payloads.
   * Rejects malformed schemes, credentials in URLs, and non-GET test actions.
   * Challenge tokens are hashed before storage in PostgreSQL (`token_hash`), preventing token harvesting in case of read-only DB compromise.
2. **Database Access Boundary**:
   * API and Worker connect using distinct credentials where configured.
   * Worker accesses test runs transactionally and writes to `run_metrics` and `run_findings`.
   * No direct client connection to PostgreSQL.
3. **Worker & Load Engine Boundary**:
   * Worker runs under an unprivileged user ID (`node` / UID 1000).
   * k6 is executed as an isolated binary with explicit argument arrays, preventing shell injection vulnerabilities.
   * Dynamic k6 scripts use template-escaped target parameters.
   * Response bodies from targets are discarded by default (`discardResponseBodies: true` in k6) to avoid memory starvation, disk filling, or sensitive data leakage.
4. **Egress Gateway Boundary**:
   * Squid enforces whitelist ACLs containing solely verified target domains.
   * DNS rebinding attacks are mitigated by validating resolved IPs prior to proxy dispatch.
   * Cross-origin HTTP redirects (301/302) are rejected by k6 configuration, ensuring tests never jump to unauthorized domains.
5. **Report & Output Sanitization Boundary**:
   * Output CSV exports sanitize spreadsheet formula injection triggers (`=`, `+`, `-`, `@`).
   * HTML report rendering utilizes strict contextual escaping to eliminate Cross-Site Scripting (XSS).
   * Artifact directories use validated UUID filenames to prevent path traversal (`../`).
