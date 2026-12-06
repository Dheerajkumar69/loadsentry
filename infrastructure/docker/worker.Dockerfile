# ─── Stage 1: k6 binary source ──────────────────────────────────────────────
FROM grafana/k6:latest AS k6-source

# ─── Stage 2: base (manifests only, for layer caching) ──────────────────────
FROM node:22-alpine AS base
RUN npm install -g pnpm@9.15.0
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY packages/shared-schemas/package.json ./packages/shared-schemas/
COPY packages/safety-policy/package.json ./packages/safety-policy/
COPY services/worker/package.json ./services/worker/

# ─── Stage 3: install all deps ──────────────────────────────────────────────
FROM base AS deps
RUN pnpm install --frozen-lockfile

# ─── Stage 4: build ──────────────────────────────────────────────────────────
FROM deps AS builder
COPY . .
RUN pnpm --filter @loadsentry/shared-schemas build && \
    pnpm --filter @loadsentry/safety-policy build && \
    pnpm --filter @loadsentry/worker build

# ─── Stage 5: production runner ──────────────────────────────────────────────
FROM node:22-alpine AS runner
RUN npm install -g pnpm@9.15.0 && \
    apk add --no-cache ca-certificates
WORKDIR /app

# Copy k6 binary from official image
COPY --from=k6-source /usr/bin/k6 /usr/local/bin/k6

# Copy manifests for prod install
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY packages/shared-schemas/package.json ./packages/shared-schemas/
COPY packages/safety-policy/package.json ./packages/safety-policy/
COPY services/worker/package.json ./services/worker/

# Install production dependencies only
RUN pnpm install --frozen-lockfile --prod

# Copy compiled output from builder
COPY --from=builder /app/packages/shared-schemas/dist ./packages/shared-schemas/dist
COPY --from=builder /app/packages/safety-policy/dist ./packages/safety-policy/dist
COPY --from=builder /app/services/worker/dist ./services/worker/dist

# Create artifacts directory with appropriate permissions
RUN mkdir -p /tmp/loadsentry-artifacts && chown -R node:node /tmp/loadsentry-artifacts

# Drop to non-root user
USER node

ENV NODE_ENV=production
ENV ARTIFACTS_DIR=/tmp/loadsentry-artifacts
ENV K6_BINARY_PATH=/usr/local/bin/k6

WORKDIR /app/services/worker
CMD ["node", "dist/main.js"]
