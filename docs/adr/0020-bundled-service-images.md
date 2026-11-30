# ADR-0020: Bundled service images and the CI/CD pipeline

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-12) |
| **Plan / design refs** | `R0_IMPLEMENTATION_PLAN.md` R0-12, §5.8; ADR-0001, ADR-0003, ADR-0019 |

## Context

The services have no build step. Locally, and in tests, they run TypeScript through `tsx`, and the workspace packages export their `.ts` sources.

The first container images copied that model: a pnpm install of the service's slice of the workspace, run with `tsx`. That produced three problems:
- **Size.** Each image was 1.8 GB. pnpm's frozen-lockfile install puts most of the workspace's packages in the virtual store, even with `--filter` and `--prod`.
- **Trivy findings.** The gate on built images (§5.8) failed on:
  - npm, corepack and pnpm, kept in the image for one-off tasks;
  - the Go runtime compiled into the `esbuild` binary that `tsx` uses;
  - Debian packages with fixes available.
- **`pnpm deploy` is no way out.** In pnpm 9, `pnpm deploy` re-resolves version ranges instead of following the lockfile, so images would no longer match what the tests ran.

## Decision

**Each service, and the operator tools, is bundled by esbuild at image build** (`scripts/bundle.mjs`):
- Output is ESM, targeting Node 22, with sourcemaps (`NODE_OPTIONS=--enable-source-maps`).
- Code shared between entry points goes into chunks.
- Migrations are copied next to the bundle.
- The entry points are each image's server, its migration runner, and the one-off scripts the runbooks call (`create-staff`, `seed-templates`, `provision-*`).

**The runtime image** is the Node slim image with `apt-get upgrade` applied at build time and npm and corepack removed. It holds `dist/` and `migrations/` and runs as `node`. One-off tasks run a bundled entry point: `node dist/migrate.js`.

**Ops** stays a Next.js standalone build on the same runtime base.

**The pipeline** is three workflows.
- `ci.yml` runs every §5.8 gate on each pull request and each push to main:
  - lint, types, tests, contracts, auth coverage and the build (Turbo, limited to affected packages on pull requests);
  - gitleaks over the full history, `pnpm audit --prod`, and Trivy on the Terraform;
  - the smoke suite and Ops e2e on the Docker Compose stack;
  - one ARM64 image per deployable, scanned by Trivy, and pushed to ECR on main.
- `deploy-staging.yml` runs after a green CI run on main.
- `deploy-prod.yml` runs by hand, behind the `prod` environment's reviewers.

Both deploys call `deploy.yml`, which runs `.github/scripts/deploy-ecs.sh` (ADR-0019):
1. register task definitions with the new image;
2. migrate, Identity first;
3. roll out with ECS's circuit breaker;
4. smoke-check, and roll back every service to its previous revision if that fails.

A test with a fake `aws` runs in CI and covers the rollback path.

## Alternatives considered

| Option | Why not |
|---|---|
| Keep `tsx` in the image | 1.8 GB images, and a scanner gate that fails on tooling the service never uses. |
| Compile with `tsc` and make packages export `dist/` | Every package would need a build and two export conditions, and local development would change. Bundling leaves the source layout alone. |
| `pnpm deploy` per service | It does not follow the lockfile in pnpm 9. Revisit after a move to pnpm 10 with `inject-workspace-packages`. |
| Distroless base | It has no shell, but the ECS health check runs `CMD-SHELL`. The gain over a patched slim image is small. |
| CodeDeploy blue/green | See ADR-0019. |

## Consequences

- Images are about 410 MB for services and 510 MB for Ops; the base image is most of that. Both pass Trivy with no fixable HIGH or CRITICAL findings.
- What runs in AWS is a bundle, not the files the unit tests import. CI's smoke suite runs against the source. Locally, the smoke suite also passed against the bundles (2026-10-13), and the deploy's smoke check guards each release.
- A new one-off script must be added to `TARGETS` in `scripts/bundle.mjs` before a task can run it.
- A dependency that reads files next to its own source would break when bundled. None does today, and the smoke suite would catch one.
- The ECR lifecycle policy keeps the last 50 images per repository. Before prod launch, protect the images prod runs, for example with a promoted tag the policy excludes. Otherwise a busy month of merges could expire them.
- Lighthouse CI is not a gate in R0. Accessibility is checked by axe in the Ops e2e suite, and the R0-09 Lighthouse runs scored 100. Add it when there are customer-facing apps.
- The images job needs GitHub's ARM64 runners (`ubuntu-24.04-arm`). If the repository's plan does not offer them, build on `ubuntu-24.04` with QEMU and accept slower builds.
