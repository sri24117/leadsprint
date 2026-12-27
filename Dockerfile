#
# Production image for LeadSprint: the API (esbuild bundle) and the operator
# console (Vite build) served by one Node process on one port.
#
#   docker build -t leadsprint --build-arg VITE_CLERK_PUBLISHABLE_KEY=pk_live_... .
#   docker run -p 5000:5000 --env-file .env leadsprint
#
# Coolify: use docker-compose.yml (app + Postgres + nightly backups), or this
# Dockerfile alone with an external Postgres. See docs/deploy-coolify.md.
# No secrets are baked into the image; the only build-time values are the
# public Clerk key and the demo-auth switch, which must stay false.

FROM node:24-bookworm-slim AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY tsconfig.json tsconfig.base.json ./
COPY lib ./lib
COPY artifacts ./artifacts
COPY scripts ./scripts
# npm ci: install exactly what package-lock.json says, or fail. --include=dev
# because Coolify may pass NODE_ENV=production as a build arg, which would
# otherwise skip TypeScript, Vite and esbuild.
RUN npm ci --include=dev --no-audit --no-fund

FROM deps AS build
ARG VITE_LEADSPRINT_DEMO_AUTH=false
ARG VITE_CLERK_PUBLISHABLE_KEY=""
ARG VITE_CLERK_PROXY_URL=""
ENV VITE_LEADSPRINT_DEMO_AUTH=${VITE_LEADSPRINT_DEMO_AUTH} \
    VITE_CLERK_PUBLISHABLE_KEY=${VITE_CLERK_PUBLISHABLE_KEY} \
    VITE_CLERK_PROXY_URL=${VITE_CLERK_PROXY_URL} \
    NODE_ENV=production PORT=5000 BASE_PATH=/
# A demo-auth console can never sign in against a production API, so refuse it.
RUN if [ "${VITE_LEADSPRINT_DEMO_AUTH}" = "true" ]; then \
      echo "ERROR: VITE_LEADSPRINT_DEMO_AUTH=true is not allowed in a production image." >&2; exit 1; \
    fi; \
    if [ -z "${VITE_CLERK_PUBLISHABLE_KEY}" ]; then \
      echo "WARNING: VITE_CLERK_PUBLISHABLE_KEY is empty, so nobody can sign in. Set it as a build variable." >&2; \
    fi
RUN npm run typecheck && npm run build
# Keep only runtime dependencies (nodemailer and friends are left external).
RUN npm prune --omit=dev --no-audit --no-fund \
 && rm -rf artifacts/*/src

FROM node:24-bookworm-slim AS runtime
WORKDIR /repo
ENV NODE_ENV=production \
    PORT=5000 \
    STATIC_DIR=/repo/artifacts/leadsprint/dist/public \
    ENABLE_INTERNAL_WORKER=true
# tini reaps zombies and forwards SIGTERM so in-flight calls finish on redeploy.
RUN apt-get update && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /repo /repo
# Unprivileged user: the process can read its bundle but not rewrite it.
USER node
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/api/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--enable-source-maps", "artifacts/api-server/dist/index.mjs"]
