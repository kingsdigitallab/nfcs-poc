# ── Stage 1: build React app ──────────────────────────────────────────────────
# Node 20 is EOL and gets no fix for the Oct 2026 security release (Brotli RCE,
# TLS/DNS). Stay on Debian *bookworm*: the Chromium apt package list below uses
# pre-t64 names that a trixie-based `24-slim` would break.
FROM node:24-bookworm-slim AS builder

# Inject API key at build time — never stored in source control
ARG VITE_KCL_API_KEY
ENV VITE_KCL_API_KEY=$VITE_KCL_API_KEY

ARG VITE_EUROPEANA_API_KEY
ENV VITE_EUROPEANA_API_KEY=$VITE_EUROPEANA_API_KEY

WORKDIR /app

# The builder only compiles the site — it never opens a browser — so do not
# let Puppeteer's install script download its own Chrome here. Saves a few
# hundred MB of peak build disk on the 9.3 GB VM (the runtime stage uses the
# system Chromium and sets the same flag).
ENV PUPPETEER_SKIP_DOWNLOAD=true

COPY package*.json .npmrc ./
RUN npm ci

COPY . .
# Full build = tsc -b + vite build. The typecheck is a release gate, not a
# dev-only nicety; an image must not ship code that does not typecheck.
RUN npm run build

# ── Stage 2: runtime ──────────────────────────────────────────────────────────
FROM node:24-bookworm-slim AS runtime

# Install system Chromium so Puppeteer doesn't download its own Chrome.
# This keeps the image smaller and avoids download failures in air-gapped envs.
RUN apt-get update && apt-get install -y \
    chromium \
    fonts-liberation \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libcairo2 \
    libcups2 \
    libdbus-1-3 \
    libdrm2 \
    libgbm1 \
    libglib2.0-0 \
    libnss3 \
    libpango-1.0-0 \
    libx11-6 \
    libxcomposite1 \
    libxdamage1 \
    libxext6 \
    libxfixes3 \
    libxrandr2 \
    libxshmfence1 \
    --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

# Tell Puppeteer to use the system Chromium instead of downloading its own
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
ENV NODE_ENV=production

WORKDIR /app

# Install production dependencies only
COPY package*.json .npmrc ./
RUN npm ci --omit=dev

# Copy built frontend and server, owned by `node` at copy time. Setting
# ownership here instead of a later `chown -R` matters: on the layered
# filesystem a recursive chown rewrites every file into a new layer — minutes
# of build time and a near-doubling of the image. node_modules stays
# root-owned; the server only reads it.
COPY --chown=node:node --from=builder /app/dist ./dist
COPY --chown=node:node server/ ./server/

# The server runs as the unprivileged `node` user. The entrypoint starts as
# root only long enough to chown the one writable mount (the dist/examples
# bind mount, which may be root-owned when nothing is mounted over it), then
# drops to `node` with setpriv (util-linux, present in node:*-slim). There is
# no data volume: the app persists nothing server-side.
RUN mkdir -p /app/dist/examples     && chown node:node /app /app/dist/examples     && chmod +x /app/server/docker-entrypoint.sh

EXPOSE 3001

ENTRYPOINT ["/app/server/docker-entrypoint.sh"]
CMD ["node", "server/index.mjs"]
