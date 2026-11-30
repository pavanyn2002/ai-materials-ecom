# Deployment

Environments, infrastructure as code, the CI/CD pipeline, migrations, backups, monitoring and
scaling. The step-by-step set-up of a new AWS environment is in
[infra/docs/bootstrap.md](../../../infra/docs/bootstrap.md); what to do when something breaks is
in the [runbooks](../../runbooks/README.md).

## Environments

| Environment | Where | Data | How it is deployed |
|---|---|---|---|
| local | Docker Compose on a developer's machine | Seeds from `pnpm db:reset` | By hand (see [development-and-testing.md](development-and-testing.md)) |
| staging | Its own AWS account | Seeds and synthetic test accounts; providers in mock or test mode; staging test hooks on | Automatically, after CI passes on `main` |
| prod | Its own AWS account | Real | Manually, with an approval |

`infra/terraform/envs/dev/` holds only a README: a dev account is optional and local Compose
replaces it. The production Terraform is written and reviewed but has not been applied.

## Infrastructure as code

Terraform in `infra/terraform/`, region `ap-south-1` (`us-east-1` only for the CloudFront
certificate). State is in S3 with lock files, encrypted with KMS, reached through a
`terraform-state` role in the shared account; the bucket is created by hand once
(`envs/staging/backend.hcl.example`).

| Environment folder | What it creates |
|---|---|
| `envs/management` | The AWS Organization, its accounts and guardrail policies (only the Indian regions, no root use, CloudTrail always on). Applied by a person, never by CI |
| `envs/shared` | ECR repositories (immutable tags, scan on push, last 50 kept, cross-account pull) and the role CI uses to push images |
| `envs/staging` | DNS, the whole platform (`module.platform`) and the role CI deploys with |
| `envs/prod` | The same platform, sized for production: Multi-AZ database, a NAT gateway per zone, two tasks per service |

| Module | Provisions |
|---|---|
| `platform` | Puts an environment together; holds the event routes and each service's environment |
| `network` | VPC across two zones with public, private and isolated subnets, NAT, an S3 endpoint, flow logs |
| `kms` | One customer-managed key per environment, rotated yearly |
| `ecs-cluster` | The Fargate cluster, a Service Connect namespace, an internet-facing ALB with HTTPS and its certificate |
| `ecs-service` | An ARM64 Fargate service with an ADOT collector sidecar, logs kept 90 days, a deployment circuit breaker and CPU autoscaling |
| `rds` | PostgreSQL 16, encrypted, behind RDS Proxy; RDS manages the master password; point-in-time recovery kept 14 days (the module refuses less); deletion protection |
| `redis` | ElastiCache Redis 7.1 (provisioned; not used by the code yet) |
| `sqs` | The event queues, each with a dead-letter queue |
| `secrets` | One Secrets Manager secret per service, with generated keys seeded |
| `ses` | The sending domain with DKIM, SPF and DMARC, a configuration set, and an SNS topic that posts bounces and complaints to Comms |
| `s3-cdn` | Buckets for assets, the analytics lake, backups and logs; CloudFront in front of assets |
| `waf` | AWS managed rule groups plus per-address rate limits on the sign-in routes |
| `analytics` | Firehose to S3 with date partitions, a Glue table, an Athena workgroup |
| `observability` | CloudWatch alarms and dashboards, and the alarm topic |
| `github-oidc`, `org-account` | The roles GitHub Actions assume, and new accounts |

Reasons: [ADR-0019](../../adr/0019-aws-infrastructure.md).

### What runs where

```mermaid
flowchart LR
  user([Internet]) --> waf[WAF] --> alb[ALB]
  user --> cf[CloudFront] --> assets[(S3 assets)]
  alb -->|identity.api.domain| identity
  alb -->|payments.api.domain| payments
  alb -->|comms.api.domain| comms
  alb -->|ops.domain| ops
  subgraph ecs[ECS Fargate - private subnets]
    identity & payments & comms & ops
    core[core-api]
    workers
  end
  ops & identity & payments & comms <-->|Service Connect| core
  ecs --> proxy[RDS Proxy] --> rds[(RDS PostgreSQL)]
  ecs --> sqs[[SQS]]
  workers --> fh[Firehose] --> lake[(S3 lake)] --> athena[Athena]
```

- On ECS Fargate today: identity, payments, comms, core-api, workers, the Ops console, and a
  one-off `tools` task for migrations and administration.
- Public hosts on the ALB: identity, payments and comms (under `api.<domain>`) and Ops. core-api
  and workers are reached only inside the VPC.
- **Not yet deployed by the infrastructure code:** the web, Seller Hub and CMS apps and the
  search service. CI builds the apps, but there are no images, Terraform or workflow steps that
  deploy them, and no OpenSearch domain. A buyer chooses their hosting (for example ECS like Ops,
  using the `ops` Docker target as the pattern) and adds them.

- **The edition.** Every service gets `PLATFORM_EDITION` from the Terraform variable
  `platform_edition` (`infra/terraform/modules/platform/main.tf`). Its default there is
  `combined`, which needs the other product's code: set it to `materials` for this product.
  Changing it is a redeploy and deletes nothing ([editions.md](../../design/editions.md)).

## Images

One root `Dockerfile` builds every image:

```sh
docker build --target service --build-arg SERVICE=payments -t payments .   # a service
docker build --target tools --build-arg SERVICE=tools -t tools .            # the operator task
docker build --target ops -t ops .                                          # the Ops console
```

Services are bundled with esbuild (`scripts/bundle.mjs`), so an image holds only `node`, the
bundle and its migrations, and no `node_modules`
([ADR-0020](../../adr/0020-bundled-service-images.md)).

## CI/CD

```mermaid
flowchart LR
  pr[Pull request] --> ci[ci.yml]
  push[Push to main] --> ci
  ci -->|push only: images to ECR| ecr[(ECR)]
  ci -->|green| staging[deploy-staging.yml]
  staging --> deploy[deploy.yml]
  manual[Manual run with a tag] --> prod[deploy-prod.yml] -->|prod environment reviewers| deploy
  deploy --> script[.github/scripts/deploy-ecs.sh]
```

**`ci.yml`** runs on pull requests and pushes to `main`:

| Job | What it checks |
|---|---|
| `checks` | Install, lint, typecheck (and the scripts), `contracts:check`, `authz:coverage`, a build, the deploy script's own test |
| `tests` | Every package's tests with coverage, in three groups |
| `security` | gitleaks, `pnpm audit --prod`, Trivy on the Terraform |
| `e2e` | The local stack in Compose, `db:reset`, the smoke suite and the Ops end-to-end suite |
| `images` | Seven ARM64 images (five services, `tools`, `ops`), each scanned with Trivy; pushed to ECR as `:<commit sha>` on pushes only |

**`deploy.yml`** (reusable, one deploy per environment at a time) runs `deploy-ecs.sh`:

1. Register new task definitions for every service and the tools task.
2. Run migrations as one-off tasks for identity, core-api, comms and payments, in that order. A
   failed migration stops the deploy before any service changes.
3. Update the services and wait for them to stabilise.
4. Check `/v1/health` on each (Ops: `/login`); on staging, run `pnpm smoke --env=staging`.
5. If a service does not stabilise or a check fails, roll every service back to its previous task
   definition. Migrations are not rolled back, so they must be backward compatible with the
   version still running.

**What the workflows read.**

| Where | Name | From |
|---|---|---|
| Each GitHub environment | `AWS_DEPLOY_ROLE_ARN`, `CLUSTER`, `SUBNETS`, `SECURITY_GROUP`, `PUBLIC_URLS` | `terraform output` in `envs/<env>` |
| Staging environment only | `SMOKE_SECRET_ARN`, `ATHENA_WORKGROUP`, `ATHENA_DATABASE` | `terraform output` (without them a deploy checks health only) |
| Repository variables | `ECR_REGISTRY`, `AWS_PUSH_ROLE_ARN`, `TURBO_TEAM`, `TURBO_API` | The shared account's outputs; the remote cache |
| Repository secret | `TURBO_TOKEN` | The remote cache |
| `prod` environment | Required reviewers | Set in GitHub, not in the repository |

AWS access is by OIDC role assumption; no long-lived AWS keys are stored in GitHub.

## Secrets and service settings

- Each service's environment is set in `infra/terraform/modules/platform/main.tf`; its secrets
  come from that service's Secrets Manager secret, injected by ECS.
- Database roles and passwords, and service clients, are created by the tools task
  (`scripts/provision-database.ts`, `scripts/provision-service-clients.ts`).
- Provider credentials are separate secrets named `<env>/providers/<kind>/<name>`
  ([integrations.md](integrations.md#the-adapter-seam)).
- Rotation, including what cannot be rotated yet: [rotate-secrets.md](../../../infra/docs/rotate-secrets.md).

## Backups and restore

- RDS point-in-time recovery, 14 days by default (the module refuses less), plus a backups bucket.
- Restore is to a new instance, then a controlled swap: scale services to zero, rename, repoint
  the proxy, re-run the tools task, scale up, reconcile the ledger with the payment aggregator's
  settlements. Steps: [restore-pitr.md](../../../infra/docs/restore-pitr.md). It has not been
  rehearsed in a live environment yet.

## Monitoring and alerting

- **Traces:** OpenTelemetry in every service (`@platform/telemetry`), exported over OTLP to the
  ADOT sidecar and on to X-Ray; Jaeger locally.
- **Errors:** Sentry, errors only, when `SENTRY_DSN` is set.
- **Metrics:** CloudWatch embedded-metric log lines, plus AWS service metrics.
- **Alarms** (`infra/terraform/modules/observability`):
  - p95 latency above 1.5 s for 10 minutes, and 5xx above 2%, per service;
  - any message in a dead-letter queue;
  - outbox lag above five minutes, per service;
  - OTP failures outside their normal band;
  - the ledger's trial balance failing; notification delivery failing;
  - a breached takedown order; an overdue personal-data breach notice.
- **Where alarms go:** one SNS topic per environment, by email, with optional HTTPS endpoints (a
  paging tool or chat relay) and SMS.
- Design: [ADR-0018](../../adr/0018-observability-baseline.md). What to do for each alarm:
  [on-call.md](../../runbooks/on-call.md).

## Analytics

Domain events pass an allow-list into analytics records (no personal data), which workers send
through Firehose to the S3 lake, queried with Athena (`infra/athena/`). Metabase reads the KPIs
locally; hosting Metabase in AWS is not in the Terraform yet
([ADR-0016](../../adr/0016-analytics-pipeline.md), [kpis.md](../../design/kpis.md)).

## Scaling

- Staging runs one task per service, production two; CPU autoscaling holds 60% up to four tasks.
  Terraform ignores the running count so autoscaling is not undone by an apply.
- Services are stateless; background loops claim work with `FOR UPDATE SKIP LOCKED`, so adding
  tasks adds throughput without double processing.
- RDS storage grows automatically; RDS Proxy pools connections across tasks.
- Load tests (k6, `scripts/load/`) hold reads under 300 ms p95, writes under 800 ms p95, search
  under 200 ms p95 and errors under 1%, at ten times the expected peak on the local stack. A load
  test against a real environment is still to be run. Budgets and results:
  [security-and-load.md](../../design/security-and-load.md).
- Splitting a core-api module into its own service is possible by design (its own schema and
  role); see [implementation.md](implementation.md#core-api-a-modular-monolith).

## Release readiness

The checklist for a buyer's pilot, production acceptance and handover is
[product-release-readiness.md](../../product-release-readiness.md). The rehearsals of the launch
flows on the local stack are in [docs/rehearsals](../../rehearsals/wave2.md).
