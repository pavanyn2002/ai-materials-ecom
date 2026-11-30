# Bootstrap an AWS environment

How to stand up the accounts and `staging` from nothing (R0-11, ADR-0019). `prod` follows the same steps from step 6 with `envs/prod`; it is written but not applied in R0. A person runs every `terraform apply` here, after reading the plan. CI only deploys task definitions (R0-12).

**You need:** AWS CLI v2, Terraform ≥ 1.9, `jq`, Docker with `buildx`, management-account admin access, control of the parent DNS zone (`brand.example`), and a Google Workspace admin for the staff sign-in client.

Commands assume one profile per account (`mgmt`, `shared`, `staging`). With the Organizations default role, a member-account profile is `role_arn = arn:aws:iam::<id>:role/OrganizationAccountAccessRole` with `source_profile = mgmt`.

## 1. Organisation and accounts

```sh
cd infra/terraform/envs/management
# First run only: state stays local until the state bucket exists (step 3 moves it).
terraform init -backend=false
terraform apply -var 'account_emails={shared="aws-shared@…",dev="aws-dev@…",staging="aws-staging@…",prod="aws-prod@…"}'
terraform output account_ids
```

This creates the four accounts and attaches the guardrail SCP:
- regions `ap-south-1` and `ap-south-2` only;
- no use of the root user;
- no leaving the organisation;
- CloudTrail stays on.

Set MFA on each account's root user and lock the credentials away.

## 2. State bucket in `shared` (by hand, once)

Terraform cannot create the bucket that holds its own state, so this is the one hand-made piece. Replace `<shared>` with the shared account id.

```sh
export AWS_PROFILE=shared AWS_REGION=ap-south-1
BUCKET=brand-terraform-state-<shared>
KEY=$(aws kms create-key --description "Terraform state" --query KeyMetadata.KeyId --output text)
aws kms enable-key-rotation --key-id "$KEY"
aws kms create-alias --alias-name alias/brand-terraform-state --target-key-id "$KEY"
aws s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration LocationConstraint=ap-south-1
aws s3api put-bucket-versioning --bucket "$BUCKET" --versioning-configuration Status=Enabled
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-encryption --bucket "$BUCKET" --server-side-encryption-configuration \
  "$(jq -nc --arg k "$KEY" '{Rules:[{ApplyServerSideEncryptionByDefault:{SSEAlgorithm:"aws:kms",KMSMasterKeyID:$k},BucketKeyEnabled:true}]}')"
```

Then create the role every environment's backend assumes, `terraform-state`:
- **Trust:** the management account and the workload accounts (`arn:aws:iam::<id>:root`), so only principals those accounts allow can assume it.
- **Permissions:** `s3:ListBucket` on the bucket; `s3:GetObject`, `s3:PutObject` and `s3:DeleteObject` on `<bucket>/*`; `kms:Encrypt`, `kms:Decrypt` and `kms:GenerateDataKey` on the key.

## 3. Move management state into the bucket

Write `envs/management/backend.hcl` from `envs/staging/backend.hcl.example`, with `key = "management/terraform.tfstate"`. Then:

```sh
terraform init -backend-config=backend.hcl -migrate-state
```

## 4. Shared: image registry and the push role

```sh
cd ../shared   # backend.hcl with key = "shared/terraform.tfstate"
AWS_PROFILE=shared terraform init -backend-config=backend.hcl
AWS_PROFILE=shared terraform apply \
  -var 'github_repository=<owner>/<repo>' -var 'workload_account_ids=["<staging>","<prod>"]'
terraform output   # registry and push_role_arn become GitHub variables (R0-12)
```

## 5. First images

Every service starts from the tag `bootstrap` (`image_tag` in `modules/platform`). Push one image per deployable, `tools` included, built for `linux/arm64` from the root `Dockerfile` (R0-12). CI's images job pushes on every push to `main`, tagged with the commit, so the `bootstrap` tag is pushed by hand: `docker buildx build --platform linux/arm64 --target service --build-arg SERVICE=<name> -t <registry>/brand/<name>:bootstrap --push .` per service; `--target tools --build-arg SERVICE=tools` for tools, `--target ops` for Ops. The repositories are immutable, so `bootstrap` is pushed only once.

## 6. Staging

```sh
cd ../staging
cp backend.hcl.example backend.hcl && cp terraform.tfvars.example terraform.tfvars   # fill both in
AWS_PROFILE=staging terraform init -backend-config=backend.hcl
AWS_PROFILE=staging terraform plan -out staging.plan   # read it
AWS_PROFILE=staging terraform apply staging.plan
```

Then, outside Terraform:

1. **DNS.** Delegate `staging.brand.example` to the name servers in `terraform output name_servers`, in the parent zone. Certificates validate only once delegation works, and the apply waits for them. If the apply timed out on validation, run it again after delegating.
2. **Alarm email.** Confirm the SNS subscription mail sent to each `alarm_emails` address.
3. **SES.** The domain identity verifies through DNS. Request production access for the staging account in the SES console. Until it is granted, mail only reaches `ses_test_inboxes`.

The services start but cannot run yet. Their secrets are incomplete, so ECS keeps retrying them. That is expected until step 9.

## 7. Secrets from outside

Each service has one secret, `brand-staging/<service>`, holding JSON keys (`secret_keys` in `modules/platform/main.tf`). Terraform already wrote the generated keys: Identity's HMAC, data and signing keys, and Comms' HMAC key. Add the rest with a merge, never a blind overwrite:

```sh
put() {  # put <service> '<json patch>'
  id="brand-staging/$1"
  cur=$(aws secretsmanager get-secret-value --secret-id "$id" --query SecretString --output text 2>/dev/null || echo '{}')
  aws secretsmanager put-secret-value --secret-id "$id" \
    --secret-string "$(jq -c --argjson p "$2" '. + $p' <<<"$cur")" >/dev/null
}
put identity '{"STAFF_SSO_CLIENT_ID":"…","STAFF_SSO_CLIENT_SECRET":"…"}'
for s in identity payments comms core-api workers ops; do put $s '{"SENTRY_DSN":""}'; done   # or each project's DSN
```

- **Handling values.** Type the values in rather than saving them to a file, and clear your shell history afterwards.
- **Staff sign-in client.** A Google OAuth web client with the redirect URI `https://identity.api.staging.brand.example/v1/auth/staff/callback`.
- **Razorpay.** Staging runs the mock aggregator (`payments_provider = "mock"`) until Razorpay test keys exist (D11, ADR-0021). Terraform generates its webhook secret. When the keys arrive:
  1. Keep the payments secret's current value when Terraform stops seeding it: `terraform state rm 'module.platform.module.secrets.aws_secretsmanager_secret_version.seed["payments"]'`.
  2. Run `put payments '{"RAZORPAY_KEY_ID":"rzp_test_…","RAZORPAY_KEY_SECRET":"…","RAZORPAY_WEBHOOK_SECRET":"…"}'`, and point Razorpay's test webhook at `https://payments.api.staging.brand.example/v1/webhooks/razorpay`.
  3. Set `payments_provider = "razorpay"` in `envs/staging/main.tf`, then plan, apply and redeploy Payments.

  Prod has no choice: the module refuses the mock outside staging, and so does Payments' own config.
- **Sentry.** An empty `SENTRY_DSN` turns error reporting off.
- **Smoke suite (staging only, R0-16).** Fill the `smoke` secret:

  ```sh
  put smoke '{"OTP_TEST_CONTACTS":"+919990000001","OTP_TEST_CODE":"<six random digits>","STAFF_TEST_EMAIL":"smoke-staff@brand.example","SES_TEST_INBOX":"smoke-inbox@brand.example"}'
  ```

  Terraform generates `STAFF_TEST_SECRET`, and step 8 writes the smoke client. Identity reads the four test keys from this secret and refuses them anywhere but staging (ADR-0021). Pick a test phone number nobody owns. `SES_TEST_INBOX` must be one of `ses_test_inboxes`.

## 8. Database roles, migrations, service clients, first admin

Every one-off task runs on the cluster, in the private subnets. Set this up once per shell:

```sh
export AWS_PROFILE=staging AWS_REGION=ap-south-1
CLUSTER=$(terraform output -raw cluster_name)
NET="awsvpcConfiguration={subnets=[$(terraform output -json private_subnet_ids | jq -r 'join(",")')],securityGroups=[$(terraform output -raw tasks_security_group_id)],assignPublicIp=DISABLED}"
run() {  # run <task family> [command ...]: runs a one-off task, waits, prints its exit code
  fam=$1; shift
  ov='{}'
  [ $# -gt 0 ] && ov=$(printf '%s\n' "$@" | jq -Rnc --arg n "${fam#staging-}" '{containerOverrides:[{name:$n,command:[inputs]}]}')
  arn=$(aws ecs run-task --cluster "$CLUSTER" --launch-type FARGATE --task-definition "$fam" \
    --network-configuration "$NET" --overrides "$ov" --query 'tasks[0].taskArn' --output text)
  aws ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$arn"
  aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$arn" --query 'tasks[0].containers[0].exitCode'
}
```

Then run these in order. Each must print `0`; its logs are in `/ecs/staging/<name>`.

```sh
run staging-tools                                  # 1. database roles; DATABASE_URL into each secret
for s in identity core-api comms payments; do      # 2. migrations, Identity first
  run staging-$s node dist/migrate.js
done
run staging-tools node dist/provision-service-clients.js   # 3. Identity clients
run staging-core-api node dist/seed-templates.js    # 4. platform message templates
run staging-identity node dist/create-staff.js --email you@brand.example --name "Your Name" --roles admin
run staging-identity node dist/create-staff.js --email smoke-staff@brand.example --name "Smoke Suite" --roles ops,support
```

- **Step 1** needs nothing else to exist.
- **Step 3** needs Identity's tables, so it runs after the migrations. On staging it also creates the smoke suite's client.
- **No secrets printed.** Neither tools script prints a secret; both write straight to Secrets Manager.

## 9. Start the services

```sh
for s in identity core-api comms payments workers ops; do
  aws ecs update-service --cluster "$CLUSTER" --service $s --force-new-deployment >/dev/null
done
aws ecs wait services-stable --cluster "$CLUSTER" --services identity core-api comms payments workers ops
curl -fsS https://identity.api.staging.brand.example/v1/health
```

Sign in at `https://ops.staging.brand.example` as the admin from step 8. Then run the smoke suite against staging (R0-16).

## 10. R0-11 checks

- `terraform plan` in `envs/staging` shows no changes.
- A GitHub Action with `id-token: write` assumes `terraform output deploy_role_arn`, and `aws sts get-caller-identity` prints that role.
- PITR: `aws rds describe-db-instances --db-instance-identifier brand-staging --query 'DBInstances[0].BackupRetentionPeriod'` prints at least `14`. The module refuses anything lower.

Record each result in the R0-11 row of `R0_IMPLEMENTATION_PLAN.md`.

## 11. GitHub settings

`.github/workflows/deploy.yml` lists the variables each GitHub environment needs. All of them come from `terraform output`. For staging, they include `SMOKE_SECRET_ARN`, `ATHENA_WORKGROUP` and `ATHENA_DATABASE`, so that every deploy runs the smoke suite (`pnpm smoke --env=staging`) and rolls back if it fails.
