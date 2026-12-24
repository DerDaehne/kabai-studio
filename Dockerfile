# syntax=docker/dockerfile:1

# Build: installs devDependencies (vite, svelte-kit, …) and produces the bundled server.
FROM node:24.22.1-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205 AS build
# node 24.22.1 (fixes CVE-2026-111497 in the Brotli decoder; >=24.18.1 fixes CVE-2026-58041 in node:sqlite, see package.json "engines")
WORKDIR /app
# Baked into build/ by vite.config.ts's `define` (src/lib/version.ts); set by container-image.yml to the pushed
# tag without its "v" prefix, or sha-<short> for an untagged build. Without it, the build would fall back to
# `git describe`, but .git is not in this build context.
ARG STUDIO_VERSION
ENV STUDIO_VERSION=$STUDIO_VERSION
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Runtime: build/ plus the entry point. adapter-node bundles every dependency into build/ (no
# "dependencies" entry in package.json), so no npm install is needed here. The one exception is ws (dependency-free):
# `runner start` runs from source under server.ts and imports it, so its folder is copied.
# server.ts runs under Node's type stripping and statically (or via runLegacyScript dynamically)
# imports every source file below, all Node-builtin-only (one `import type` from @sveltejs/kit in
# auth.ts, erased by type stripping); every file it can reach must be copied here (CI starts the
# image and runs the CLI subcommands below, so a missing file fails CI, not just a user).
FROM node:24.22.1-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205 AS runtime
WORKDIR /app
# Same build arg as above, redeclared for this stage: Docker scopes ARG per stage, so `--version`
# would otherwise read `dev` here even though the build stage baked the real version into build/.
ARG STUDIO_VERSION
ENV STUDIO_VERSION=$STUDIO_VERSION
COPY --from=build /app/build ./build
COPY --from=build /app/server.ts ./server.ts
COPY --from=build /app/src/lib/server/cli.ts /app/src/lib/server/data-dir.ts /app/src/lib/server/reset-password.ts /app/src/lib/server/restore.ts /app/src/lib/server/auth.ts /app/src/lib/server/db.ts /app/src/lib/server/backup.ts /app/src/lib/server/runner-pair.ts /app/src/lib/server/runner-floor.ts /app/src/lib/server/runner-start.ts /app/src/lib/server/runner-protocol.ts /app/src/lib/server/tree-kill.ts ./src/lib/server/
COPY --from=build /app/src/lib/server/machine/agent-runs.ts /app/src/lib/server/machine/agent-process.ts /app/src/lib/server/machine/acp-gate.ts /app/src/lib/server/machine/worktree.ts /app/src/lib/server/machine/result.ts ./src/lib/server/machine/
COPY --from=build /app/node_modules/ws ./node_modules/ws
COPY --from=build /app/src/lib/server/domain/error.ts ./src/lib/server/domain/
COPY --from=build /app/src/lib/version.ts /app/src/lib/agent-result.ts ./src/lib/
COPY --from=build /app/src/lib/i18n/index.ts /app/src/lib/i18n/de.ts /app/src/lib/i18n/en.ts ./src/lib/i18n/
# restore.ts reads this directly off disk (assertKnownMigrations) — it cannot use the Vite-only
# import.meta.glob that db.ts's migrate() relies on for the bundled server.
COPY --from=build /app/migrations ./migrations
# The minified CSS drops the vendored files' licence headers, so the licence texts ship next to it
COPY --from=build /app/LICENSE /app/NOTICE ./

# Runs as the image's built-in non-root "node" user (uid/gid 1000) instead of creating one.
RUN mkdir -p /data && chown node:node /data && chmod 0700 /data
USER node

# STUDIO_DATA_DIR matches the volume below. HOST defaults to 0.0.0.0 here (unlike bare metal):
# the container's network namespace is already the isolation boundary, so binding wide open
# inside it needs no extra config — what actually controls reachability from the host is the
# -p publish address (see README "Container"). PORT stays optional; ORIGIN is required for this
# non-loopback HOST — server.ts exits with the exact fix instead of starting half-broken. Set it
# to the address the browser will actually use (the reverse proxy's public origin, or
# http://<host>:<port> for a direct publish).
ENV STUDIO_DATA_DIR=/data
ENV HOST=0.0.0.0
VOLUME ["/data"]
EXPOSE 3000

# /api/health is public and answers once the database has opened — no session needed (see hooks.server.ts).
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
	CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/health`).then((r) => process.exit(r.status < 500 ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "server.ts"]
