# ─── Stage 1: base ───────────────────────────────────────────────────────────
FROM node:22-alpine AS base
RUN npm install -g pnpm@9.15.0
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY services/fixture/package.json ./services/fixture/

# ─── Stage 2: deps ───────────────────────────────────────────────────────────
FROM base AS deps
RUN pnpm install --frozen-lockfile

# ─── Stage 3: builder ────────────────────────────────────────────────────────
FROM deps AS builder
COPY . .
RUN pnpm --filter @loadsentry/fixture build

# ─── Stage 4: runner ─────────────────────────────────────────────────────────
FROM node:22-alpine AS runner
RUN npm install -g pnpm@9.15.0
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY services/fixture/package.json ./services/fixture/

RUN pnpm install --frozen-lockfile --prod

COPY --from=builder /app/services/fixture/dist ./services/fixture/dist

USER node

EXPOSE 4000

WORKDIR /app/services/fixture
CMD ["node", "dist/server.js"]
