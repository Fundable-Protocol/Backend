# syntax=docker/dockerfile:1.7

# ---------------------------------------------------------------------------
# Stage 1: base — shared Bun toolchain
# ---------------------------------------------------------------------------
FROM oven/bun:1.3.8-alpine AS base

WORKDIR /app

# ---------------------------------------------------------------------------
# Stage 2: deps — install all dependencies (API + indexer workspaces)
# ---------------------------------------------------------------------------
FROM base AS deps

# Copy manifests first so dependency layers are cached independently of source
COPY package.json bun.lock* bunfig.toml* ./
COPY indexer/package.json ./indexer/package.json

# Install with a frozen lockfile when available; fall back to a regular install
RUN if [ -f bun.lock ] || [ -f bun.lockb ]; then \
      bun install --frozen-lockfile; \
    else \
      bun install; \
    fi

# ---------------------------------------------------------------------------
# Stage 3: build — compile the API (dist/) and indexer packages
# ---------------------------------------------------------------------------
FROM base AS build

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/indexer/node_modules ./indexer/node_modules

COPY package.json bun.lock* bunfig.toml* tsconfig*.json ./
COPY src ./src
COPY indexer ./indexer

# Build the Express API into dist/
RUN bun run build

# Build the indexer workspace packages (if a build script is defined)
RUN if [ -f indexer/package.json ] && grep -q '"build"' indexer/package.json; then \
      cd indexer && bun run build; \
    fi

# ---------------------------------------------------------------------------
# Stage 4: prod-deps — production-only dependencies for the runtime image
# ---------------------------------------------------------------------------
FROM base AS prod-deps

COPY package.json bun.lock* bunfig.toml* ./
COPY indexer/package.json ./indexer/package.json

RUN if [ -f bun.lock ] || [ -f bun.lockb ]; then \
      bun install --frozen-lockfile --production; \
    else \
      bun install --production; \
    fi

# ---------------------------------------------------------------------------
# Stage 5: runtime — lean Node 22 image running as a non-root user
# ---------------------------------------------------------------------------
FROM node:22-alpine AS runtime

ENV NODE_ENV=production \
    PORT=3000 \
    INDEXER_PORT=3001

# Create an unprivileged user/group
RUN addgroup -S app && adduser -S -G app app

WORKDIR /app

# Production dependencies
COPY --from=prod-deps --chown=app:app /app/node_modules ./node_modules
COPY --from=prod-deps --chown=app:app /app/indexer/node_modules ./indexer/node_modules

# Built API artifacts and manifests
COPY --from=build --chown=app:app /app/dist ./dist
COPY --from=build --chown=app:app /app/package.json ./package.json

# Indexer workspace (source + built output)
COPY --from=build --chown=app:app /app/indexer ./indexer

USER app

# API (3000) and indexer worker (3001) ports
EXPOSE 3000 3001

# Default command runs the compiled API; override for indexer workers
CMD ["node", "dist/index.js"]
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>