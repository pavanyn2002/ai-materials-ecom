# Security incidents

Four cases that need their own steps: a compromised account, a leaked secret, suspicious OTP traffic, and vendor fraud. Declare the incident first ([README.md](README.md#declare-an-incident)). If personal data may have been seen by anyone who should not see it, run [personal-data-breach.md](personal-data-breach.md) alongside this; its clocks start when we notice.

Identity's admin routes are on its public host and need a staff session with the right permission. Ops has no buttons yet for disabling staff or ending a customer's sessions (**Owner**: add them to Ops). Until then, an admin calls the route directly:

```sh
IDENTITY=https://identity.api.brand.example       # staging: https://identity.api.staging.brand.example
read -rs STAFF_TOKEN                              # your own Ops session token (the ops_session cookie); not echoed
call() { curl -fsS -X POST "$IDENTITY$1" -H "Authorization: Bearer $STAFF_TOKEN"; echo; }
```

The token is a password. Never paste it into the incident record. When done, sign out of Ops: that ends the session.

## Compromised staff account

**Signs.**
- An action nobody recognises in Ops `/audit` (sources `identity`, `core`, `payments`; filter by `actorId`).
- A staff member reports a lost laptop or phone.
- Google Workspace flags a suspicious sign-in.
- Money actions nobody asked for in `/finance/approvals` or `/finance/entries`.

**Steps.**
1. **Disable the account.** This ends every session at once and is audited (`staff.disabled`). Needs `staff:manage`, which only admins hold.

   ```sh
   call /admin/staff/<usr_…>/disable
   ```

   - Identity refuses to disable the last active admin.
   - To keep someone working with fewer rights, change their roles in Ops `/admin/staff` instead (`PUT /admin/staff/:userId/roles`). A change takes effect on their next request.
2. **Lock the identity provider.** In Google Workspace: suspend the user, sign out their sessions, reset the password and second factor. Staff sign-in relies on Workspace's 2-step verification (ADR-0006), so ask how the second factor was passed. **Owner** (Workspace admin).
3. **Close other access.** AWS (IAM Identity Center or keys), GitHub, Razorpay's dashboard, the SES and messaging consoles. **Owner.**
4. **Review what the account did,** in Ops `/audit` for each source, from the first suspicious action:
   - reject anything it proposed that still waits for approval (`/finance/approvals`);
   - for anything it approved, follow the [money rules](incident-response.md#money-rules): a reversal through `/finance/entries`, never a database edit;
   - for record reads (searches, files opened), go to the breach runbook.
5. **Rotate what it could read.** A staff session cannot read service secrets. An admin with AWS access could: see [Leaked secret](#leaked-secret).

## Compromised customer or vendor account

- **End every session.** Support and Admin hold `users:sessions:revoke`:

  ```sh
  call /admin/users/<usr_…>/sessions/revoke-all
  ```

- **Block the account.** Admin only (`users:suspend`). Suspending also ends every session; `/reactivate` undoes it:

  ```sh
  call /admin/users/<usr_…>/suspend
  ```

- **Contact changes.** A changed phone or email needs a step-up code to an existing contact first (`docs/design/identity.md`). If the attacker changed one anyway, treat it as a breach.

## Leaked secret

Rotate it by [rotate-secrets.md](../../infra/docs/rotate-secrets.md), one service at a time, and record which and when in the timeline.

| What leaked | First move |
|---|---|
| A database role password, a service client secret | Rotate and redeploy that service |
| `IDENTITY_SIGNING_KEY` | Rotate. This signs everyone out, customers and staff alike |
| Razorpay keys or the webhook secret | Rotate in the dashboard and the secret together; tell Razorpay. Then check for refunds or transfers that did not come from the ledger: run reconciliation |
| The staff sign-in client secret | Rotate in Google, then redeploy Identity |
| `IDENTITY_HMAC_KEY`, `IDENTITY_DATA_KEY`, `COMMS_HMAC_KEY` | Cannot be rotated in place (R0 limit). Call the owner and leave them unchanged; treat a leak as a breach of contact details |
| AWS access keys | Deactivate them in IAM, then read CloudTrail for what they did. **Owner** |
| A secret pushed to Git | Rotate it. Removing it from history is not enough: it may have been copied. The pre-commit hook and CI's gitleaks scan should have stopped it; add the case to the review |

## Suspicious OTP traffic

**Signs.**
- WAF `BlockedRequests` rising for the rule `brand-<env>-otp-rate`.
- Many `OTP_INVALID` or `OTP_LOCKED` codes on the `platform/identity OtpVerifyFailed` metric (verification failures, by `code`). The `brand-<env>-otp-failure-spike` alarm cannot fire as built ([on-call.md](on-call.md#otp-failure-spike-brand-env-otp-failure-spike)).
- The SMS bill jumping.

**The limits already in place.**

| Layer | Limit |
|---|---|
| WAF, `/v1/auth/otp/*` | 100 requests per IP per 5 minutes, then 429 `RATE_LIMITED` |
| WAF, `/v1/auth/*` | 300 requests per IP per 5 minutes |
| Identity, per route | 60 requests a minute (burst guard) |
| Identity, per code | 5 attempts, a 5-minute life, newest code only; then `OTP_LOCKED` |
| Identity, per contact | 5 codes per 15 minutes |
| Identity, per IP | 20 codes per hour |

**Find the source.** In CloudWatch Logs Insights, on `aws-waf-logs-brand-<env>`:

```text
fields httpRequest.clientIp as ip, action
| filter httpRequest.uri like /^\/v1\/auth\/otp\//
| stats count(*) as requests by ip, action
| sort requests desc
| limit 20
```

**Mitigate.**
- **One source, or a few.** In the WAF console, block the addresses with an IP set rule. This is a console change, and Terraform removes it on the next apply. Record it, and move it into `infra/terraform/modules/waf` (**Owner**).
- **Many sources.** Lower `otp_limit_per_5min` in the WAF module (**Owner**). Consider a captcha after repeated failures, which the threat model keeps for when abuse appears (`docs/security/threat-model-identity.md`).
- **Codes guessed right.** If any account was taken over, end its sessions (above) and go to the breach runbook.
- **Never** raise `OTP_IP_MAX_PER_HOUR` in production: config refuses it.

## Vendor fraud

**Signs.**
- Progress photos from another site.
- A customer saying the vendor asked for payment outside {Brand}.
- KYC or background-check findings that do not match.
- Several disputes against one vendor.
- A report from Razorpay.

**Steps.**
1. **Freeze the money.**
   - Dispute each of the vendor's holds that is still `held`, in Ops `/finance/holds/:id`. Auto-release stops, and a dispute wins over a release already due (ADR-0011).
2. **Stop new work.** Suspend the party in Ops `/queues/network/:orgId` (decision `suspend`, with a note). A suspended party gets no new work.
3. **End their sessions:** `call /admin/users/<usr_…>/sessions/revoke-all` for each member of the vendor's organisation.
4. **Payouts already sent cannot be clawed back in R1** (ADR-0011, ADR-0012). Tell Razorpay at once. Ask what it can do with the linked account and with transfers not yet settled.
5. **Refund customers** through the normal flow: a refund of a disputed hold needs two Finance people ([money rules](incident-response.md#money-rules)).
6. **Keep the evidence:** photos, messages, audit rows, the ticket.
7. **Outside parties.** A police complaint or a report to the background-check provider is the owner's call, with counsel.
