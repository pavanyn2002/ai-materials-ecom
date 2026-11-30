# ADR-0019: AWS infrastructure layout and deployment model

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-11) |
| **Plan / design refs** | `R0_IMPLEMENTATION_PLAN.md` R0-11, R0-12, §4, §5.7, §9, S13; ADR-0003, ADR-0013, ADR-0018 |

## Context

R0-11 asks for:
- four AWS accounts under one organisation;
- Terraform modules for every piece of the platform;
- `staging` applied, and `prod` written but not applied;
- runbooks for bootstrap, rotation and restore.

R0-12 then deploys onto it, and its plan text names ECS blue/green through CodeDeploy.

Building it raised five questions the plan leaves open:
1. Where state lives.
2. How services reach the database.
3. How their credentials get created without a person handling them.
4. How deploys roll out.
5. What the EventBridge bus in the plan is for, given that R0 producers already fan out to SQS (ADR-0013).

## Decision

**Layout.**
- `infra/terraform/modules/` holds one module per concern: network, kms, secrets, rds, redis, sqs, ecs-cluster, ecs-service, s3-cdn, ses, waf, github-oidc, observability, analytics, org-account.
- `modules/platform` composes all of them into one environment.
- `envs/<name>` applies `platform` with that environment's sizes (`staging` small and single-AZ; `prod` Multi-AZ, a NAT per AZ, two tasks per service). `management` and `shared` are separate roots.
- State lives in one S3 bucket in `shared`, encrypted with its own KMS key and locked with S3 lock files. Each root reaches it through a partial backend (`backend.hcl`, gitignored) that assumes the `terraform-state` role. The bucket, its key and that role are made by hand once (`infra/docs/bootstrap.md`, step 2), because Terraform cannot create its own backend.

**Database access goes only through RDS Proxy, with TLS verified.**
- The instance's security group admits only the proxy.
- Services connect with `sslmode=verify-full`. The proxy's certificate comes from a public CA that Node trusts by default, so there is no CA bundle to ship.
- The proxy also authenticates the RDS-managed master secret. That way the provisioning task reaches the instance by the same path as the services, and nothing opens a second path.

**One `tools` task holds the operator privileges.**
- Its image (the bundled `scripts/provision-*.ts`) runs `provision-database` (each service's role and schema via db-kit; credentials into the proxy's secret and the service's `DATABASE_URL`) and `provision-service-clients` (Identity clients, written into each service's secret).
- Both scripts create on the first run and rotate on later ones.
- Neither script prints a secret, so nothing sensitive reaches the logs.
- Only this task may read the master secret or write a service secret. Services read only their own.

**Secrets.**
- Each service has one Secrets Manager entry holding JSON keys, and the task definition injects each key as an environment variable.
- Terraform generates the random keys (Identity's HMAC, data and signing keys; Comms' HMAC key). Those values sit in Terraform state, which is KMS-encrypted.
- Values from outside (Razorpay, the staff OAuth client, Sentry) are merged in by hand, following the runbook. They never pass through Terraform variables.

**Deploys roll, with ECS's circuit breaker, not CodeDeploy blue/green.**
- ECS replaces tasks gradually and rolls back on its own when new tasks fail their health checks.
- CI runs the smoke suite after a deploy. If it fails, CI redeploys the previous task definition (R0-12).
- Migrations run before the update, as a one-off task of the service's own task definition (`node dist/migrate.js`). They must stay backward-compatible with the running version (ADR-0003).

**Public addresses are one host per service.**
- `identity.api.<domain>`, `payments.api.<domain>`, `comms.api.<domain>` and `ops.<domain>` route by host rule on one ALB, with one wildcard certificate.
- Services call each other inside the VPC by Service Connect name (`http://identity:4001`).
- Ops tells the browser Identity's public address (`IDENTITY_PUBLIC_URL`) for staff sign-in.

**The EventBridge bus is created but unused in R0.**
- Producers send to SQS directly through `EVENT_ROUTES` (ADR-0013).
- The bus stays as the place where cross-account and partner consumers attach from R1, so that adding them needs no change to producers.

**Runtime.** Every service runs on ARM64 Fargate, with an ADOT collector sidecar that forwards traces to X-Ray (ADR-0018).

## Alternatives considered

| Option | Why not |
|---|---|
| CodeDeploy blue/green, as the plan says | Each service needs a second target group, a test listener, an AppSpec and a CodeDeploy application. CodeDeploy also does not support Service Connect, which the services use to find each other. Rolling plus circuit breaker plus smoke-test rollback meets R0-12's Verify ("a failed smoke test rolls back"). The upgrade path is ECS's built-in blue/green strategy, which keeps Service Connect. |
| Services connect to the instance directly | Every task would hold its own connections, and the instance would need more open paths. The proxy pools connections across deploys and failovers, and a single path is easier to reason about. |
| IAM database authentication | Tokens expire every 15 minutes. db-kit would need a token-refreshing pool, and migrations would need the same. Passwords in Secrets Manager, rotated by the tools task, are enough for R0. Revisit if an audit asks for no static database credentials. |
| Path-based routing on one host (`api.<domain>/payments/…`) | Every service would have to know and strip its prefix, and its OpenAPI paths would differ between local and AWS. Host rules leave services unchanged. |
| Publishing through EventBridge now | It adds a hop and a second delivery path to test, and nothing consumes it in R0. |
| Terragrunt or workspaces for environments | Three roots and one composition module are easy to read and need no extra tool. |

## Consequences

- Standing up a new environment means copying `envs/staging`, changing its sizes and domain, and following `infra/docs/bootstrap.md`. Every manual step is listed there.
- Rotating a database password or a service client is one tools-task run plus a redeploy. A database password rotation has a short error window on that service (`infra/docs/rotate-secrets.md`).
- The Identity HMAC and data keys and the Comms HMAC key cannot be rotated in R0, because they have no key versions. That is an R1 backlog item, and a leak of one is handled as an incident.
- A failed deploy is caught twice: by the health checks, which roll back automatically, and by the smoke test, which makes CI roll back. A bad deploy that passes both stays until someone reverts it. Revisit blue/green if that happens in practice.
- Nothing here has been applied yet. The R0-11 Verify items wait for the owner to approve the first staging apply:
  - a clean plan after apply;
  - an OIDC call from a GitHub Action;
  - PITR of at least 14 days.
