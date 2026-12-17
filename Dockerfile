# syntax=docker/dockerfile:1.7

FROM node:24-bookworm-slim AS builder

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
  g++ \
  make \
  python3 \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@12.26.0 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY packages/form-driver/package.json packages/form-driver/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json

RUN pnpm install --frozen-lockfile

COPY packages/shared packages/shared
COPY packages/form-driver packages/form-driver
COPY apps/server apps/server
COPY apps/web apps/web

RUN pnpm --filter @nightswatch/shared run build \
  && pnpm --filter @nightswatch/form-driver run build \
  && pnpm --filter @nightswatch/web run build \
  && pnpm --filter @nightswatch/server run build \
  && pnpm prune --prod \
  && mkdir -p packages/shared/node_modules packages/form-driver/node_modules apps/server/node_modules apps/server/drizzle

FROM node:24-bookworm-slim AS runtime

ARG TARGETARCH
ARG PLAYWRIGHT_VERSION=1.66.0
ARG TECTONIC_VERSION=0.17.0

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
  ca-certificates \
  curl \
  fontconfig \
  libfontconfig1 \
  libfreetype6 \
  libgraphite2-3 \
  libharfbuzz0b \
  libicu72 \
  libssl3 \
  tar \
  xz-utils \
  && rm -rf /var/lib/apt/lists/*

# The Submit Runner drives installed Google Chrome, which ships for linux/amd64 only.
RUN arch="${TARGETARCH:-$(dpkg --print-architecture)}"; \
  if [ "${arch}" = "amd64" ]; then \
    npx --yes "playwright@${PLAYWRIGHT_VERSION}" install --with-deps chrome \
    && rm -rf /var/lib/apt/lists/* /root/.npm; \
  else \
    echo "Skipping Google Chrome on ${arch}: the Submit Runner is unavailable on this image"; \
  fi

RUN set -eux; \
  arch="${TARGETARCH:-$(dpkg --print-architecture)}"; \
  case "${arch}" in \
    amd64) target="x86_64-unknown-linux-musl" ;; \
    arm64) target="aarch64-unknown-linux-musl" ;; \
    *) echo "Unsupported TARGETARCH: ${arch}" >&2; exit 1 ;; \
  esac; \
  url="https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${TECTONIC_VERSION}/tectonic-${TECTONIC_VERSION}-${target}.tar.gz"; \
  curl -fsSL "${url}" | tar -xz -C /usr/local/bin tectonic; \
  chmod 755 /usr/local/bin/tectonic; \
  tectonic --version

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=builder --chown=node:node /app/packages/form-driver/package.json ./packages/form-driver/package.json
COPY --from=builder --chown=node:node /app/packages/form-driver/dist ./packages/form-driver/dist
COPY --from=builder --chown=node:node /app/packages/form-driver/node_modules ./packages/form-driver/node_modules
COPY --from=builder --chown=node:node /app/apps/server/package.json ./apps/server/package.json
COPY --from=builder --chown=node:node /app/apps/server/dist ./apps/server/dist
COPY --from=builder --chown=node:node /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=builder --chown=node:node /app/apps/server/assets ./apps/server/assets
COPY --from=builder --chown=node:node /app/apps/server/drizzle ./apps/server/drizzle
COPY --from=builder --chown=node:node /app/apps/server/boards-snapshot.json ./apps/server/boards-snapshot.json
COPY --from=builder --chown=node:node /app/apps/web/dist ./apps/web/dist

RUN mkdir -p /data /data/bin /data/config /data/share /data/cache \
  && chown -R node:node /data

USER node

ENV PATH="/data/bin:${PATH}" \
  NIGHTSWATCH_DATA_DIR="/data" \
  NIGHTSWATCH_HOST="0.0.0.0" \
  NIGHTSWATCH_PORT="3000" \
  NIGHTSWATCH_AUTH_MODE="token" \
  NIGHTSWATCH_WEB_DIST="/app/apps/web/dist" \
  XDG_CONFIG_HOME="/data/config" \
  XDG_DATA_HOME="/data/share" \
  XDG_CACHE_HOME="/data/cache"

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/server/dist/index.js"]
