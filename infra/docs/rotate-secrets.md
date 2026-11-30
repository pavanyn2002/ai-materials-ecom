# Rotate secrets

What each secret is, how to rotate it, and what users notice (R0-11, ADR-0019). The shell set-up (`put`, `run`, `CLUSTER`) is in [bootstrap.md](bootstrap.md), steps 7 and 8. Rotate one service at a time, and finish each rotation with a deployment:

```sh
redeploy() { aws ecs update-service --cluster "$CLUSTER" --service "$1" --force-new-deployment >/dev/null \
  && aws ecs wait services-stable --cluster "$CLUSTER" --services "$1"; }
```

Tasks read their secrets only at start. Until the new tasks are healthy, the old ones still hold the old values.

| Secret | Where | Rotate when | How |
|---|---|---|---|
| Database role password | `<env>/db/<schema>_rw` and `DATABASE_URL` in `<env>/<service>` | Yearly, a leak, or someone with access leaves | [Database roles](#database-roles) |
| Database master password | RDS-managed secret | Automatically, every 7 days | Nothing to do (see below) |
| Identity client secret | `<SERVICE>_CLIENT_ID` / `_SECRET` in `<env>/<service>` | Yearly or a leak | [Service clients](#service-clients) |
| Identity signing key | `IDENTITY_SIGNING_KEY` | A leak only | [Signing key](#signing-key) |
| Razorpay keys, webhook secret | `RAZORPAY_*` in `<env>/payments` | The PA's schedule or a leak | [Provider credentials](#provider-credentials) |
| Staff sign-in client | `STAFF_SSO_CLIENT_*` in `<env>/identity` | Yearly or a leak | [Provider credentials](#provider-credentials) |
| Sentry DSN | `SENTRY_DSN` | A leak only | [Provider credentials](#provider-credentials) |
| Staging test hooks | `OTP_TEST_CODE`, `STAFF_TEST_SECRET` in `<env>/smoke` | Monthly, or after anyone with staging access leaves | Generate a new value, `put smoke '{...}'`, `redeploy identity`. The next deploy's smoke suite reads the new value |
| Identity HMAC and data keys, Comms HMAC key | `IDENTITY_HMAC_KEY`, `IDENTITY_DATA_KEY`, `COMMS_HMAC_KEY` | **Cannot be rotated in R0** | [Keys that cannot rotate yet](#keys-that-cannot-rotate-yet) |

## Database roles

```sh
run staging-tools node dist/provision-database.js payments   # prints 0
redeploy payments
```

The tools task makes this change:
- it sets a new password on `payments_rw`;
- it writes that password to the proxy's secret;
- it merges the new `DATABASE_URL` into the service's secret.

Connections the proxy already holds keep working. New ones from the old tasks fail until the redeploy finishes, so expect a minute or two of errors on that service.

> shortcut: a short error window per rotation. Do it at a quiet hour. A rotation with no window needs two roles per service, used alternately; upgrade when prod traffic makes the window unacceptable.

## Database master password

RDS rotates the master secret itself, and the proxy reads the current value. The tools task reads it each time it runs. To rotate now, for example after a leak:

```sh
aws secretsmanager rotate-secret --secret-id "$(terraform output -raw db_master_secret_arn)"
```

## Service clients

```sh
run staging-tools node dist/provision-service-clients.js payments
redeploy payments
```

The client keeps its id and gets a new secret, and the old secret stops working at once. The running tasks hold service tokens that stay valid for up to 15 minutes, so redeploy straight away. Identity records each rotation in its audit log as `service_client.rotated`.

## Signing key

Rotate only after a suspected leak. Identity publishes one key, so a rotation signs everyone out.

```sh
KEY=$(openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 | openssl pkcs8 -topk8 -nocrypt | base64 -w0)
put identity "{\"IDENTITY_SIGNING_KEY\":\"$KEY\"}"; unset KEY
redeploy identity
for s in core-api comms payments workers ops; do redeploy $s; done   # drop cached JWKS and tokens
```

After this, everything signed with the old key fails:
- Customers and staff sign in again.
- Services fetch new service tokens on their next call.

> shortcut: one key at a time. Publishing the next key in the JWKS before signing with it would make rotation invisible to users. Add that when routine rotation is wanted.

## Provider credentials

1. Create the new credential in the provider's console:
   - Razorpay: Dashboard → API keys, and the webhook's secret.
   - Google: the OAuth client's secret.
   - Sentry: the project's client keys.
2. Merge it into the secret, for example `put payments '{"RAZORPAY_KEY_SECRET":"…"}'`.
3. Run `redeploy <service>`.
4. Revoke the old credential in the console.

For the Razorpay webhook secret, change it in the dashboard and in the secret together. Webhooks that fail during the gap are retried by Razorpay.

## Provider instances from the console

A provider instance (Settings → Customise → Provider instance, docs/design/adaptability.md §8) names its secrets; it never holds them. Each is a JSON object in Secrets Manager under `<APP_ENV>/providers/<kind>/<instance>` (`production/…` in prod, `staging/…` in staging), holding the keys the adapter lists (the console's providers page shows them) and `WEBHOOK_SECRET` for an adapter that takes webhooks, either in the same secret or in the one `webhookSecretRef` names (`…/<instance>/webhook`). Terraform lets each service's task role read only its own kinds' names. An adapter whose endpoint is a setting binds its credentials to a host in the secret: the GSP's secret holds `EINVOICE_GSP_HOST` (`host[:port]` of its API), and an instance whose `baseUrl` names another host is refused.

To add one:

1. Create the secret, for example `aws secretsmanager create-secret --name production/providers/logistics/acme --secret-string '{"WEBHOOK_SECRET":"…"}'`.
2. Draft the instance in the console with that name as `secretRef` (or `webhookSecretRef`), run its test, and have a second admin activate it within 24 hours of the passed test.

A payments aggregator instance (`payments`) also needs its payees: it takes no intents until every active payee has an activated linked account there (adaptability.md §8.2, D41). Before a second aggregator's instance is activated, register its webhook URL (`/v1/webhooks/<instance>` on Payments) with that aggregator; for an SMS or WhatsApp instance, register its DLT or WhatsApp templates at it before it takes messages.

To rotate one, put a new version (`aws secretsmanager put-secret-value --secret-id production/providers/logistics/acme --secret-string '{…}'`), then run the instance's test again from the console. The services read the new value within five minutes; no redeploy. Revoke the old credential at the provider after that.

## Keys that cannot rotate yet

- `IDENTITY_HMAC_KEY` makes the lookup hashes of phone numbers and emails.
- `IDENTITY_DATA_KEY` encrypts stored contact details.
- `COMMS_HMAC_KEY` hashes delivery addresses.

Changing any of them makes existing rows unreadable or unfindable. Rotating them needs key versions and a re-encryption job, which R0 does not have; it is an R1 backlog item.

If one of these keys leaks, treat it as a security incident. Contact the owner first, and do not change the key in place.
