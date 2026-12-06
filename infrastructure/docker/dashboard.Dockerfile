# ─── Stage 1: base ───────────────────────────────────────────────────────────
FROM node:22-alpine AS base
RUN npm install -g pnpm@9.15.0
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY packages/shared-schemas/package.json ./packages/shared-schemas/
COPY apps/dashboard/package.json ./apps/dashboard/

# ─── Stage 2: deps ───────────────────────────────────────────────────────────
FROM base AS deps
RUN pnpm install --frozen-lockfile

# ─── Stage 3: builder ────────────────────────────────────────────────────────
FROM deps AS builder
COPY . .
RUN pnpm --filter @loadsentry/shared-schemas build && \
    pnpm --filter @loadsentry/dashboard build

# ─── Stage 4: nginx runner ───────────────────────────────────────────────────
FROM nginx:alpine AS runner
COPY --from=builder /app/apps/dashboard/dist /usr/share/nginx/html
COPY infrastructure/docker/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
