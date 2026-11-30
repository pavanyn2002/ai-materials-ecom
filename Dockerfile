# syntax=docker/dockerfile:1.7
# Container images (R0-12, ADR-0019). One file, three targets:
#   service  --build-arg SERVICE=<identity|payments|comms|core-api|workers>
#   tools    --build-arg SERVICE=tools: the operator task, scripts/provision-*.ts (infra/docs)
#   ops      the Ops console as a Next.js standalone server
# Services and tools are bundled by esbuild (scripts/bundle.mjs), so runtime images hold node,
# the bundle and its migrations: no package manager, TypeScript loader or node_modules.
# One-off tasks run a bundled entry point, e.g. `node dist/migrate.js`.

ARG NODE_IMAGE=node:22.20.0-bookworm-slim

FROM ${NODE_IMAGE} AS build
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@9.15.9
WORKDIR /app
# Dependencies come from the lockfile alone, so this layer survives source changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store pnpm fetch --frozen-lockfile
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --offline --frozen-lockfile

FROM build AS bundle
ARG SERVICE
RUN node scripts/bundle.mjs "${SERVICE}" /out

FROM build AS ops-build
RUN NEXT_OUTPUT=standalone pnpm --filter @app/ops build

# Runtime: OS patches applied at build time; npm and corepack removed (nothing installs at runtime).
FROM ${NODE_IMAGE} AS runtime
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/* \
    && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production NODE_OPTIONS=--enable-source-maps
WORKDIR /srv
USER node

FROM runtime AS service
COPY --from=bundle --chown=node:node /out ./
CMD ["node", "dist/server.js"]

FROM runtime AS tools
COPY --from=bundle --chown=node:node /out ./
CMD ["node", "dist/provision-database.js"]

FROM runtime AS ops
ENV NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3003
COPY --from=ops-build --chown=node:node /app/apps/ops/.next/standalone ./
COPY --from=ops-build --chown=node:node /app/apps/ops/.next/static ./apps/ops/.next/static
CMD ["node", "apps/ops/server.js"]
