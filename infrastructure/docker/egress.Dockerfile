# ─── Stage 1: base ───────────────────────────────────────────────────────────
FROM node:22-alpine AS base
RUN npm install -g pnpm@9.15.0
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY packages/safety-policy/package.json ./packages/safety-policy/
COPY services/egress/package.json ./services/egress/

# ─── Stage 2: deps ───────────────────────────────────────────────────────────
FROM base AS deps
RUN pnpm install --frozen-lockfile

# ─── Stage 3: builder ────────────────────────────────────────────────────────
FROM deps AS builder
COPY . .
RUN pnpm --filter @loadsentry/safety-policy build && \
    pnpm --filter @loadsentry/egress build

# ─── Stage 4: runner ─────────────────────────────────────────────────────────
FROM node:22-alpine AS runner
RUN npm install -g pnpm@9.15.0
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY packages/safety-policy/package.json ./packages/safety-policy/
COPY services/egress/package.json ./services/egress/

RUN pnpm install --frozen-lockfile --prod

COPY --from=builder /app/packages/safety-policy/dist ./packages/safety-policy/dist
COPY --from=builder /app/services/egress/dist ./services/egress/dist

USER node

EXPOSE 8080

WORKDIR /app/services/egress
CMD ["node", "dist/server.js"]
