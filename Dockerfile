# syntax=docker/dockerfile:1

# Toolchain versions mirror CI (.github/workflows/ci.yml): Bun installs the
# dependencies and runs the scripts, Node executes them — as the validate job
# does. Bump these together with the CI pins.
ARG NODE_VERSION=24.19.0
ARG BUN_VERSION=1.4.3

# ---- deps: every dependency, from the frozen lockfile ----------------------
FROM node:${NODE_VERSION}-bookworm-slim AS deps
ARG BUN_VERSION
RUN npm install --global bun@${BUN_VERSION}
WORKDIR /app
# Manifests and patches only, so this layer is reused until they change.
# patches/ must be present: package.json's patchedDependencies applies it
# during install, and a frozen install fails without it.
COPY package.json bun.lock ./
COPY patches ./patches
# Cache mounts persist across local builds and never land in a layer.
# --ignore-scripts: the root `prepare` installs lefthook git hooks, which needs
# git and a .git directory that the image has neither of nor any use for. No
# dependency's install script is needed here either (core-js banner, esbuild
# binary check, lefthook, eslint resolver).
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --ignore-scripts

# ---- migrate: drizzle-kit and the migrations, no app build -----------------
# `drizzle-kit migrate` needs only its config and the SQL under drizzle/, so
# this stage rebuilds when those change and never runs `next build`.
FROM deps AS migrate
COPY drizzle.config.ts ./
COPY drizzle ./drizzle
CMD ["bun", "run", "db:migrate"]

# ---- builder: compile the standalone server --------------------------------
FROM deps AS builder
COPY . .
# next.config.ts validates production env at import, and no secrets exist at
# build time — they are supplied to the running container only.
ENV NEXT_TELEMETRY_DISABLED=1 \
    SKIP_ENV_VALIDATION=1 \
    NEXT_OUTPUT_STANDALONE=1
RUN --mount=type=cache,target=/app/.next/cache \
    bun run build

# ---- runner: only the traced server, as an unprivileged user ---------------
FROM node:${NODE_VERSION}-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
# The standalone bundle carries the node_modules it traced. Static assets and
# public/ are not part of it and are copied alongside.
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
USER node
EXPOSE 3000
# /api/health checks the database and answers 503 when it is unreachable.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
