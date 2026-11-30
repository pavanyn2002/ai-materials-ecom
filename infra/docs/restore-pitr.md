# Restore the database to a point in time

Use this when data was destroyed or corrupted: a bad migration, a wrong bulk update, a deleted table. It is not for an instance failure. Multi-AZ (prod) handles a failure by itself, and in staging RDS replaces the instance.

RDS keeps point-in-time recovery for 14 days (R0-11; the `rds` module refuses less). A restore always creates a **new** instance; the old one stays until you delete it. The shell set-up (`run`, `CLUSTER`) is in [bootstrap.md](bootstrap.md), step 8.

> Not yet rehearsed: run this end to end on staging after its first apply, record the timings below, and do it again before prod launch.

## 0. Decide the time and tell people

- Pick the restore time `T` in UTC, just before the damage. The audit log and CloudWatch logs show when it happened.
- Everything written after `T` is lost from the database. For Payments, that includes ledger entries the PA has already acted on. Step 6 finds those.
- Tell the owner and finance before you start. Services are down from step 2 until step 5.

```sh
export AWS_PROFILE=staging AWS_REGION=ap-south-1 DB=brand-staging
aws rds describe-db-instances --db-instance-identifier $DB \
  --query 'DBInstances[0].[LatestRestorableTime,BackupRetentionPeriod]'
```

`T` must be between now minus the retention period and `LatestRestorableTime`.

## 1. Restore to a new instance

```sh
aws rds restore-db-instance-to-point-in-time \
  --source-db-instance-identifier $DB --target-db-instance-identifier $DB-restored \
  --restore-time 2026-10-13T09:30:00Z \
  --db-subnet-group-name $DB --vpc-security-group-ids "$(aws ec2 describe-security-groups \
      --filters Name=group-name,Values=$DB-db --query 'SecurityGroups[0].GroupId' --output text)" \
  --db-parameter-group-name $DB --db-instance-class db.t4g.medium --no-multi-az \
  --manage-master-user-password --master-user-secret-kms-key-id alias/$DB \
  --deletion-protection --copy-tags-to-snapshot
aws rds wait db-instance-available --db-instance-identifier $DB-restored
```

- For prod, use the prod instance class and `--multi-az`.
- `alias/$DB` is the environment key (`modules/kms`), which encrypts the new master secret. The storage stays encrypted with the source's key.

## 2. Stop the services

```sh
for s in identity core-api comms payments workers; do
  aws ecs update-service --cluster "$CLUSTER" --service $s --desired-count 0 >/dev/null
done
aws ecs wait services-stable --cluster "$CLUSTER" --services identity core-api comms payments workers
```

Ops can stay up: without Identity it shows staff the sign-in error page.

## 3. Swap the instances

The proxy and Terraform both know the instance by its name. So the swap renames the instances rather than repointing anything.

```sh
aws rds modify-db-instance --db-instance-identifier $DB --new-db-instance-identifier $DB-old --apply-immediately
aws rds wait db-instance-available --db-instance-identifier $DB-old
aws rds modify-db-instance --db-instance-identifier $DB-restored --new-db-instance-identifier $DB --apply-immediately
aws rds wait db-instance-available --db-instance-identifier $DB
aws rds deregister-db-proxy-targets --db-proxy-name $DB --db-instance-identifiers $DB-old 2>/dev/null || true
aws rds register-db-proxy-targets --db-proxy-name $DB --db-instance-identifiers $DB
```

## 4. Reconcile Terraform and credentials

The restored instance has its own master secret, so the proxy's auth list is out of date. Bring it back in line with Terraform. Read the plan before applying: it must touch only the database, its proxy and their secrets.

```sh
cd infra/terraform/envs/staging
terraform plan -out restore.plan
terraform apply restore.plan
run staging-tools                                  # new passwords for every service role
```

The role passwords inside the restored database are the ones that were current at `T`. Re-running the tools task makes the database and every secret agree again.

## 5. Start the services

```sh
for s in identity core-api comms payments workers; do
  aws ecs update-service --cluster "$CLUSTER" --service $s --desired-count 1 --force-new-deployment >/dev/null
done
aws ecs wait services-stable --cluster "$CLUSTER" --services identity core-api comms payments workers
```

Use the prod desired count (2) for prod. If the damage came from a migration, revert it in code before the next deploy, or CI's migration task applies it again.

## 6. Check money and messages

1. **Ledger.** As a finance staff member, call `POST /v1/reconciliation/run` on Payments; it runs the trial balance with the reconciliation. It must report no I1 or I7 breaks (`GET /v1/reconciliation/breaks`). Ops does the same from its reconciliation queue (`/queues/reconciliation`, R1-42).
2. **The aggregator.** Import the PA settlement report covering `T` to now (`POST /v1/settlement-reports/import`) and reconcile again. Breaks of the kind "at the PA, missing in the ledger" are the payments lost by the restore. Finance re-posts each one from the PA's record; never re-capture a payment.
3. **Events.** Events emitted after `T` were already delivered. Consumers are idempotent, so the outbox replaying anything after the restore is harmless. Notifications sent after `T` are not sent again.
4. **Record it.** Write an incident note with the time, `T`, who ran the restore and why. Audit-log rows written after `T` are gone with the rest, so the note is the record.

## 7. Clean up after a week

Keep `$DB-old` until finance confirms the books. Then:

```sh
aws rds modify-db-instance --db-instance-identifier $DB-old --no-deletion-protection --apply-immediately
aws rds delete-db-instance --db-instance-identifier $DB-old --final-db-snapshot-identifier $DB-old-final
```

## Timings (fill in at the rehearsal)

| Step | Staging | Prod |
|---|---|---|
| 1. Restore | | |
| 2–5. Downtime | | |
| 6. Reconciled | | |
