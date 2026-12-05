# syntax=docker/dockerfile:1

# titaniumsdk.com as a container image (TI-111).
#
# Built by .github/workflows/container.yml on every push to main and pushed to
# ghcr.io/tidev/titaniumsdk.com, tagged with the commit. Nothing builds on the
# server that runs it: a full build peaks at 2.6 GB, and that server is a 4 GB
# droplet that is also serving the site.
#
#   docker build -t titaniumsdk.com .
#   docker run --rm -p 3000:3000 titaniumsdk.com
#
# The image holds no secrets and needs none to build. The two NEXT_PUBLIC_
# values below end up in the JavaScript every visitor downloads, so they are
# build arguments, not secrets.

ARG NODE_VERSION=26

FROM node:${NODE_VERSION}-alpine AS base
# Node 25 stopped shipping corepack, so pnpm comes from npm, at the version
# package.json pins.
RUN --mount=type=bind,source=package.json,target=/tmp/package.json \
    npm install --global --no-fund --no-audit \
      "$(node -p "require('/tmp/package.json').packageManager")"
ENV NEXT_TELEMETRY_DISABLED=1

# Dependencies on their own layer, so a commit that only touches content reuses
# them.
FROM base AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.cache/pnpm \
    pnpm config set store-dir /root/.cache/pnpm && \
    pnpm install --frozen-lockfile

FROM base AS builder
# The guides show when each page last changed, from `git log`
# (src/lib/docs/last-updated.ts). So the build context includes .git, and the
# workflow checks out full history; a shallow clone would date every page to
# the latest commit.
RUN apk add --no-cache git
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ARG NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN=""
ARG NEXT_PUBLIC_POSTHOG_HOST=""

# The day the build ran. Nothing reads it: it is here to change the cache key
# of the build below. The daily rebuild builds a commit that has already been
# built, so without it every layer would come from the cache and the "new"
# image would be yesterday's, still showing expired directory listings
# (container.yml says why the site is rebuilt daily).
ARG BUILD_DATE=""

# The same `pnpm build` as everywhere else: the seven generate-and-check steps,
# then `next build`. next.config.ts sets `output: 'standalone'`.
RUN pnpm build

FROM node:${NODE_VERSION}-alpine AS runner
WORKDIR /app

# Links the package on ghcr.io to this repository, which is what lets the
# workflow's token push to it and prune it.
LABEL org.opencontainers.image.source=https://github.com/tidev/titaniumsdk.com

# The heap cap: measured 2026-12-03 crawling every sitemap URL plus 2,160
# on-demand SDK reference pages, the server grew to about 1 GB uncapped and
# stayed there; with 384 MB it peaked at 690 MB RSS and served everything. The
# container's memory limit, set where it is deployed, goes above this.
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NODE_OPTIONS=--max-old-space-size=384

# The standalone server, plus the two directories it serves but does not copy
# itself. Everything is owned by the user the server runs as, because pages
# rendered on demand (the SDK reference for older releases) are written into
# .next at runtime. That cache lives and dies with the container.
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public

USER node
EXPOSE 3000

CMD ["node", "server.js"]
