# syntax=docker/dockerfile:1

# =============================================================================
# Afiliaciones IIMP - reproducible production artifact
#
# Strategy: Next.js `output: "standalone"` + system Chromium from Alpine.
# Prisma uses the musl OpenSSL 3 target. No migrations or seeds run at runtime.
# =============================================================================

# -----------------------------------------------------------------------------
# Stage: deps - dependency install and Prisma build tooling.
# -----------------------------------------------------------------------------
FROM node:22-alpine AS deps
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1
ENV PUPPETEER_SKIP_DOWNLOAD=true

RUN apk add --no-cache ca-certificates

COPY package.json package-lock.json ./
RUN npm ci

# -----------------------------------------------------------------------------
# Stage: builder - generate Prisma Client, then compile Next.js standalone.
# Build-only placeholder env is required by config modules that validate at
# import time; it never reaches the runner stage and contains no real secrets.
# -----------------------------------------------------------------------------
FROM node:22-alpine AS builder
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build"

ARG NEXT_PUBLIC_APP_URL="http://localhost:3000"
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL

RUN apk add --no-cache openssl

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN npx prisma generate

RUN AUTH_SECRET="build-only-placeholder-not-a-real-secret" \
    JWT_SECRET="build-only-placeholder-not-a-real-secret" \
    PAYMENT_AUTH_SECRET="build-only-placeholder-not-a-real-secret-32" \
    npm run build

# -----------------------------------------------------------------------------
# Stage: migration - one-shot Prisma migrations.
# -----------------------------------------------------------------------------
FROM node:22-alpine AS migration
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

ARG PRISMA_VERSION=6.19.3

RUN apk add --no-cache openssl ca-certificates

RUN npm install --global prisma@${PRISMA_VERSION} \
    && npm cache clean --force

RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

COPY prisma ./prisma

RUN addgroup -S -g 1001 nodejs \
    && adduser -S -u 1001 -G nodejs -h /home/nextjs nextjs

USER nextjs

CMD ["prisma", "migrate", "deploy", "--schema", "prisma/schema.prisma"]

# -----------------------------------------------------------------------------
# Stage: sync-alerts - one-shot operational alerts synchronization.
# -----------------------------------------------------------------------------
FROM node:22-alpine AS sync-alerts
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN apk add --no-cache openssl ca-certificates

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/lib ./lib
COPY --from=builder /app/modules ./modules
COPY --from=builder /app/scripts ./scripts

CMD ["./node_modules/.bin/tsx", "scripts/synchronize-alerts.ts"]

# -----------------------------------------------------------------------------
# Stage: wallet-sync - one-shot processing of the persistent Wallet outbox.
# -----------------------------------------------------------------------------
FROM node:22-alpine AS wallet-sync
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN apk add --no-cache openssl ca-certificates \
    && apk upgrade --no-cache

# npm/npx are build-time only; the worker invokes tsx directly.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/lib ./lib
COPY --from=builder /app/modules ./modules
COPY --from=builder /app/scripts ./scripts

CMD ["./node_modules/.bin/tsx", "scripts/process-card-wallet-jobs.ts"]

# -----------------------------------------------------------------------------
# Stage: runner - minimal non-root runtime with stable Alpine Chromium.
# -----------------------------------------------------------------------------
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

RUN apk add --no-cache \
      ca-certificates \
      openssl \
      tini \
      chromium \
      fontconfig \
      ttf-liberation \
    && apk upgrade --no-cache

# npm/npx are build-time only; removing them eliminates npm CLI advisories from runtime.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

RUN addgroup -S -g 1001 nodejs \
    && adduser -S -u 1001 -G nodejs -h /home/nextjs nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health/live').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/sbin/tini", "--"]

CMD ["node", "server.js"]

