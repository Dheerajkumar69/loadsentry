# LoadSentry Security Model

## 1. Overview & Threat Model

LoadSentry is an administrative application designed to generate controlled synthetic HTTP load against external websites. By its nature, a load-testing system possesses the theoretical capability to act as a Denial of Service (DoS) engine or Server-Side Request Forgery (SSRF) proxy if abused or misconfigured.

To neutralize these inherent risks, LoadSentry implements a defense-in-depth security model governed by three fundamental principles:
1. **Strict Ownership Verification**: No non-fixture target may receive traffic without verifiable, cryptographically secured proof of domain ownership.
2. **Server-Side Hard Ceilings**: Workload parameters are strictly capped on the backend at preview, queue, and execution stages. Client inputs are never trusted.
3. **Multi-Layered Network Containment**: Traffic generation processes are physically isolated, unprivileged, and forced through an egress forward proxy that rejects private subnets, unverified origins, and cross-origin redirects.

```mermaid
flowchart TD
    subgraph Threats["Threat Vectors"]
        T1["T1: Unauthorized Load Attacks (DDoS)"]
        T2["T2: SSRF & Internal Network Probing"]
        T3["T3: Host Resource Exhaustion"]
        T4["T4: Shell / Code Injection via Engine"]
        T5["T5: Credential Compromise & Session Theft"]
        T6["T6: Malicious Report Injection (CSV / XSS)"]
    end

    subgraph Mitigations["LoadSentry Security Controls"]
        M1["DNS TXT Challenge Verification + Token Hash"]
        M2["Egress Proxy Whitelisting + IP Blacklisting + No Redirects"]
        M3["Hard Workload Caps (Rate, Duration, VUs, Requests)"]
        M4["Spawn Argument Arrays + Unprivileged Execution + Bounded IO"]
        M5["Argon2id Hashing + HTTP-Only SameSite Cookies + Rate Limiting"]
        M6["HTML Sanitization + Formula Injection Neutralization + Path Sandboxing"]
    end

    T1 --> M1
    T2 --> M2
    T3 --> M3
    T4 --> M4
    T5 --> M5
    T6 --> M6
```

---

## 2. Authentication & Session Management

LoadSentry operates as a single-tenant administrative platform. Access is restricted to an authenticated administrator.

### 2.1 First-Run Administrator Bootstrap
* On initial setup, an administrator account is initialized via a secure setup mechanism (e.g., an environment setup secret `SETUP_SECRET` or an interactive CLI setup command).
* LoadSentry **never ships with default hardcoded credentials**.
* Once the administrator record is established in the database, the setup registration path is permanently disabled.

### 2.2 Password Hashing & Storage
* Passwords are hashed using the state-of-the-art **Argon2id** algorithm:
  * Memory cost: 65,536 KiB (64 MiB)
  * Time cost: 3 iterations
  * Parallelism: 4 threads
* Password hashes are stored in the PostgreSQL `users.password_hash` column. Plaintext passwords are never logged, echoed, or retained in memory longer than the authentication verification lifecycle.

### 2.3 Session Tokens & Cookie Security
* Authenticated sessions are represented by high-entropy, cryptographically secure random session tokens (256-bit entropy generated via Node.js `crypto.randomBytes`).
* Sessions are conveyed exclusively via HTTP headers using `Set-Cookie` with the following attributes:
  * `HttpOnly`: Prevents client-side JavaScript access, completely mitigating cookie theft via Cross-Site Scripting (XSS).
  * `Secure`: Transmitted solely over TLS/HTTPS connections (in non-development environments).
  * `SameSite=Lax`: Defends against Cross-Site Request Forgery (CSRF) for state-changing cross-origin requests.
  * `Path=/`: Scoped to application roots.
* Session lifespans are bounded (e.g., 24-hour absolute expiration, with idle timeout revocation).
* Tokens are never stored in browser `localStorage` or `sessionStorage`.

### 2.4 Login Throttling & Brute-Force Defense
* Fastify rate-limiting middleware throttles failed authentication attempts (e.g., maximum 5 attempts per 15-minute sliding window per IP address).
* Account disablement flags (`disabled_at`) allow instant administrative revocation.

---

## 3. Target Ownership Verification

To ensure LoadSentry cannot be weaponized against arbitrary third-party targets, every target host must undergo explicit cryptographic ownership verification before load testing can be scheduled.

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Operator
    participant API as LoadSentry API
    participant DNS as Authoritative DNS
    participant DB as PostgreSQL

    Admin->>API: 1. Register target (https://example.com)
    API->>DB: Store target (status: unverified)
    Admin->>API: 2. Request verification challenge
    API->>API: Generate random token T (crypto.randomBytes(32))
    API->>API: Compute token_hash = SHA256(T)
    API->>DB: Store record_name (_loadsentry-challenge), token_hash, expires_at (now + 30m)
    API-->>Admin: Display TXT record: _loadsentry-challenge.example.com = T
    Admin->>DNS: Add TXT record in DNS zone
    Admin->>API: 3. Verify challenge
    API->>DNS: Resolve TXT records for _loadsentry-challenge.example.com
    DNS-->>API: Returns TXT record value
    API->>API: Compare SHA256(received) === token_hash
    alt Challenge Matches & Within 30 Min Expiry
        API->>DB: Update target status -> verified, set verified_at
        API-->>Admin: Verification successful
    else Challenge Fails / Expired
        API-->>Admin: Verification failed (error details)
    end
```

### 3.1 Verification Challenge Flow
1. **Hostname Submission**: The operator enters the target URL. The hostname is extracted, normalized to lowercase punycode, and saved.
2. **Challenge Creation**: The API generates a 256-bit cryptographically secure random token.
3. **One-Way Token Hashing**: LoadSentry computes `SHA-256(token)` and stores only the hash (`token_hash`) along with `record_name` (`_loadsentry-challenge.<hostname>`). Even in the event of an unauthorized database dump, unpublished challenge tokens cannot be stolen.
4. **Time-Bounded Challenge**: Verification challenges automatically expire after **30 minutes**. Once expired, a new challenge must be created.
5. **Authoritative Resolution**: During check, LoadSentry queries DNS TXT records. If the resolved TXT record matches the challenge token and has not expired, the target status transitions to `verified`.
6. **No Auto-Execution**: Target verification never initiates an automated load test.

### 3.2 Development Fixture Exception
* The deterministic test fixture (`services/fixture`) may be accessed without DNS verification **only** when LoadSentry is running under explicit `NODE_ENV=development` configuration.
* The fixture bypass is strictly validated against the internal fixture service identifier and cannot be activated simply by supplying `localhost` or `127.0.0.1` as a target URL in production.

---

## 4. URL Scope & Destination Validation

All submitted URLs undergo strict syntactic and semantic validation via Zod schemas and IP resolver checks before storage and prior to test execution.

### 4.1 URL Filtering Rules

| Rule | Enforcement | Rationale |
| :--- | :--- | :--- |
| **Allowed Scheme** | `https:` only in production (`http:` permitted solely for dev fixture). | Prevents unencrypted transit of test traffic and blocks unsupported protocols. |
| **Prohibited Schemes** | Reject `file:`, `ftp:`, `gopher:`, `ws:`, `javascript:`, `data:`. | Blocks SSRF, protocol smuggling, and local file access. |
| **Credentials in URL** | Reject URLs containing `user:pass@host`. | Prevents credential exposure in logs and proxy header confusion. |
| **Port Restrictions** | Default ports 443 (HTTPS) and 80 (HTTP dev); arbitrary non-standard ports rejected unless explicitly whitelisted. | Blocks scanning or attacking non-HTTP internal daemons. |
| **Loopback Addresses** | Reject `127.0.0.0/8`, `::1`, `localhost`. | Eliminates loopback reflection attacks against host applications. |
| **Private Subnets (RFC 1918)** | Reject `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`. | Blocks internal network reconnaissance and lateral load generation. |
| **Link-Local & Multicast** | Reject `169.254.0.0/16`, `224.0.0.0/4`, `fe80::/10`, `ff00::/8`. | Blocks discovery, auto-configuration probes, and multicast flooding. |
| **Cloud Metadata Service** | Explicitly block `169.254.169.254` and `[fd00:ec2::254]`. | Prevents harvesting of AWS/GCP/Azure instance IAM credentials and metadata. |
| **Ambiguous IP Formats** | Reject octal (`0177.0.0.1`), hex (`0x7f.1`), dword integer representations. | Neutralizes IP-address obfuscation bypass techniques. |
| **Domain Normalization** | Strict canonical hostname normalization; `example.com` and `sub.example.com` treated as independent targets. | Possession of `example.com` does not permit targeting unverified subdomains. |

### 4.2 Revalidation at Execution
DNS resolution checks completed during registration are **not** assumed valid for subsequent runs.
Immediately before launching a workload, the worker and egress proxy re-resolve the target domain to verify that the IP address does not resolve to a prohibited private or loopback address (mitigating DNS Rebinding attacks).

---

## 5. Network Egress Enforcement

Network-level containment is the strongest guarantee in the LoadSentry architecture. Even if the application logic suffered a logic error, outbound network traffic is physically trapped and scrutinized at the egress proxy boundary.

```mermaid
flowchart LR
    subgraph WorkerContainer["Worker Container (services/worker)"]
        k6["k6 Load Process"]
        Env["HTTP_PROXY=http://egress:3128\nHTTPS_PROXY=http://egress:3128\nALL_PROXY=http://egress:3128"]
    end

    subgraph EgressProxy["Squid Forward Proxy (services/egress)"]
        ACL{"ACL Engine"}
        Blacklist["Deny: Private IPs / Loopback / Metadata"]
        Whitelist["Allow: Verified Target Hostnames Only"]
    end

    subgraph Outbound["Network Egress"]
        TargetPublic["Verified Public Host (200 OK)"]
        PrivateHost["Internal Server / Prohibited (403 Forbidden)"]
    end

    k6 -->|"Forced via Proxy Environment"| ACL
    ACL --> Blacklist
    Blacklist -->|"Blocked"| PrivateHost
    ACL --> Whitelist
    Whitelist -->|"Permitted"| TargetPublic
```

### 5.1 Squid Forward Proxy Configuration
* The Worker service runs in a Docker network where direct default internet gateway access is revoked.
* All outbound TCP connections generated by the worker and `k6` are directed to the Squid forward proxy via standard environment variables: `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`.
* The proxy enforces strict Access Control Lists (ACLs):
  1. Denies all destinations matching RFC 1918, loopback, and metadata IPs (`169.254.169.254`).
  2. Denies non-HTTP(S) ports (e.g., SSH 22, SMTP 25, Redis 6379).
  3. Permits outbound requests only to destinations matching the verified hostname whitelist.

### 5.2 Redirect Containment
* Load tests must never be tricked into pivoting to unauthorized hosts via HTTP redirects (e.g., 301, 302, 307, 308).
* In k6 script synthesis, automatic redirect following is disabled (`maxRedirects: 0`).
* If a target returns a redirect response, the redirect status and `Location` header are recorded as metric metadata, but the child process **does not follow** the redirect. If a site redirects from `example.com` to `www.example.com`, the operator is informed to register and verify `www.example.com`.

---

## 6. Server-Side Budget & Workload Enforcement

LoadSentry guarantees that load tests cannot exceed conservative physical resource limits. Client-submitted configuration parameters are validated against hard backend caps across three independent phases.

### 6.1 Hard Ceiling Defaults
The following hard limits are enforced by backend environment configuration (`.env`):

| Parameter | MVP Default Value | Hard Maximum Ceiling | Description |
| :--- | :--- | :--- | :--- |
| **Global Concurrent Runs** | 1 | 1 | Exactly one active load test running across the entire system. |
| **Target Concurrent Runs** | 1 | 1 | Exactly one active load test per target. |
| **Request Rate** | 1 req/sec | 5 req/sec | Maximum scheduled iteration arrival rate. |
| **Virtual Users (VUs)** | 2 VUs | 10 VUs | Maximum concurrent execution threads/fibers. |
| **Test Duration** | 30 seconds | 180 seconds (3 min) | Maximum permissible execution duration. |
| **Total Request Budget** | 50 requests | 1,000 requests | Absolute planned iteration ceiling per run. |
| **HTTP Method** | GET | GET | Strictly GET requests for MVP (no POST/PUT/DELETE mutations). |

### 6.2 Pre-Execution Budget Calculation
Before any test is queued, the API computes the total planned request volume ($N_{\text{planned}}$):
* For **Fixed-Rate Workloads**:
  $$N_{\text{planned}} = \text{rate} \times \text{duration}$$
* For **Gradual-Load Workloads**:
  $$N_{\text{planned}} = \sum_{i=1}^{k} \left( \text{rate}_i \times \text{stage\_duration}_i \right)$$

If $N_{\text{planned}} > \text{BUDGET\_MAX}$ (default 1,000), the API immediately rejects the request with HTTP `400 Bad Request`, preventing the run from reaching the queue.

### 6.3 Anti-Concurrency Invariant
To prevent racing clients from launching concurrent tests that would bypass deployment ceilings:
* All run creation queries run within a serializable/read-committed transaction.
* An active-run uniqueness invariant is enforced:
  `SELECT COUNT(*) FROM test_runs WHERE state IN ('queued', 'starting', 'running', 'stopping')`
* If any active run exists, new launches are immediately rejected with HTTP `409 Conflict`.

---

## 7. Worker Process Isolation & k6 Execution Safety

The load-generation worker executes untrusted workload configurations and handles external responses. Worker isolation guarantees that no external response or malicious configuration can compromise the host.

### 7.1 Unprivileged Execution
* Worker containers and child processes execute under a non-root user (`node` / UID 1000).
* Docker containers drop unnecessary Linux capabilities (`cap_drop: ALL`).
* The worker has no access to the Docker socket (`/var/run/docker.sock`).

### 7.2 Shell-Free Command Invocation
* k6 is spawned exclusively using Node.js `child_process.spawn()` with explicit argument arrays:
  ```typescript
  // SECURE: Direct binary execution with discrete arguments
  spawn('/usr/local/bin/k6', ['run', '--out', 'json=/tmp/run-123/metrics.json', scriptPath], {
    shell: false,
    timeout: maxExecutionTimeoutMs,
  });
  ```
* Under no circumstances is `child_process.exec()` or shell expansion (`sh -c`) invoked. This eliminates all forms of command and shell metacharacter injection.

### 7.3 Ephemeral File Sandboxing
* Each test run generates a temporary execution directory isolated by UUID:
  `/tmp/loadsentry/runs/<run_id>/`
* Target paths are normalized and validated to prevent directory traversal (`../`).
* Disk output generated by k6 is capped; metric log files are monitored and pruned.
* On run completion or abort, temporary script files and raw JSON logs are cleaned up or archived to bounded storage.

### 7.4 Response Body Discard Policy
* In performance testing, capturing multi-megabyte response bodies under high throughput can quickly induce memory starvation or disk exhaustion.
* Furthermore, external response bodies could contain sensitive customer data or malicious payloads.
* **k6 Configuration**:
  ```javascript
  export const options = {
    discardResponseBodies: true,
  };
  ```
* Response bodies are discarded in memory at the network socket layer. LoadSentry only records status codes, response headers of interest (content-length), and precise byte-count metrics.

---

## 8. Secret Protection & Privacy

LoadSentry implements strict credential hygiene:
* **No Secret Logging**: Structured JSON loggers (Pino) employ field redaction keys for passwords, session cookies, `Authorization` headers, and verification challenge tokens.
* **Challenge Token Hashing**: Verification challenge tokens are stored hashed (`token_hash`) using SHA-256.
* **Target Credentials**: Authentication credentials for targets (such as Basic Auth or Bearer tokens) are excluded from MVP scope, eliminating target credential compromise risks.
* **Sensitive Query Strings**: URL query parameters can be masked or excluded from metric aggregates to prevent leaking sensitive tracking identifiers.

---

## 9. Web Application Security Controls

### 9.1 CSRF (Cross-Site Request Forgery)
* All state-changing API mutations (`POST`, `PUT`, `DELETE`) require the `application/json` Content-Type header.
* Session cookies use `SameSite=Lax` (and `SameSite=Strict` where appropriate), which blocks third-party sites from initiating authenticated mutating requests.
* Fastify CORS middleware restricts cross-origin resource sharing strictly to configured origins.

### 9.2 Report Export Sanitization
Reports can be exported in HTML, JSON, and CSV formats. These exports are protected against injection vulnerabilities:
* **HTML Report Escaping**: All dynamic strings (target name, URL, stop reason, failure messages) are HTML-escaped using contextual escaping to prevent stored XSS.
* **CSV Formula Injection (CSV Injection / Formula Injection)**:
  * Spreadsheet software (Excel, LibreOffice, Google Sheets) treats cells starting with `=`, `+`, `-`, or `@` as executable formulas.
  * LoadSentry sanitizes all CSV exported cells: any string starting with an active formula character is prefixed with an apostrophe (`'`) or neutral space, neutralizing formula execution.
* **Path Traversal in Export**: Report downloads only accept validated UUID parameters (`/api/v1/runs/:id/export?format=csv`). Direct file paths are never accepted from user input.

---

## 10. Security Compliance Matrix

| Security Domain | Mitigation Strategy | Implemented Component |
| :--- | :--- | :--- |
| **Authentication** | Argon2id + HTTP-only cookies + Login rate limiting | `apps/api` |
| **Authorization** | Strict route guards on all endpoints + session verification | `apps/api` |
| **Domain Ownership** | 30-min DNS TXT challenge + SHA-256 token hashing | `apps/api` + DNS |
| **SSRF Prevention** | Protocol restriction + IP blacklist + Squid egress gateway | `apps/api` + `services/egress` |
| **DDoS Prevention** | 5 RPS ceiling + 180s duration cap + 1,000 request budget | `apps/api` + `services/worker` |
| **Race Conditions** | PostgreSQL serializable / row-locked single-active-run lock | `apps/api` + `apps/api/src/db` |
| **Command Injection**| `child_process.spawn(..., { shell: false })` with argument arrays | `services/worker` |
| **Resource Abuse** | Discarded response bodies + isolated ephemeral temp dirs | `services/worker` |
| **Data Leakage** | Structured log redaction + hashed tokens + no body storage | All services |
| **Client Injection** | Contextual HTML escaping + CSV formula character neutralization | `apps/api` |
