// What the launch rehearsals share (R1-60, R1-62, TF-31; docs/rehearsals/): the local stack's
// clients, sign-ins (staff through the mock IdP, customers, vendors and sellers by the code
// Identity mails to Mailpit) and staff roles, the mock aggregator's and e-sign provider's signed
// webhooks, uploaded files (proof and site photos, documents), milestone funding, the mails Mailpit
// holds, the clock stand-in for booked times, payouts settled by the mock bank, and the report
// each rehearsal writes. Run after `pnpm smoke`, which onboards the demo vendor and the anchor
// seller and loads the packages and products the rehearsals buy.
import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { createCoreApiClient } from '../packages/contracts/src/clients/core-api/index';
import { createIdentityClient } from '../packages/contracts/src/clients/identity/index';
import { createPaymentsClient } from '../packages/contracts/src/clients/payments/index';
import { localAdminUrl, port, ROOT } from './local-env';
import { check, eventually, sleep } from './smoke-kit';

export type CoreApi = ReturnType<typeof createCoreApiClient>;
export type Payments = ReturnType<typeof createPaymentsClient>;

if (!existsSync(`${ROOT}/.local/env.json`)) {
  process.stderr.write('rehearsal: run `pnpm db:reset`, `pnpm dev` and `pnpm smoke` first.\n');
  process.exit(2);
}
type Env = Record<string, Record<string, string>>;
export const env = JSON.parse(readFileSync(`${ROOT}/.local/env.json`, 'utf8')) as Env;
export const seed = JSON.parse(readFileSync(`${ROOT}/.local/seed.json`, 'utf8')) as {
  smokeClient: { clientId: string; clientSecret: string };
  secondStaff: { email: string; secret: string };
  customerId: string;
  vendorOrgId: string;
  sellerOrgId: string;
};
export const IDENTITY = env.ops?.IDENTITY_URL ?? 'http://localhost:4001';
export const CORE_API = env.ops?.CORE_API_URL ?? 'http://localhost:4002';
export const PAYMENTS = env.ops?.PAYMENTS_URL ?? 'http://localhost:4004';
const OPS = env.ops?.OPS_URL ?? 'http://localhost:3003';
const MAILPIT = `http://localhost:${port('MAILPIT_PORT', 8025)}`;
const MOCK_SECRET = env.payments?.MOCK_WEBHOOK_SECRET ?? '';
/** A 1×1 PNG: enough for a proof photo. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
/** A one-object PDF: Media checks a document by its `%PDF-` signature, which is all it needs. */
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);
const FILES = {
  png: { contentType: 'image/png', bytes: PNG },
  pdf: { contentType: 'application/pdf', bytes: PDF },
} as const;

export const coreApi = (token: string): CoreApi =>
  createCoreApiClient({ baseUrl: CORE_API, getToken: () => token });
export const paymentsApi = (token: string): Payments =>
  createPaymentsClient({ baseUrl: PAYMENTS, getToken: () => token });
const identity = (token?: string) =>
  createIdentityClient({ baseUrl: IDENTITY, ...(token ? { getToken: () => token } : {}) });

/** The day in India, `YYYY-MM-DD`. */
export const istDate = (at: number = Date.now()) =>
  new Date(at + 330 * 60_000).toISOString().slice(0, 10);

/** The sign-in code mails to `address` (other mail to the same person is left alone). */
async function mailIds(address: string): Promise<string[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`);
  return ((await res.json()) as { messages: { ID: string; Subject: string }[] }).messages
    .filter((m) => /code/i.test(m.Subject))
    .map((m) => m.ID);
}

/** A mail as Mailpit keeps it: who it is from, its subject and its text. */
export interface Mail {
  id: string;
  from: { name: string; address: string };
  subject: string;
  text: string;
}

/** Every mail Mailpit holds for `address` (at most its first page, 50), read whole. */
export async function mailsTo(address: string): Promise<Mail[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`);
  const { messages } = (await res.json()) as { messages: { ID: string }[] };
  const read = async ({ ID }: { ID: string }): Promise<Mail> => {
    const message = (await (await fetch(`${MAILPIT}/api/v1/message/${ID}`)).json()) as {
      From: { Name: string; Address: string };
      Subject: string;
      Text: string;
    };
    const from = { name: message.From.Name, address: message.From.Address };
    return { id: ID, from, subject: message.Subject, text: message.Text };
  };
  return Promise.all(messages.map(read));
}

/** A person signed in with the code Identity mails; their session and active organisation. */
export async function otpSession(
  email: string,
): Promise<{ sessionToken: string; activeOrgId: string | null }> {
  const seen = new Set(await mailIds(email));
  const request = () =>
    identity().POST('/v1/auth/otp/request', { body: { kind: 'email', value: email } });
  let challenge = await request();
  const wait = challenge.error?.error.details?.retryAfterSeconds;
  if (typeof wait === 'number') {
    await sleep((wait + 1) * 1000);
    challenge = await request();
  }
  check(challenge.data, `code for ${email}: ${JSON.stringify(challenge.error)}`);
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const fresh = (await mailIds(email)).find((id) => !seen.has(id));
    if (fresh) {
      const { Text } = (await (await fetch(`${MAILPIT}/api/v1/message/${fresh}`)).json()) as {
        Text: string;
      };
      const code = /\b(\d{6})\b/.exec(Text)?.[1];
      check(code, `no code in the mail to ${email}`);
      const session = await identity().POST('/v1/auth/otp/verify', {
        body: { challengeId: challenge.data.challengeId, code, adultDeclared: true },
      });
      check(session.data, `sign-in ${email}: ${JSON.stringify(session.error)}`);
      return {
        sessionToken: session.data.sessionToken,
        activeOrgId: session.data.activeOrgId ?? null,
      };
    }
    await sleep(250);
  }
  throw new Error(`no code mailed to ${email}`);
}

/** A staff member's session, who they are and their roles when it was made. */
export interface StaffSession {
  token: string;
  userId: string;
  roles: string[];
}

/** Staff sign in through the mock IdP; the session token. */
export async function staffToken(): Promise<string> {
  return (await staffSession()).token;
}

/** Staff sign in through the mock IdP, following redirects by hand to keep the cookies. */
export async function staffSession(): Promise<StaffSession> {
  const returnTo = `${OPS}/auth/callback`;
  let url = `${IDENTITY}/v1/auth/staff/start?returnTo=${encodeURIComponent(returnTo)}`;
  const cookies = new Map<string, string>();
  for (let hop = 0; hop < 10; hop += 1) {
    const res = await fetch(url, {
      redirect: 'manual',
      headers: { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const header of res.headers.getSetCookie()) {
      const [name, ...value] = (header.split(';')[0] ?? '').split('=');
      if (name) cookies.set(name.trim(), value.join('='));
    }
    const next = new URL(res.headers.get('location') ?? '', url);
    if (next.href.startsWith(returnTo)) {
      const exchanged = await identity().POST('/v1/auth/staff/exchange', {
        body: { code: next.searchParams.get('code') ?? '' },
      });
      check(exchanged.data, `staff exchange: ${JSON.stringify(exchanged.error)}`);
      const { staff } = exchanged.data;
      return { token: exchanged.data.sessionToken, userId: staff.userId, roles: staff.roles };
    }
    url = next.href;
  }
  throw new Error('staff sign-in did not finish');
}

/** The second Ops member, through Identity's staff test hook (the mock IdP signs in one person). */
export async function secondStaffToken(): Promise<string> {
  return (await secondStaffSession()).token;
}

/** The second Ops member's session (Omar, `seed.secondStaff`): who they are, and their roles. */
export async function secondStaffSession(): Promise<StaffSession> {
  const res = await fetch(`${IDENTITY}/v1/auth/staff/test-session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-staff-test-secret': seed.secondStaff.secret },
    body: JSON.stringify({ email: seed.secondStaff.email }),
  });
  const body = (await res.json()) as {
    sessionToken?: string;
    staff?: { userId: string; roles: string[] };
  };
  check(res.ok && body.sessionToken && body.staff, `second staff sign-in: HTTP ${res.status}`);
  return { token: body.sessionToken, userId: body.staff.userId, roles: body.staff.roles };
}

const STAFF_ROLES = ['admin', 'finance', 'support', 'ops'] as const;
type StaffRole = (typeof STAFF_ROLES)[number];
const isStaffRole = (role: string): role is StaffRole =>
  (STAFF_ROLES as readonly string[]).includes(role);

/**
 * A staff member's roles set by an admin (Identity's `roles:assign`, audited). Services cache a
 * session's permissions for a minute, so whoever's roles change signs in again before using them.
 */
export async function setStaffRoles(
  adminToken: string,
  userId: string,
  roles: readonly string[],
): Promise<void> {
  const set = await identity(adminToken).PUT('/admin/staff/{userId}/roles', {
    params: { path: { userId } },
    body: { roles: [...new Set(roles)].filter(isStaffRole) },
  });
  check(set.data, `roles of ${userId}: ${JSON.stringify(set.error)}`);
}

/** Payments as the smoke service client: reads holds and payouts, releases scheduled holds. */
export async function serviceToken(): Promise<string> {
  const res = await identity().POST('/internal/service-token', { body: seed.smokeClient });
  check(res.data, `service token refused: ${JSON.stringify(res.error)}`);
  return res.data.accessToken;
}

/** The demo user, in the given organisation (smoke's vendor and customer). */
export async function memberSession(email: string, orgId: string): Promise<string> {
  const session = await otpSession(email);
  if (session.activeOrgId !== orgId) {
    const switched = await identity(session.sessionToken).POST('/v1/me/active-org', {
      body: { orgId },
    });
    check(switched.data, `active organisation ${orgId}: ${JSON.stringify(switched.error)}`);
  }
  return session.sessionToken;
}

/** A new person who opens an organisation of `kind` and makes it active (self-serve sign-up). */
export async function newOrganisation(
  email: string,
  kind: 'seller' | 'vendor',
  displayName: string,
): Promise<{ token: string; orgId: string }> {
  const session = await otpSession(email);
  let orgId = session.activeOrgId;
  if (!orgId) {
    const org = await identity(session.sessionToken).POST('/v1/orgs', {
      body: { kind, displayName },
    });
    check(org.data, `organisation for ${email}: ${JSON.stringify(org.error)}`);
    orgId = org.data.id;
    const active = await identity(session.sessionToken).POST('/v1/me/active-org', {
      body: { orgId },
    });
    check(active.data, `active organisation: ${JSON.stringify(active.error)}`);
  }
  return { token: session.sessionToken, orgId };
}

/** Where the rehearsals' customers live: Indiranagar, a PIN code the demo vendor serves. */
export const SITE = { city: 'Bengaluru', stateCode: 'KA', pincode: '560038' } as const;

/** A customer's Bengaluru site, saved in Identity; its id. */
export async function siteAddress(token: string, n: number): Promise<string> {
  const saved = await identity(token).POST('/v1/me/addresses', {
    body: {
      label: `Rehearsal site ${n}`,
      line1: `${n}, 4th Cross, Indiranagar`,
      ...SITE,
      contactName: `Rehearsal Customer ${n}`,
    },
  });
  check(saved.data, `address: ${JSON.stringify(saved.error)}`);
  return saved.data.id;
}

/** Sends an event as the mock aggregator signs it. */
export async function aggregator(event: Record<string, unknown>): Promise<void> {
  const body = JSON.stringify({ id: `evt_rh_${randomUUID()}`, type: event.type, data: event });
  const timestamp = String(Date.now());
  const signature = createHmac('sha256', MOCK_SECRET).update(`${timestamp}.${body}`).digest('hex');
  const res = await fetch(`${PAYMENTS}/v1/webhooks/mock`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mock-timestamp': timestamp,
      'x-mock-signature': signature,
    },
    body,
  });
  const json = (await res.json()) as { outcome?: string };
  check(json.outcome === 'processed', `webhook ${String(event.type)}: ${JSON.stringify(json)}`);
}

/**
 * The customer funds a milestone through checkout and the mock aggregator captures what checkout
 * asked for: the milestone, the platform's fee and its GST, less any credit the project holds (an
 * inspection fee paid earlier, TF-13). Returns once the milestone reads `funded`.
 */
export async function fundMilestone(
  customer: CoreApi,
  projectId: string,
  milestoneId: string,
  label: string,
): Promise<void> {
  const funded = await customer.POST('/v1/projects/{id}/milestones/{milestoneId}/fund', {
    params: { path: { id: projectId, milestoneId }, header: { 'idempotency-key': randomUUID() } },
    body: {},
  });
  check(funded.data, `${label} funding: ${JSON.stringify(funded.error)}`);
  const m = funded.data.milestone;
  const asked =
    BigInt(m.amountPaise) + BigInt(m.feePaise) + BigInt(m.feeGstPaise) - BigInt(m.creditPaise);
  await aggregator({
    type: 'payment.captured',
    providerOrderRef: String(funded.data.checkout['orderRef']),
    providerPaymentRef: `pay_rh_${randomUUID()}`,
    amountPaise: String(asked),
    method: 'upi',
  });
  await eventually(`${label} funded`, async () => {
    const { data } = await customer.GET('/v1/projects/{id}/milestones', {
      params: { path: { id: projectId } },
    });
    return data?.milestones.find((row) => row.id === milestoneId)?.status === 'funded'
      ? true
      : undefined;
  });
}

/** Both parties sign a contract through the mock e-sign provider's signed webhook. */
export async function signedByBoth(contractId: string): Promise<void> {
  const at = new Date().toISOString();
  const body = JSON.stringify({
    items: ['customer', 'vendor'].map((role) => ({
      envelopeRef: `env_${contractId}`,
      role,
      outcome: 'signed',
      at,
    })),
  });
  const secret = env['core-api']?.ESIGN_WEBHOOK_SECRET ?? '';
  const res = await fetch(`${CORE_API}/v1/webhooks/esign/mock`, {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/json',
      'x-mock-signature': createHmac('sha256', secret).update(body).digest('hex'),
    },
  });
  check(res.ok, `e-sign webhook: ${res.status} ${await res.text()}`);
}

/** A proof photo uploaded by an organisation's member; its media id. */
export async function proofPhoto(client: CoreApi, orgId: string): Promise<string> {
  return uploadFile(client, 'proof_photo', 'png', orgId);
}

/** What the rehearsals upload: proofs, a customer's site photos, and documents (`attachment`). */
export type UploadPurpose = 'proof_photo' | 'site_photo' | 'attachment';

/**
 * A file uploaded through Media as the apps do (signed upload, PUT to S3, complete): a 1×1 PNG
 * or a one-page PDF, the customer's own without `orgId`, else the organisation's; its media id.
 */
export async function uploadFile(
  client: CoreApi,
  purpose: UploadPurpose,
  kind: keyof typeof FILES,
  orgId?: string,
): Promise<string> {
  const file = FILES[kind];
  const upload = await client.POST('/v1/media/uploads', {
    body: {
      purpose,
      contentType: file.contentType,
      sizeBytes: file.bytes.byteLength,
      ...(orgId ? { orgId } : {}),
    },
  });
  check(upload.data, `${purpose} upload: ${JSON.stringify(upload.error)}`);
  const put = await fetch(upload.data.upload.url, {
    method: 'PUT',
    headers: upload.data.upload.headers,
    body: file.bytes,
  });
  check(put.ok, `${purpose} to S3: HTTP ${put.status}`);
  const done = await client.POST('/v1/media/{mediaId}/complete', {
    params: { path: { mediaId: upload.data.id } },
  });
  check(done.data, `${purpose} complete: ${JSON.stringify(done.error)}`);
  return upload.data.id;
}

/**
 * The booked time arrives (as scripts/smoke-quick-jobs.ts does): a vendor completes a quick job no
 * earlier than 30 minutes before its time, and a rehearsal cannot wait for the slot, so the job and
 * its booking are moved to start now in the local database, without triggers.
 */
export async function startNow(jobId: string): Promise<void> {
  const client = new pg.Client({ connectionString: localAdminUrl('rehearsal') });
  await client.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(
      `with job as (
         select booking_id, starts_at - now() as shift from core_api.quick_jobs where id = $1
       ), booking as (
         update core_api.scheduling_bookings b
            set starts_at = b.starts_at - job.shift, ends_at = b.ends_at - job.shift,
                blocked_from = b.blocked_from - job.shift, blocked_until = b.blocked_until - job.shift
           from job where b.id = job.booking_id
       )
       update core_api.quick_jobs set starts_at = now() where id = $1`,
      [jobId],
    );
    await client.query('commit');
  } finally {
    await client.end();
  }
}

export interface PayoutTiming {
  holdId: string;
  payoutId: string;
  /** When the work or order was approved (or delivered and released) and the hold released. */
  releasedAt: string;
  settledAt: string;
  amountPaise: string;
}

/**
 * The hold's payout, settled by the mock bank as the aggregator reports a transfer; when it was
 * created (at release) and settled. The rehearsal stands in for the bank, at once.
 */
export async function settlePayout(payments: Payments, holdId: string): Promise<PayoutTiming> {
  const payout = await eventually(
    `payout of ${holdId}`,
    async () => {
      const { data } = await payments.GET('/v1/holds/{holdId}/payouts', {
        params: { path: { holdId } },
      });
      const first = data?.payouts[0];
      return first?.providerTransferRef ? first : undefined;
    },
    60_000,
  );
  if (payout.status !== 'settled') {
    await aggregator({
      type: 'transfer.settled',
      payoutId: payout.id,
      providerTransferRef: payout.providerTransferRef,
    });
  }
  const settled = await eventually(
    `payout ${payout.id} settled`,
    async () => {
      const { data } = await payments.GET('/v1/holds/{holdId}/payouts', {
        params: { path: { holdId } },
      });
      const first = data?.payouts[0];
      return first?.status === 'settled' ? first : undefined;
    },
    60_000,
  );
  const s = settled as unknown as Record<string, string | undefined>;
  return {
    holdId,
    payoutId: settled.id,
    releasedAt: s['createdAt'] ?? '',
    settledAt: s['settledAt'] ?? s['updatedAt'] ?? new Date().toISOString(),
    amountPaise: s['amountPaise'] ?? '0',
  };
}

/** The one hold Payments keeps for a record (a milestone, a job, an order). */
export async function holdOf(payments: Payments, purposeRef: string) {
  return eventually(`hold of ${purposeRef}`, async () => {
    const { data } = await payments.GET('/v1/holds', { params: { query: { purposeRef } } });
    return data?.holds[0];
  });
}

/** Working days (Monday to Saturday, as Indian banks settle) between two instants, in IST. */
export function workingDaysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  let days = 0;
  for (let at = from; istDate(at) < istDate(to); at += 86_400_000) {
    const weekday = new Date(at + 86_400_000 + 330 * 60_000).getUTCDay();
    if (weekday !== 0) days += 1;
  }
  return days;
}

/**
 * Daily reconciliation of `runDate` as Finance: the aggregator's settlement report imported (the
 * mock keeps one of what it did on a rehearsal's stack), the run, then every break still open.
 */
export async function reconcile(asFinance: Payments, runDate: string) {
  const imported = await asFinance.POST('/v1/settlement-reports/import', {
    body: { reportDate: runDate },
  });
  check(imported.data, `settlement report of ${runDate}: ${JSON.stringify(imported.error)}`);
  const run = await asFinance.POST('/v1/reconciliation/run', { body: { runDate } });
  check(run.data, `reconciliation of ${runDate}: ${JSON.stringify(run.error)}`);
  const open = await asFinance.GET('/v1/reconciliation/breaks', {
    params: { query: { status: 'open' } },
  });
  check(open.data, `breaks: ${JSON.stringify(open.error)}`);
  return { lines: imported.data.lineCount, run: run.data, open: open.data.breaks };
}

/** Writes the rehearsal's measures for its report, beside the run's other local files. */
export function writeReport(name: string, report: unknown): string {
  const dir = `${ROOT}/.local/rehearsal`;
  mkdirSync(dir, { recursive: true });
  const file = `${dir}/${name}.json`;
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  return file;
}

/** Runs `work` over `items` with at most `limit` at once, in order of their results. */
export async function inBatches<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await work(items[index]!, index);
    }
  });
  await Promise.all(lanes);
  return results;
}
