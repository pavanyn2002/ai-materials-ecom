// `pnpm smoke --env=staging` (R0-16): the exit-gate checks against a deployed environment through
// its public URLs. It uses the staging-only hooks: OTP test contacts with a fixed code, the staff
// test sign-in, and the smoke service client. deploy.yml fills the environment from the
// `<env>/smoke` secret and Terraform outputs; nothing here works against production.
//  1. A customer signs in with OTP; staff sign-in starts at the IdP with PKCE; the test staff
//     member signs in.
//  2. The customer creates an organisation and invites a member; the invite is in the audit log.
//  3. The smoke client creates a payment intent at the aggregator (Razorpay test mode).
//  4. Communications emails the SES test inbox and SES reports it delivered.
//  5. Analytics events from the last day are queryable in Athena.
import { randomUUID } from 'node:crypto';
import {
  AthenaClient,
  GetQueryExecutionCommand,
  GetQueryResultsCommand,
  StartQueryExecutionCommand,
} from '@aws-sdk/client-athena';
import { createCommsClient } from '../packages/contracts/src/clients/comms/index';
import { createIdentityClient } from '../packages/contracts/src/clients/identity/index';
import { createPaymentsClient } from '../packages/contracts/src/clients/payments/index';
import { check, eventually, sleep, step } from './smoke-kit';

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`smoke --env=staging needs ${name}`);
  return value;
};

const URLS = JSON.parse(need('PUBLIC_URLS')) as Record<string, string>;
const url = (name: string) => {
  const value = URLS[name];
  if (!value) throw new Error(`PUBLIC_URLS has no ${name}`);
  return value;
};
const IDENTITY = url('identity');
const PAYMENTS = url('payments');
const COMMS = url('comms');
const OPS = url('ops');
const TEST_PHONE = need('OTP_TEST_CONTACTS')
  .split(',')
  .map((value) => value.trim())
  .find((value) => value.startsWith('+'));
const OTP_CODE = need('OTP_TEST_CODE');
const SMOKE_CLIENT = {
  clientId: need('SMOKE_CLIENT_ID'),
  clientSecret: need('SMOKE_CLIENT_SECRET'),
};
const SES_INBOX = need('SES_TEST_INBOX');
const skipped: string[] = [];

async function customerSignIn() {
  check(TEST_PHONE, 'OTP_TEST_CONTACTS has no phone number');
  const identity = createIdentityClient({ baseUrl: IDENTITY });
  let requested = await identity.POST('/v1/auth/otp/request', {
    body: { kind: 'phone', value: TEST_PHONE },
  });
  // The previous run may be inside the 30-second resend cooldown.
  if (requested.response.status === 429) {
    await sleep(31_000);
    requested = await identity.POST('/v1/auth/otp/request', {
      body: { kind: 'phone', value: TEST_PHONE },
    });
  }
  check(requested.data, `OTP request: ${JSON.stringify(requested.error)}`);
  const verified = await identity.POST('/v1/auth/otp/verify', {
    body: { challengeId: requested.data.challengeId, code: OTP_CODE, adultDeclared: true },
  });
  check(verified.data, `OTP verify: ${JSON.stringify(verified.error)}`);
  return verified.data;
}

async function staffSignIn() {
  const returnTo = `${OPS}/auth/callback`;
  const start = await fetch(
    `${IDENTITY}/v1/auth/staff/start?returnTo=${encodeURIComponent(returnTo)}`,
    { redirect: 'manual' },
  );
  const location = new URL(start.headers.get('location') ?? '', IDENTITY);
  check(
    start.status === 302 &&
      location.host !== new URL(IDENTITY).host &&
      location.searchParams.get('code_challenge_method') === 'S256' &&
      location.searchParams.get('state'),
    `staff sign-in did not start at the IdP: HTTP ${start.status} to ${location.origin}`,
  );
  step(`staff sign-in starts at ${location.host} with PKCE`);

  const session = await fetch(`${IDENTITY}/v1/auth/staff/test-session`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-staff-test-secret': need('STAFF_TEST_SECRET'),
    },
    body: JSON.stringify({ email: need('STAFF_TEST_EMAIL') }),
  });
  const body = (await session.json()) as { sessionToken?: string; staff?: { roles: string[] } };
  check(session.ok && body.sessionToken, `staff test sign-in: HTTP ${session.status}`);
  step(`test staff member signed in (${body.staff?.roles.join(', ')})`);
  return body.sessionToken;
}

async function serviceToken() {
  const res = await createIdentityClient({ baseUrl: IDENTITY }).POST('/internal/service-token', {
    body: SMOKE_CLIENT,
  });
  check(res.data, `service token refused: ${JSON.stringify(res.error)}`);
  return res.data.accessToken;
}

async function athenaEventCount(): Promise<number> {
  const athena = new AthenaClient({});
  const database = need('ATHENA_DATABASE');
  const { QueryExecutionId: id } = await athena.send(
    new StartQueryExecutionCommand({
      WorkGroup: need('ATHENA_WORKGROUP'),
      QueryString: `SELECT count(*) FROM "${database}".events WHERE dt >= date_format(current_date - interval '1' day, '%Y-%m-%d')`,
    }),
  );
  check(id, 'Athena did not start the query');
  const state = await eventually(
    'the Athena query',
    async () => {
      const { QueryExecution } = await athena.send(
        new GetQueryExecutionCommand({ QueryExecutionId: id }),
      );
      const current = QueryExecution?.Status?.State;
      return current === 'QUEUED' || current === 'RUNNING' ? undefined : QueryExecution?.Status;
    },
    60_000,
    2_000,
  );
  check(state.State === 'SUCCEEDED', `Athena query ${state.State}: ${state.StateChangeReason}`);
  const results = await athena.send(new GetQueryResultsCommand({ QueryExecutionId: id }));
  return Number(results.ResultSet?.Rows?.[1]?.Data?.[0]?.VarCharValue ?? 0);
}

process.stdout.write('smoke: staging\n');
try {
  const customer = await customerSignIn();
  step('customer signed in with OTP (staging test contact)');
  const staffToken = await staffSignIn();

  const asCustomer = createIdentityClient({
    baseUrl: IDENTITY,
    getToken: () => customer.sessionToken,
  });
  const org = await asCustomer.POST('/v1/orgs', {
    body: { kind: 'household', displayName: `Smoke ${new Date().toISOString().slice(0, 10)}` },
  });
  check(org.data, `create org: ${JSON.stringify(org.error)}`);
  const invite = await asCustomer.POST('/v1/orgs/{orgId}/members/invite', {
    params: { path: { orgId: org.data.id } },
    body: { kind: 'email', value: SES_INBOX, role: 'member' },
  });
  check(invite.data, `invite: ${JSON.stringify(invite.error)}`);
  step('customer created an organisation and invited a member');

  const asStaff = createIdentityClient({ baseUrl: IDENTITY, getToken: () => staffToken });
  const audit = await asStaff.GET('/admin/audit', {
    params: { query: { aggregateType: 'membership', aggregateId: invite.data.id } },
  });
  check(
    audit.data?.entries.some((entry) => entry.action === 'membership.invited'),
    `invite missing from the audit log: ${JSON.stringify(audit.data ?? audit.error)}`,
  );
  step('the invite is in the audit log Ops reads');

  const token = await serviceToken();
  const payments = createPaymentsClient({ baseUrl: PAYMENTS, getToken: () => token });
  const intent = await payments.POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: {
      customerRef: customer.user.id as `usr_${string}`,
      purpose: 'milestone',
      purposeRef: `smoke_${Date.now()}`,
      amountPaise: '100000',
    },
  });
  check(intent.data, `intent: ${JSON.stringify(intent.error)}`);
  check(
    intent.data.intent.providerOrderRef?.startsWith('order_'),
    `not a Razorpay order: ${intent.data.intent.providerOrderRef}`,
  );
  step(`payment intent created at the aggregator (${intent.data.intent.providerOrderRef})`);
  skipped.push(
    'capture, hold, release and payout: one manual Razorpay test payment per release (docs/r0-exit-gate.md)',
  );

  const comms = createCommsClient({ baseUrl: COMMS, getToken: () => token });
  const sent = await comms.POST('/internal/send', {
    body: {
      templateKey: 'session.new_device',
      to: { kind: 'email', value: SES_INBOX },
      variables: { at: new Date().toISOString() },
      dedupeKey: `smoke-${randomUUID()}`,
    },
  });
  check(sent.data?.status === 'sent', `send: ${JSON.stringify(sent.data ?? sent.error)}`);
  const asStaffComms = createCommsClient({ baseUrl: COMMS, getToken: () => staffToken });
  const notificationId = sent.data.notificationId;
  await eventually(
    'SES to report the email delivered',
    async () => {
      const { data } = await asStaffComms.GET('/admin/notifications/{notificationId}', {
        params: { path: { notificationId } },
      });
      return data?.deliveries.find((d) => d.channel === 'email' && d.deliveredAt) ?? undefined;
    },
    180_000,
    5_000,
  );
  step(`SES delivered an email to ${SES_INBOX}`);

  const events = await athenaEventCount();
  check(events > 0, 'no analytics events in Athena since yesterday');
  step(`${events} analytics events in Athena since yesterday`);

  for (const item of skipped) process.stdout.write(`  - skipped: ${item}\n`);
  step(`smoke run finished${skipped.length ? ` (${skipped.length} skipped)` : ''}`);
} catch (error) {
  process.stderr.write(`  ✗ ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
