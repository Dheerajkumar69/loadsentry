# ─── Stage 1: base (manifests only, for layer caching) ──────────────────────
FROM node:22-alpine AS base
RUN npm install -g pnpm@9.15.0
WORKDIR /app

# Copy manifests first — changes here invalidate the install cache
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY apps/api/package.json ./apps/api/
COPY packages/shared-schemas/package.json ./packages/shared-schemas/
COPY packages/safety-policy/package.json ./packages/safety-policy/

# ─── Stage 2: install all deps (dev + prod) ──────────────────────────────────
FROM base AS deps
RUN pnpm install --frozen-lockfile

# ─── Stage 3: build ──────────────────────────────────────────────────────────
FROM deps AS builder
# Copy full source (node_modules already in place from deps stage)
COPY . .
# Build shared packages first, then the api
RUN pnpm --filter @loadsentry/shared-schemas build && \
    pnpm --filter @loadsentry/safety-policy build && \
    pnpm --filter @loadsentry/api build

# ─── Stage 4: production runner ──────────────────────────────────────────────
FROM node:22-alpine AS runner
RUN npm install -g pnpm@9.15.0
WORKDIR /app

# Copy manifests for prod install
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY apps/api/package.json ./apps/api/
COPY packages/shared-schemas/package.json ./packages/shared-schemas/
COPY packages/safety-policy/package.json ./packages/safety-policy/

# Install production dependencies only
RUN pnpm install --frozen-lockfile --prod

# Copy compiled output from builder
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/packages/shared-schemas/dist ./packages/shared-schemas/dist
COPY --from=builder /app/packages/safety-policy/dist ./packages/safety-policy/dist

# Copy drizzle migration files (needed at runtime for db:migrate)
COPY apps/api/drizzle ./apps/api/drizzle

# Drop to non-root user
USER node

EXPOSE 3000

WORKDIR /app/apps/api
CMD ["node", "dist/server.js"]
