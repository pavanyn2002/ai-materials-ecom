// `pnpm smoke --env=local` (R0-14; `--env=staging` runs scripts/smoke-staging.ts, R0-16): drives
// the running platform end to end through its public APIs. Each step prints a line; the first
// failure stops the run.
//  1. Staff sign in through the IdP (OIDC) and read the staff list.
//  2. The demo vendor signs in by OTP and applies through Vendor Network (R1-04): PAN and GSTIN
//     checks, a consented background check, Ops' approval, then its payout account through
//     Payments, which the aggregator activates.
//  3. A customer payment is captured into a hold; the customer gets an email.
//  4. The hold is released with a breakdown; the payout settles; the vendor gets an email.
//  5. An image goes through S3 and workers, a PDF is rendered, and Ops publishes a catalogue
//     product with that image, read back from the storefront (R1-05) and found by search with a
//     typo when the local OpenSearch runs (R1-06).
//  6. Staff sign in to the CMS and publish a service page; web renders it with structured data,
//     follows edits and renames, lists it in the sitemap, and attributes a campaign (R1-44).
//  7. A user books a video consultation in an Ops calendar and is emailed through Comms (R1-07).
//  8. A WhatsApp template is approved, and a customer's message reaches the inbox (R1-08).
// Then CRM leads, and the products' journeys: Projects' package quote, contract, milestones and
// quick jobs; Materials' seller, marketplace orders and search; a project's materials order.
//
// Per edition (docs/design/editions.md §7, `smokeEdition`): the shared steps (1, the media and PDF
// of 5, 7, 8, the campaign, CRM, web push) run always; the Projects steps (2 to 4, which pay the
// demo vendor for a quick job, the CMS's service page of 6, templates, packages, projects,
// milestones, quick jobs) with Projects; the Materials steps (the catalogue product of 5, the
// anchor seller, the marketplace and search, which carry Materials' own money path) with
// Materials; the project's materials order, which needs both, only in Combined. Combined runs
// every step, in this order.
import { createECDH, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ATTRIBUTION_COOKIE,
  attributionProps,
  decodeAttribution,
} from '../packages/attribution/src/index';
import { brand } from '../packages/brand-config/src/index';
import { createCommsClient } from '../packages/contracts/src/clients/comms/index';
import { createCoreApiClient } from '../packages/contracts/src/clients/core-api/index';
import { createIdentityClient } from '../packages/contracts/src/clients/identity/index';
import { createPaymentsClient } from '../packages/contracts/src/clients/payments/index';
import { createSearchClient } from '../packages/contracts/src/clients/search/index';
import { guideProductPhoto } from '../packages/site-ui/e2e/product-photos';
import { check, eventually, skipped, sleep, smokeEdition, started, step } from './smoke-kit';
// The products' steps, through the one import a product's tree points at the other's `-off` file.
import {
  anchorSeller,
  smokeMarketplace,
  smokeMaterials,
  smokeQuickJobs,
  smokeSecondCity,
} from './editions/index';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const target = process.argv.find((a) => a.startsWith('--env='))?.split('=')[1] ?? 'local';
if (target === 'staging') {
  await import('./smoke-staging');
  process.exit(0);
}
if (target !== 'local') {
  process.stderr.write(`smoke: --env must be local or staging, not ${target}.\n`);
  process.exit(2);
}
if (!existsSync(`${ROOT}/.local/env.json`)) {
  process.stderr.write('smoke: run `pnpm db:reset` and `pnpm dev` first.\n');
  process.exit(2);
}

type Env = Record<string, Record<string, string>>;
const env = JSON.parse(readFileSync(`${ROOT}/.local/env.json`, 'utf8')) as Env;
const seed = JSON.parse(readFileSync(`${ROOT}/.local/seed.json`, 'utf8')) as {
  smokeClient: { clientId: string; clientSecret: string };
  /** A second Ops member, signed in by Identity's staff test hook (R1-52). */
  secondStaff: { email: string; secret: string };
  customerId: string;
  vendorOrgId: string;
  sellerOrgId: string;
};
const dotenv = existsSync(`${ROOT}/.env`) ? readFileSync(`${ROOT}/.env`, 'utf8') : '';
const mailpitPort = /^MAILPIT_PORT=(\d+)/m.exec(dotenv)?.[1] ?? '8025';
const MAILPIT = `http://localhost:${mailpitPort}`;
const IDENTITY = env.ops?.IDENTITY_URL ?? 'http://localhost:4001';
const PAYMENTS = env.ops?.PAYMENTS_URL ?? 'http://localhost:4004';
const OPS = env.ops?.OPS_URL ?? 'http://localhost:3003';
const CORE_API = env.ops?.CORE_API_URL ?? 'http://localhost:4002';
const CMS = env.cms?.CMS_URL ?? 'http://localhost:3004';
const COMMS = env.ops?.COMMS_URL ?? 'http://localhost:4003';
const WEB = env.web?.WEB_URL ?? 'http://localhost:3000';
/** A 1×1 PNG: enough for the variant job to read, resize and re-encode. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
/** The plywood's catalogue photo, drawn for the demo catalogue: the workers resize it too. */
const PLYWOOD = guideProductPhoto('BWP marine plywood, 18 mm');
const MOCK_SECRET = env.payments?.MOCK_WEBHOOK_SECRET ?? '';
const EDITION = smokeEdition(env['core-api']?.PLATFORM_EDITION);

/** Follows redirects by hand so cookies set by the IdP and Identity travel along. */
/** Runs Identity's staff sign-in through the mock IdP; returns the hand-off URL for `returnTo`. */
async function staffHandOff(returnTo: string): Promise<URL> {
  let url = `${IDENTITY}/v1/auth/staff/start?returnTo=${encodeURIComponent(returnTo)}`;
  const cookies = new Map<string, string>();
  for (let hop = 0; hop < 10; hop += 1) {
    const res = await fetch(url, {
      redirect: 'manual',
      headers: { cookie: [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const header of res.headers.getSetCookie()) {
      const [pair] = header.split(';');
      const [name, ...value] = (pair ?? '').split('=');
      if (name) cookies.set(name.trim(), value.join('='));
    }
    const location = res.headers.get('location');
    check(location, `staff sign-in stopped at ${url} with HTTP ${res.status}`);
    const next = new URL(location, url);
    if (next.href.startsWith(returnTo)) return next;
    url = next.href;
  }
  throw new Error('too many redirects during staff sign-in');
}

async function staffSignIn(): Promise<string> {
  const back = await staffHandOff(`${OPS}/auth/callback`);
  const code = back.searchParams.get('code');
  check(code, `no hand-off code: ${back.search}`);
  const exchanged = await createIdentityClient({ baseUrl: IDENTITY }).POST(
    '/v1/auth/staff/exchange',
    { body: { code } },
  );
  check(exchanged.data, `exchange failed: ${JSON.stringify(exchanged.error)}`);
  return exchanged.data.sessionToken;
}

/** The second Ops member, through Identity's staff test hook: the mock IdP signs in one person. */
async function secondStaffSignIn(): Promise<string> {
  const res = await fetch(`${IDENTITY}/v1/auth/staff/test-session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-staff-test-secret': seed.secondStaff.secret },
    body: JSON.stringify({ email: seed.secondStaff.email }),
  });
  const body = (await res.json()) as { sessionToken?: string };
  check(res.ok && body.sessionToken, `second staff sign-in: HTTP ${res.status}`);
  return body.sessionToken;
}

/** Signs in to the CMS through its own callback (R1-44); returns its session cookie. */
async function cmsSignIn(): Promise<string> {
  const back = await staffHandOff(`${CMS}/auth/callback`);
  const res = await fetch(back, { redirect: 'manual' });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('cms_session='));
  check(cookie, `CMS sign-in: HTTP ${res.status}, no session cookie`);
  return cookie.split(';')[0] ?? '';
}

async function serviceToken(): Promise<string> {
  const res = await createIdentityClient({ baseUrl: IDENTITY }).POST('/internal/service-token', {
    body: seed.smokeClient,
  });
  check(res.data, `service token refused: ${JSON.stringify(res.error)}`);
  return res.data.accessToken;
}

/** Signs a webhook the way the mock aggregator does. */
async function aggregator(event: Record<string, unknown>) {
  const body = JSON.stringify({ id: `evt_smoke_${randomUUID()}`, type: event.type, data: event });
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

async function mailTo(address: string, subjectPart: string) {
  return eventually(`email to ${address}`, async () => {
    const res = await fetch(
      `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`,
    );
    if (!res.ok) return undefined;
    const { messages } = (await res.json()) as {
      messages: {
        ID: string;
        Subject: string;
        Created: string;
        From: { Address: string; Name: string };
      }[];
    };
    // Mailpit keeps earlier runs' mail; only this run's counts.
    return messages.find(
      (m) => m.Subject.includes(subjectPart) && Date.parse(m.Created) >= started - 1_000,
    );
  });
}

const vendorOrg = { params: { path: { orgId: seed.vendorOrgId } } };
let vendorToken = '';

/** A demo user signs in with the code Identity emails (Mailpit locally), in their organisation. */
async function otpSignIn(email: string, orgId: string): Promise<string> {
  const session = await otpSession(email);
  check(session.activeOrgId === orgId, `the organisation ${orgId} is not active`);
  return session.sessionToken;
}

/**
 * R1-13's second seller: a new user signs in by OTP, opens a seller organisation and makes it
 * active; the same email on a re-run finds its organisation again.
 */
async function newSeller(email: string) {
  const session = await otpSession(email);
  const identity = createIdentityClient({
    baseUrl: IDENTITY,
    getToken: () => session.sessionToken,
  });
  let orgId = session.activeOrgId;
  if (!orgId) {
    const org = await identity.POST('/v1/orgs', {
      body: { kind: 'seller', displayName: 'Tungabhadra Tile Traders' },
    });
    check(org.data, `seller organisation: ${JSON.stringify(org.error)}`);
    orgId = org.data.id;
    const active = await identity.POST('/v1/me/active-org', { body: { orgId } });
    check(active.data, `active organisation: ${JSON.stringify(active.error)}`);
  }
  return {
    orgId,
    client: createCoreApiClient({ baseUrl: CORE_API, getToken: () => session.sessionToken }),
  };
}

async function otpSession(email: string) {
  const identity = createIdentityClient({ baseUrl: IDENTITY });
  const request = () =>
    identity.POST('/v1/auth/otp/request', { body: { kind: 'email', value: email } });
  let challenge = await request();
  // Comms may still be taking in its message templates on a fresh platform: Identity answers
  // OTP_DELIVERY_FAILED (503, "try again") until it can send. A failed code still counts for the
  // contact's 30-second cooldown and its five codes in 15 minutes, so at most three retries.
  for (
    let tries = 0;
    challenge.error?.error.code === 'OTP_DELIVERY_FAILED' && tries < 3;
    tries += 1
  ) {
    await sleep(31_000);
    challenge = await request();
  }
  // Identity spaces out codes per contact; a quick re-run waits out the cooldown once.
  const retryAfter = challenge.error?.error.details?.retryAfterSeconds;
  if (challenge.error?.error.code === 'OTP_RATE_LIMITED' && typeof retryAfter === 'number') {
    await sleep((retryAfter + 1) * 1000);
    challenge = await request();
  }
  check(challenge.data, `sign-in code: ${JSON.stringify(challenge.error)}`);
  const mail = await mailTo(email, 'code to sign in');
  const message = (await (await fetch(`${MAILPIT}/api/v1/message/${mail.ID}`)).json()) as {
    Text: string;
  };
  const code = /\b(\d{6})\b/.exec(message.Text)?.[1];
  check(code, 'no code in the sign-in email');
  const session = await identity.POST('/v1/auth/otp/verify', {
    body: { challengeId: challenge.data.challengeId, code, adultDeclared: true },
  });
  check(session.data, `sign-in: ${JSON.stringify(session.error)}`);
  return session.data;
}

const vendorSignIn = () => otpSignIn('vendor@example.com', seed.vendorOrgId);

/**
 * Search (R1-06, R2-04): the marketplace's tile, offered by a seller, is found typed with a typo
 * once its events have reached the indexer, with its price. Only offered products are listed
 * (search.md G2), so this runs after the offers are made. Skipped when the local OpenSearch (the
 * compose `search` profile) is off.
 */
async function searchStep() {
  const opensearch = env.search?.OPENSEARCH_URL;
  const reachable = opensearch
    ? await fetch(opensearch, { signal: AbortSignal.timeout(2_000) }).then(
        (res) => res.ok,
        () => false,
      )
    : false;
  if (!reachable) {
    process.stdout.write(
      '  - search skipped: OpenSearch is not running (`docker compose --profile search up -d`)\n',
    );
    return;
  }
  const search = createSearchClient({ baseUrl: `http://localhost:${env.search?.PORT ?? '4006'}` });
  const hit = await eventually('the offered product in search', async () => {
    const { data } = await search.GET('/v1/search/products', {
      params: { query: { q: 'vitrifed floor tile', category: 'smoke-site-materials' } },
    });
    return data?.hits.find((h) => h.slug === 'smoke-floor-tile' && h.price !== null);
  });
  step(`offered product found by search with a typo ("vitrifed"): ${hit.slug} at ${hit.price}`);
}

/**
 * R1-04 on the running stack: the vendor applies, consents to a background check and is
 * verified by Ops; its payout account opens through Payments. Each step is skipped when an
 * earlier run already did it.
 */
async function joinNetwork(staffToken: string) {
  vendorToken = await vendorSignIn();
  const vendor = createCoreApiClient({ baseUrl: CORE_API, getToken: () => vendorToken });
  const ops = createCoreApiClient({ baseUrl: CORE_API, getToken: () => staffToken });
  const read = async () => (await vendor.GET('/v1/orgs/{orgId}/network', vendorOrg)).data;
  if (!(await read())) {
    const saved = await vendor.PUT('/v1/orgs/{orgId}/network', {
      ...vendorOrg,
      body: {
        legalName: 'Sharma Interiors LLP',
        businessType: 'llp',
        pan: 'AAKFS1234P',
        gstClassification: 'registered',
        gstin: '29AAKFS1234P1Z5',
        suppliesMaterials: true,
        trades: ['interiors', 'carpentry', 'tiling'],
        // Hyderabad's 500032 too, for the second city's quick job (cities.md, R3-01).
        servicePincodes: ['560038', '560008', '500032'],
        maxConcurrentJobs: 4,
        // Printed on the invoices the platform issues for the vendor (Rule 46, R1-11).
        registeredAddress: {
          line1: '42 Indiranagar 100 Feet Road',
          line2: null,
          city: 'Bengaluru',
          state: 'KA',
          pincode: '560038',
        },
      },
    });
    check(saved.data, `application: ${JSON.stringify(saved.error)}`);
  }
  // TC-08: the owner accepts the authority for the platform to issue its tax invoices, as Pro's
  // Verification asks, before the first invoice in its name.
  const authority = (await vendor.GET('/v1/orgs/{orgId}/network/invoicing-authority', vendorOrg))
    .data;
  check(authority, 'the invoicing authority cannot be read');
  if (authority.status !== 'current') {
    const accepted = await vendor.POST('/v1/orgs/{orgId}/network/invoicing-authority', {
      ...vendorOrg,
      body: {
        version: authority.terms.version,
        textSha256: authority.terms.textSha256,
        accept: true,
      },
    });
    check(accepted.data?.status === 'current', `authority: ${JSON.stringify(accepted.error)}`);
  }
  if (!(await read())?.latestCheck) {
    const started = await vendor.POST('/v1/orgs/{orgId}/network/background-check', {
      ...vendorOrg,
      body: {
        consent: true,
        noticeVersion: 'bgv-2026-10', // core-api's BACKGROUND_NOTICE_VERSION
        subject: {
          fullName: 'Demo Vendor',
          dateOfBirth: '1985-06-01',
          address: '42 Indiranagar 100 Feet Road, Bengaluru 560038',
          // The owner's own PAN (holder type P): the firm's would be refused (R1-52).
          idType: 'pan',
          idNumber: 'AFZPV4821K',
        },
      },
    });
    check(started.data, `background check: ${JSON.stringify(started.error)}`);
  }
  await eventually('a clear background check', async () =>
    (await read())?.latestCheck?.status === 'clear' ? true : undefined,
  );
  step('vendor applied, PAN and GSTIN verified, consented background check clear');

  if ((await read())?.party.status === 'draft') {
    const submitted = await vendor.POST('/v1/orgs/{orgId}/network/submit', vendorOrg);
    check(submitted.data, `submit: ${JSON.stringify(submitted.error)}`);
  }
  if ((await read())?.party.status === 'in_review') {
    const approved = await ops.POST('/admin/network/parties/{orgId}/decision', {
      ...vendorOrg,
      body: { decision: 'approve', note: 'PAN, GSTIN and references checked.' },
    });
    check(approved.data, `approval: ${JSON.stringify(approved.error)}`);
  }
  check((await read())?.party.status === 'verified', 'the vendor is not verified');
  step('Ops verified the vendor');

  if ((await read())?.party.payoutStatus === 'none') {
    const opened = await vendor.POST('/v1/orgs/{orgId}/network/payout-account', {
      ...vendorOrg,
      body: {
        email: 'vendor@example.com',
        bank: {
          accountNumber: '000123456789',
          ifsc: 'HDFC0001234',
          holderName: 'Sharma Interiors',
        },
      },
    });
    check(opened.data, `payout account: ${JSON.stringify(opened.error)}`);
  }
  step('payout account opened through Payments (bank details passed on, last 4 kept)');
}

/**
 * Every service answers its health check before the suite starts: a fresh platform's apps can
 * answer while its services are still starting (CI and the gate start them together).
 */
async function platformReady() {
  for (const [name, url] of [
    ['identity', IDENTITY],
    ['core-api', CORE_API],
    ['comms', COMMS],
    ['payments', PAYMENTS],
  ] as const) {
    await eventually(
      `${name} to answer its health check`,
      async () => ((await fetch(`${url}/v1/health`).catch(() => null))?.ok ? true : undefined),
      120_000,
      1_000,
    );
  }
}

process.stdout.write(
  `smoke: ${target}${EDITION.combined ? '' : ` (${EDITION.edition} edition)`}\n`,
);
try {
  await platformReady();
  const staffToken = await staffSignIn();
  const staffList = await createIdentityClient({
    baseUrl: IDENTITY,
    getToken: () => staffToken,
  }).GET('/admin/staff');
  check(staffList.data, `staff list: ${JSON.stringify(staffList.error)}`);
  step(`staff signed in through the IdP and listed ${staffList.data.staff.length} staff`);

  const token = await serviceToken();
  const payments = createPaymentsClient({ baseUrl: PAYMENTS, getToken: () => token });
  const asFinance = createPaymentsClient({ baseUrl: PAYMENTS, getToken: () => staffToken });
  const vendor = createCoreApiClient({ baseUrl: CORE_API, getToken: () => vendorToken });
  if (!EDITION.projects) {
    // The demo vendor's address is the run's customer too; only Projects opens it for work.
    // Without Projects the seed opens no vendor business (identity's demo-orgs.ts), so the
    // address signs in as a plain customer, with no organisation to check.
    vendorToken = (await otpSession('vendor@example.com')).sessionToken;
    skipped("vendor onboarding, and a quick job's hold released to it", EDITION.edition);
  } else {
    await joinNetwork(staffToken);
    const account = (
      await payments.GET('/v1/sub-merchants/{partyRef}', {
        params: { path: { partyRef: seed.vendorOrgId } },
      })
    ).data;
    check(account, 'sub-merchant missing after the payout account opened');
    if (account.status !== 'activated') {
      // Razorpay activates after its KYC; the mock aggregator does it when told to.
      await aggregator({
        type: 'submerchant.updated',
        providerAccountRef: account.providerAccountRef,
        status: 'activated',
      });
    }
    await eventually('vendor eligible for work', async () => {
      const view = await vendor.GET('/v1/orgs/{orgId}/network', vendorOrg);
      return view.data?.eligibility.eligible ? true : undefined;
    });
    step('payout account activated at the aggregator; the vendor is eligible for work');

    const intent = await payments.POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: seed.customerId as `usr_${string}`,
        // Not `milestone`: a project milestone's receipt comes from core-api once it is funded
        // (TP-10), and this hold belongs to no milestone. A quick job's capture sends its own.
        purpose: 'quick_job',
        purposeRef: `smoke_${Date.now()}`,
        amountPaise: '11800000',
      },
    });
    check(intent.data, `intent: ${JSON.stringify(intent.error)}`);
    const providerPaymentRef = `pay_smoke_${Date.now()}`;
    await aggregator({
      type: 'payment.captured',
      providerOrderRef: intent.data.intent.providerOrderRef,
      providerPaymentRef,
      amountPaise: '11800000',
      method: 'upi',
    });
    step('customer payment captured into a hold (F1)');
    const held = await mailTo('customer@example.com', 'Payment held safely');
    check(
      held.From.Address === brand.email.fromAddress && held.From.Name === brand.email.fromName,
      `sender was ${held.From.Name} <${held.From.Address}>`,
    );
    step(`customer emailed from ${held.From.Name} <${held.From.Address}>: "${held.Subject}"`);

    const released = await payments.POST('/v1/holds/{holdId}/release', {
      params: { path: { holdId: intent.data.hold.id } },
      body: {
        payeeRef: seed.vendorOrgId as `org_${string}`,
        payeeKind: 'vendor',
        gstClassification: 'registered',
        supplyPaise: '11800000',
        supplyTaxablePaise: '10000000',
        tdsPaise: '10000',
        tcsIgstPaise: '50000',
        commissionPaise: '1000000',
        commissionGstPaise: '180000',
      },
    });
    check(released.data, `release: ${JSON.stringify(released.error)}`);
    const payout = released.data.payouts[0];
    check(payout?.amount.amountPaise === '10560000', `payout was ${JSON.stringify(payout)}`);
    step('hold released (F2): vendor owed ₹1,05,600 after TDS, TCS and commission');
    const invoices = await asFinance.GET('/v1/invoices', {
      params: { query: { holdId: intent.data.hold.id } },
    });
    const commissionInvoice = invoices.data?.invoices.find((i) => i.kind === 'commission');
    check(
      commissionInvoice?.total.amountPaise === '1180000',
      `commission invoice: ${JSON.stringify(invoices.data ?? invoices.error)}`,
    );
    step(`commission invoice ${commissionInvoice.number} issued (₹11,800 incl. GST)`);
    check(payout.providerTransferRef, 'payout was not instructed');
    await aggregator({
      type: 'transfer.settled',
      payoutId: payout.id,
      providerTransferRef: payout.providerTransferRef,
    });
    const hold = await payments.GET('/v1/holds/{holdId}', {
      params: { path: { holdId: intent.data.hold.id } },
    });
    check(hold.data?.status === 'released', `hold is ${hold.data?.status}`);
    step('payout settled (F4); hold released');
    const paid = await mailTo('vendor@example.com', 'Payout sent');
    step(`vendor emailed: "${paid.Subject}"`);
  }

  // Media (R1-01): an upload through LocalStack, variants from workers, and a rendered PDF.
  const media = createCoreApiClient({ baseUrl: CORE_API, getToken: () => staffToken });
  const signed = await media.POST('/v1/media/uploads', {
    body: { purpose: 'catalogue_image', contentType: 'image/png', sizeBytes: PLYWOOD.byteLength },
  });
  check(signed.data, `upload signing: ${JSON.stringify(signed.error)}`);
  const put = await fetch(signed.data.upload.url, {
    method: 'PUT',
    headers: signed.data.upload.headers,
    body: PLYWOOD,
  });
  check(put.ok, `upload to S3: HTTP ${put.status}`);
  const completed = await media.POST('/v1/media/{mediaId}/complete', {
    params: { path: { mediaId: signed.data.id } },
  });
  check(completed.data, `complete: ${JSON.stringify(completed.error)}`);
  const image = await eventually('image variants', async () => {
    const { data } = await media.GET('/v1/media/{mediaId}', {
      params: { path: { mediaId: signed.data?.id ?? '' } },
    });
    return data?.status === 'ready' ? data : undefined;
  });
  const variant = await fetch(image.variants.medium ?? '');
  check(
    variant.ok && variant.headers.get('content-type') === 'image/webp',
    `variant: HTTP ${variant.status} ${variant.headers.get('content-type')}`,
  );
  step('image uploaded to S3 and resized by workers');

  // A short number keeps the slug and SKU apart from earlier runs on the same database.
  const run = String(Date.now() % 1_000_000).padStart(6, '0');
  // Catalogue (R1-05): a product in the seeded tree, under a Quality Control Order, published
  // with that image and read back from the storefront without signing in.
  if (!EDITION.materials) {
    skipped('a catalogue product on the storefront', EDITION.edition);
  } else {
    const tree = await media.GET('/admin/catalogue/categories');
    const plywood = tree.data?.categories.find((c) => c.slug === 'plywood-boards');
    check(plywood, `seeded plywood category: ${JSON.stringify(tree.error)}`);
    const gst = await media.POST('/admin/pricing/tax-rates', {
      body: { code: '4412', rateBps: 1800, effectiveFrom: new Date().toISOString() },
    });
    check(gst.data, `GST rate: ${JSON.stringify(gst.error)}`);
    const listed = await media.POST('/admin/catalogue/products', {
      body: {
        categoryId: plywood.id,
        slug: `bwp-marine-plywood-18-mm-${run}`,
        title: 'BWP marine plywood, 18 mm',
        brand: 'Western Ghats Ply',
        hsn: '4412',
        attributes: { board_type: 'plywood', grade: 'bwp' },
        imageIds: [image.id],
        genericName: 'Plywood',
        manufacturerName: 'Western Ghats Plywood Industries',
        manufacturerAddress: 'Industrial Area, Yamunanagar, Haryana 135001',
        countryOfOrigin: 'IN',
        consumerCare: 'care@westernghatsply.example',
        bisNumber: 'CM/L-1234567',
        bisValidUntil: '2030-03-31',
        variants: [
          {
            sku: `PLY-BWP-18-${run}`,
            attributes: { thickness: 18, size: '8 x 4 ft' },
            mrpPaise: '420000',
            netQuantity: '1',
            netQuantityUnit: 'pcs',
          },
        ],
      } as never,
    });
    check(
      listed.data?.problems.length === 0,
      `product: ${JSON.stringify(listed.error ?? listed.data)}`,
    );
    const published = await media.POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: listed.data.product.id } },
      body: { status: 'active' },
    });
    check(published.data, `publish: ${JSON.stringify(published.error)}`);
    const storefront = createCoreApiClient({ baseUrl: CORE_API, getToken: () => undefined });
    const page = await storefront.GET('/v1/catalogue/products/{slug}', {
      params: { path: { slug: listed.data.product.slug } },
    });
    check(
      page.data?.bis?.number === 'CM/L-1234567' && page.data.images[0]?.medium,
      `storefront page: ${JSON.stringify(page.error ?? page.data)}`,
    );
    step(
      `product published under IS 303 (quality ${published.data.quality.score}) and on the storefront`,
    );
  }

  const renderer = createCoreApiClient({ baseUrl: CORE_API, getToken: () => token });
  const document = await renderer.POST('/internal/documents', {
    body: { ownerKind: 'platform', ownerId: '', html: '<h1>Smoke check</h1><p>₹1,05,600</p>' },
  });
  check(document.data, `document request: ${JSON.stringify(document.error)}`);
  const rendered = await eventually(
    'the rendered PDF',
    async () => {
      const { data } = await media.GET('/v1/media/{mediaId}', {
        params: { path: { mediaId: document.data?.id ?? '' } },
      });
      return data?.status === 'ready' ? data : undefined;
    },
    60_000,
  );
  const pdf = new Uint8Array(await (await fetch(rendered.url ?? '')).arrayBuffer());
  check(new TextDecoder().decode(pdf.slice(0, 5)) === '%PDF-', 'not a PDF');
  check(
    createHash('sha256').update(pdf).digest('hex') === rendered.sha256,
    'the PDF does not match its recorded hash',
  );
  step(`PDF rendered by workers (${pdf.byteLength} bytes, hash recorded)`);

  // Content (R1-44): staff sign in to the CMS through Identity, publish a service page, and
  // the public reads it from the content API that web uses.
  if (!EDITION.projects) {
    skipped('a service page published in the CMS and rendered by web', EDITION.edition);
  } else {
    const cmsCookie = await cmsSignIn();
    const pageSlug = `smoke-tiling-${run.toLowerCase()}`;
    const created = await fetch(`${CMS}/api/service-pages`, {
      method: 'POST',
      headers: { cookie: cmsCookie, origin: CMS, 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Floor and wall tiling',
        slug: pageSlug,
        serviceCode: 'tiling',
        summary: 'Tiling by background-checked vendors, paid through escrow.',
        _status: 'published',
      }),
    });
    const createdBody = (await created.json()) as { doc?: { id: number } };
    const pageId = createdBody.doc?.id;
    check(created.ok && pageId, `CMS publish: HTTP ${created.status}`);
    const servedPage = await fetch(
      `${CMS}/api/service-pages?where[slug][equals]=${pageSlug}&depth=0`,
    ).then((r) => r.json() as Promise<{ docs: { slug: string; _status: string }[] }>);
    check(
      servedPage.docs[0]?._status === 'published',
      `public content API: ${JSON.stringify(servedPage)}`,
    );
    step('staff signed in to the CMS and published a service page; the public API serves it');

    // web renders it with structured data, and shows an edit once the CMS has said so (C4).
    const pagePath = `/services/${pageSlug}`;
    const webPage = await fetch(`${WEB}${pagePath}`).then((r) => r.text());
    const types = [
      ...webPage.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g),
    ].map((m) => (JSON.parse(m[1] ?? '{}') as { '@type'?: string })['@type']);
    check(
      /<h1[^>]*>Floor and wall tiling<\/h1>/.test(webPage) &&
        types.includes('Service') &&
        types.includes('BreadcrumbList'),
      `web page: types ${JSON.stringify(types)}`,
    );
    const cmsWrite = (data: Record<string, unknown>) =>
      fetch(`${CMS}/api/service-pages/${pageId}`, {
        method: 'PATCH',
        headers: { cookie: cmsCookie, origin: CMS, 'content-type': 'application/json' },
        body: JSON.stringify({ ...data, _status: 'published' }),
      });
    check((await cmsWrite({ title: 'Tiling, done right' })).ok, 'CMS edit');
    await eventually('the edit on web', async () =>
      // The page's heading carries the design system's classes (TF-UI-10): match it by its text.
      /<h1[^>]*>Tiling, done right<\/h1>/.test(
        await fetch(`${WEB}${pagePath}`).then((r) => r.text()),
      )
        ? true
        : undefined,
    );
    step(
      'web renders the page with Service and breadcrumb JSON-LD, and shows the edit after publish',
    );

    // A renamed page leaves a permanent redirect (C2), and the sitemap lists the new URL.
    check((await cmsWrite({ slug: `${pageSlug}-v2` })).ok, 'CMS rename');
    const moved = await eventually('the redirect on web', async () => {
      const res = await fetch(`${WEB}${pagePath}`, { redirect: 'manual' });
      return res.status === 308 || res.status === 301 ? res.headers.get('location') : undefined;
    });
    check(moved?.endsWith(`${pagePath}-v2`), `redirected to ${moved}`);
    const sitemap = await fetch(`${WEB}/sitemap.xml`).then((r) => r.text());
    check(sitemap.includes(`${pagePath}-v2</loc>`), 'sitemap lists the renamed page');
    step('the old URL redirects permanently to the new one, which the sitemap lists');
  }

  // Attribution (C5): a campaign visit leaves a first-party cookie that leads and analytics carry.
  const campaign = await fetch(`${WEB}/?utm_source=google&utm_medium=cpc&utm_campaign=smoke`, {
    redirect: 'manual',
  });
  const attributionCookie = campaign.headers
    .getSetCookie()
    .find((c) => c.startsWith(`${ATTRIBUTION_COOKIE}=`));
  const attribution = decodeAttribution(attributionCookie?.split(';')[0]?.split('=')[1]);
  check(
    attributionProps(attribution).last_campaign === 'smoke',
    `attribution: ${JSON.stringify(attribution)}`,
  );
  step('a campaign visit is attributed in a first-party cookie, ready for the lead (R1-40)');

  // Scheduling (R1-07): Ops opens a calendar for the signed-in staff member, a signed-in user
  // books a video consultation, and Comms emails the confirmation through the event path.
  const me = await createIdentityClient({ baseUrl: IDENTITY, getToken: () => staffToken }).GET(
    '/admin/me',
  );
  check(me.data, `staff profile: ${JSON.stringify(me.error)}`);
  const ops = createCoreApiClient({ baseUrl: CORE_API, getToken: () => staffToken });
  const calendars = await ops.GET('/admin/scheduling/resources', {
    params: { query: { kind: 'staff' } },
  });
  let calendarId = calendars.data?.resources.find((r) => r.ref === me.data.userId)?.id;
  if (!calendarId) {
    const opened = await ops.POST('/admin/scheduling/resources', {
      body: { kind: 'staff', ref: me.data.userId, name: 'Presales desk', skills: ['consult'] },
    });
    check(opened.data, `calendar: ${JSON.stringify(opened.error)}`);
    calendarId = opened.data.id;
  }
  // Open all day, every day, so the run finds a slot whatever the time.
  const allDay = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    startMinute: 0,
    endMinute: 1440,
  }));
  check(
    (
      await ops.PUT('/admin/scheduling/resources/{id}/hours', {
        params: { path: { id: calendarId } },
        body: { hours: allDay },
      })
    ).data,
    'calendar hours',
  );
  const booker = createCoreApiClient({ baseUrl: CORE_API, getToken: () => vendorToken });
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const free = await booker.GET('/v1/scheduling/slots', {
    params: { query: { type: 'consult', from: today, days: 3 } },
  });
  const slot = free.data?.slots.at(-1);
  check(slot, `consultation slots: ${JSON.stringify(free.error)}`);
  const consult = await booker.POST('/v1/scheduling/bookings', {
    body: { type: 'consult', startsAt: slot.startsAt },
  });
  check(consult.data?.joinUrl, `consultation: ${JSON.stringify(consult.error)}`);
  const confirmation = await mailTo('vendor@example.com', 'Booking confirmed');
  // Cancelled again so re-runs stay under the three-upcoming limit.
  await booker.POST('/v1/scheduling/bookings/{id}/cancel', {
    params: { path: { id: consult.data.id } },
    body: { reason: 'smoke run' },
  });
  step(`consultation booked with a video link; customer emailed: "${confirmation.Subject}"`);

  // WhatsApp (R1-08): Ops registers a template at the provider and the job loop follows its
  // approval; a customer's WhatsApp message lands in the inbox thread for their number, and
  // staff answer inside the 24-hour window.
  const comms = createCommsClient({ baseUrl: COMMS, getToken: () => staffToken });
  const registrations = await comms.GET('/admin/provider-templates');
  if (
    !registrations.data?.registrations.some(
      (r) => r.templateKey === 'booking.confirmed' && r.channel === 'whatsapp',
    )
  ) {
    const submitted = await comms.POST('/admin/provider-templates', {
      body: { templateKey: 'booking.confirmed', channel: 'whatsapp' },
    });
    check(submitted.data, `template submission: ${JSON.stringify(submitted.error)}`);
  }
  await eventually('template approval', async () => {
    const { data } = await comms.GET('/admin/provider-templates');
    return data?.registrations.find(
      (r) =>
        r.templateKey === 'booking.confirmed' &&
        r.channel === 'whatsapp' &&
        r.status === 'approved',
    );
  });
  const secret = env.comms?.MESSAGING_WEBHOOK_SECRET ?? '';
  const inboundBody = JSON.stringify({
    items: [
      {
        kind: 'inbound',
        channel: 'whatsapp',
        providerMessageId: `wamid.smoke.${randomUUID()}`,
        from: '+919900000002',
        text: 'Is the consultation still on?',
        at: new Date().toISOString(),
      },
    ],
  });
  const inbound = await fetch(`${COMMS}/v1/webhooks/messaging/mock`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mock-signature': createHmac('sha256', secret).update(inboundBody).digest('hex'),
    },
    body: inboundBody,
  });
  check(inbound.ok, `inbound webhook: HTTP ${inbound.status}`);
  const threads = await comms.GET('/admin/conversations', {
    params: { query: { status: 'open' } },
  });
  const thread = threads.data?.conversations.find((c) => c.channel === 'whatsapp');
  check(thread, `inbox: ${JSON.stringify(threads.error ?? threads.data)}`);
  const answered = await comms.POST('/admin/conversations/{id}/replies', {
    params: { path: { id: thread.id } },
    body: { text: 'Yes, see you then.' },
  });
  check(answered.data?.status === 'sent', `reply: ${JSON.stringify(answered.error)}`);
  step('WhatsApp template approved; the customer’s message reached the inbox and staff replied');

  // CRM (R1-40): the WhatsApp message above opened a lead through the event path, and staff's
  // reply answered it; a web form from the same number, with its campaign, joins that lead.
  const form = await createCoreApiClient({ baseUrl: CORE_API }).POST('/v1/leads', {
    body: {
      name: 'Rohan Shetty',
      phone: '+91 99000 00002',
      serviceCode: 'tiling',
      city: 'Bengaluru',
      consent: true,
      ...(attribution ? { attribution } : {}),
    },
  });
  check(form.response.status === 202, `lead form: ${JSON.stringify(form.error)}`);
  const lead = await eventually('one lead for the WhatsApp message and the form', async () => {
    const { data } = await ops.GET('/admin/crm/leads', { params: { query: {} } });
    return data?.leads.find(
      (l) =>
        l.phone === '+919900000002' &&
        l.channels.includes('whatsapp') &&
        l.channels.includes('web_form') &&
        l.firstRespondedAt !== null,
    );
  });
  check(
    (lead.attribution as { last?: { campaign?: string } } | null)?.last?.campaign === 'smoke',
    `lead attribution: ${JSON.stringify(lead.attribution)}`,
  );
  step(
    `WhatsApp and the web form became one lead (${lead.channels.join(' + ')}), with its campaign`,
  );

  // CRM slice C (R1-40): a Meta lead form and a missed call from one number join one lead
  // through the signed webhooks (mock providers), and presales qualifies it.
  const signedHook = (secret: string, items: unknown[]) => {
    const body = JSON.stringify({ items });
    return {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/json',
        'x-mock-signature': createHmac('sha256', secret).update(body).digest('hex'),
      },
    };
  };
  const adHook = await fetch(
    `${CORE_API}/v1/webhooks/lead-ads/mock`,
    signedHook(env['core-api']?.LEAD_ADS_WEBHOOK_SECRET ?? '', [
      {
        leadRef: `smoke-${randomUUID()}`,
        platform: 'meta',
        phone: '+919900000003',
        name: 'Divya Rao',
        city: 'Bengaluru',
        campaign: 'smoke-meta',
        at: new Date().toISOString(),
      },
    ]),
  );
  check(adHook.ok, `lead-ads webhook: HTTP ${adHook.status}`);
  const callHook = await fetch(
    `${CORE_API}/v1/webhooks/calls/mock`,
    signedHook(env['core-api']?.CALL_WEBHOOK_SECRET ?? '', [
      {
        callRef: `smoke-${randomUUID()}`,
        direction: 'inbound',
        customer: '+919900000003',
        status: 'missed',
        durationSeconds: 0,
        agentUserId: null,
        at: new Date().toISOString(),
      },
    ]),
  );
  check(callHook.ok, `calls webhook: HTTP ${callHook.status}`);
  const { data: adLeads } = await ops.GET('/admin/crm/leads', { params: { query: {} } });
  const adLead = adLeads?.leads.find((l) => l.phone === '+919900000003');
  check(
    adLead && adLead.channels.includes('ad_form') && adLead.channels.includes('call'),
    `ad and call lead: ${JSON.stringify(adLead)}`,
  );
  const qualified = await ops.PUT('/admin/crm/leads/{id}/qualification', {
    params: { path: { id: adLead.id } },
    body: {
      budgetBand: '1l_3l',
      timeline: 'within_1m',
      propertyType: 'apartment',
      services: ['tiling'],
      brief: 'Two bathrooms, floor and walls.',
    },
  });
  check(qualified.data?.lead.qualification, `qualification: ${JSON.stringify(qualified.error)}`);
  step('a Meta lead form and a missed call joined one lead, which presales qualified');

  // Document templates (R1-20): the seeded tiling plan and the placeholder contract render.
  const templatesApi = createCoreApiClient({ baseUrl: CORE_API, getToken: () => staffToken });
  if (!EDITION.projects)
    skipped('templates, the tiling service and its package quote', EDITION.edition);
  const work = !EDITION.projects
    ? undefined
    : await (async () => {
        const platformTemplates = await templatesApi.GET('/v1/platform/templates', {
          params: { query: {} },
        });
        const templateId = (key: string) => {
          const found = platformTemplates.data?.templates.find((t) => t.key === key);
          check(found, `template ${key}: ${JSON.stringify(platformTemplates.error)}`);
          return found.id;
        };
        const renderedPlan = await templatesApi.POST('/v1/platform/templates/{templateId}/render', {
          params: { path: { templateId: templateId('plan.tiling.standard') } },
          body: { variables: { contractValuePaise: '12000000', startDate: '2026-11-02' } },
        });
        const planDocument = renderedPlan.data?.document as
          { milestones: { amountPaise: string }[]; completesOn: string } | undefined;
        check(
          planDocument?.milestones.reduce((sum, m) => sum + BigInt(m.amountPaise), 0n) ===
            12000000n,
          `plan: ${JSON.stringify(renderedPlan.error ?? renderedPlan.data)}`,
        );
        const renderedContract = await templatesApi.POST(
          '/v1/platform/templates/{templateId}/render',
          {
            params: { path: { templateId: templateId('contract.service.standard') } },
            body: {
              variables: {
                // The contract names the company behind the platform (TF-02), as core-api passes it.
                brand: {
                  name: brand.names.product,
                  legal: {
                    name: brand.legal.entityName,
                    address: brand.legal.address,
                    pan: brand.legal.pan,
                    gstin: brand.legal.gstin,
                    cin: brand.legal.cin,
                  },
                },
                customer: { name: 'Rohan Shetty' },
                vendor: { name: 'Indiranagar Tiling Works' },
                site: { address: 'Flat 1, Lakeview Apartments, Bengaluru' },
                quote: { total: { amountPaise: '14160000', currency: 'INR' } },
                plan: { startDate: '2026-11-02', completesOn: planDocument.completesOn },
              },
            },
          },
        );
        check(
          renderedContract.data?.document,
          `contract: ${JSON.stringify(renderedContract.error)}`,
        );
        step(
          `the tiling plan and the contract rendered; work completes by ${planDocument.completesOn}`,
        );

        // Service packages (R1-26): Ops sets up tiling with a platform rate in Bengaluru and a
        // package; a customer takes a package quote, frozen at rate × quantity. Safe to re-run.
        await templatesApi.POST('/admin/pricing/tax-rates', {
          body: { code: '995454', rateBps: 1800, effectiveFrom: new Date().toISOString() },
        });
        await templatesApi.POST('/admin/catalogue/services', {
          body: { code: 'tiling', name: 'Tiling', trade: 'tiling', sacCode: '995454' },
        });
        await templatesApi.POST('/admin/catalogue/services/{code}/work-items', {
          params: { path: { code: 'tiling' } },
          body: { name: 'Floor tiling, labour only', unit: 'sqft', includesMaterials: false },
        });
        const services = await templatesApi.GET('/admin/catalogue/services');
        const floorItem = services.data?.services
          .find((s) => s.code === 'tiling')
          ?.workItems.find((w) => w.name === 'Floor tiling, labour only');
        check(floorItem, `work item: ${JSON.stringify(services.error)}`);
        const smokeCard = await templatesApi.POST('/admin/pricing/rate-cards', {
          body: { name: 'Bengaluru rates', city: 'Bengaluru' },
        });
        check(smokeCard.data, `rate card: ${JSON.stringify(smokeCard.error)}`);
        const smokeRate = await templatesApi.POST('/admin/pricing/rate-cards/{cardId}/rates', {
          params: { path: { cardId: smokeCard.data.id } },
          body: { workItemId: floorItem.id, ratePaise: '4500' },
        });
        check(smokeRate.data, `rate: ${JSON.stringify(smokeRate.error)}`);
        const existing = (
          await templatesApi.GET('/admin/catalogue/packages', { params: { query: {} } })
        ).data?.packages.find((p) => p.slug === 'smoke-floor-tiling');
        const packageId =
          existing?.id ??
          (
            await templatesApi.POST('/admin/catalogue/packages', {
              body: {
                slug: 'smoke-floor-tiling',
                serviceCode: 'tiling',
                name: 'Floor tiling',
                summary: 'Labour per sq ft of floor.',
                kind: 'measured',
                unit: 'sqft',
                minQuantity: '50',
                maxQuantity: '2000',
                lines: [{ workItemId: floorItem.id, perUnit: '1' }],
              },
            })
          ).data?.id;
        check(packageId, 'package');
        if (existing?.status !== 'active') {
          await templatesApi.POST('/admin/catalogue/packages/{id}/status', {
            params: { path: { id: packageId } },
            body: { status: 'active' },
          });
        }
        const packageQuote = await createCoreApiClient({
          baseUrl: CORE_API,
          getToken: () => vendorToken,
        }).POST('/v1/packages/{slug}/quotes', {
          params: { path: { slug: 'smoke-floor-tiling' } },
          body: { city: 'Bengaluru', quantity: '100' },
          headers: { 'idempotency-key': randomUUID() },
        });
        // 100 sq ft × ₹45, plus 18% GST.
        check(
          packageQuote.data?.totalPaise === '531000',
          `package quote: ${JSON.stringify(packageQuote.error ?? packageQuote.data)}`,
        );
        step(`a package quote froze 100 sq ft of floor tiling at ₹5,310 (${packageQuote.data.id})`);
        return { platformTemplates, floorItem, packageQuoteId: packageQuote.data.id };
      })();

  // Projects (R1-21): the customer saves a site in Identity; core-api resolves it (service to
  // service, the customer's own addresses only) and opens a project on each path.
  const siteAddress = await createIdentityClient({
    baseUrl: IDENTITY,
    getToken: () => vendorToken,
  }).POST('/v1/me/addresses', {
    body: {
      label: 'Home',
      line1: '12, 4th Cross, Indiranagar',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      contactName: 'Rohan Shetty',
    },
  });
  check(siteAddress.data, `address: ${JSON.stringify(siteAddress.error)}`);
  const asCustomer = createCoreApiClient({ baseUrl: CORE_API, getToken: () => vendorToken });
  let contractedId = '';
  if (!work) {
    skipped('projects requested, matched and contracted', EDITION.edition);
  } else {
    const { packageQuoteId } = work;
    const projectRequest = {
      scope: 'Retile the bathroom floor, about 100 sq ft.',
      budgetBand: '1l_3l' as const,
      timeline: 'within_1m' as const,
      propertyType: 'apartment' as const,
    };
    const quotePath = await asCustomer.POST('/v1/projects', {
      body: { serviceCode: 'tiling', addressId: siteAddress.data.id, request: projectRequest },
      headers: { 'idempotency-key': randomUUID() },
    });
    check(quotePath.data?.status === 'requested', `project: ${JSON.stringify(quotePath.error)}`);
    const packagePath = await asCustomer.POST('/v1/projects', {
      body: {
        addressId: siteAddress.data.id,
        request: projectRequest,
        packageQuoteId,
      },
      headers: { 'idempotency-key': randomUUID() },
    });
    check(
      packagePath.data?.path === 'package',
      `package project: ${JSON.stringify(packagePath.error)}`,
    );
    step(
      `projects requested on both paths for a site resolved from Identity (${quotePath.data.pincode})`,
    );

    // The package path to a contract (R1-21): matching finds the verified vendor, Ops confirms it
    // (a shortlist of one, with a note), the customer chooses it, and workers render the PDF.
    const proposal = await ops.POST('/admin/projects/{id}/match', {
      params: { path: { id: packagePath.data.id } },
    });
    check(
      proposal.data?.shortlist.some((s) => s.orgId === seed.vendorOrgId),
      `matching: ${JSON.stringify(proposal.error ?? proposal.data)}`,
    );
    const shortlisted = await ops.POST('/admin/projects/{id}/shortlist', {
      params: { path: { id: packagePath.data.id } },
      body: { vendorOrgIds: [seed.vendorOrgId], note: 'The only tiler on the bench' },
    });
    check(
      shortlisted.data?.status === 'shortlisted',
      `shortlist: ${JSON.stringify(shortlisted.error)}`,
    );
    const startDate = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const contract = await asCustomer.POST('/v1/projects/{id}/choose', {
      params: { path: { id: packagePath.data.id } },
      body: { vendorOrgId: seed.vendorOrgId, startDate },
      headers: { 'idempotency-key': randomUUID() },
    });
    check(
      contract.data && contract.data.contractValuePaise === '531000',
      `contract: ${JSON.stringify(contract.error)}`,
    );
    // The customer reads the PDF through Projects' own link (it is the platform's, not theirs).
    contractedId = packagePath.data!.id;
    const contractPdf = await eventually('the contract PDF', async () => {
      const { data } = await asCustomer.GET('/v1/projects/{id}/contract/pdf', {
        params: { path: { id: contractedId } },
      });
      return data?.status === 'ready' && data.url ? data : undefined;
    });
    const pdfBytes = await fetch(contractPdf.url!);
    check(
      pdfBytes.ok && (await pdfBytes.text()).startsWith('%PDF'),
      `contract PDF link: ${pdfBytes.status}`,
    );
    const contractMail = await mailTo('vendor@example.com', 'Contract ready');
    step(
      `contract generated from the package quote, its PDF rendered (${contractPdf.id}), emailed: "${contractMail.Subject}"`,
    );
  }

  // Project materials orders (R1-11) on the contracted project: order → pay → deliver with
  // proof → release → invoices, and the e-way bill rule (scripts/smoke-materials.ts). Without
  // Projects, the anchor seller alone, ready for the marketplace.
  if (!EDITION.materials) {
    skipped('the sellers, marketplace orders and search', EDITION.edition);
  } else {
    const sellerToken = await otpSignIn('seller@example.com', seed.sellerOrgId);
    const seller = createCoreApiClient({ baseUrl: CORE_API, getToken: () => sellerToken });
    if (!EDITION.combined) {
      await anchorSeller({ ops, seller, sellerOrgId: seed.sellerOrgId, payments, aggregator });
      skipped("a project's materials order", EDITION.edition);
    } else {
      await smokeMaterials({
        asCustomer,
        ops,
        seller,
        sellerOrgId: seed.sellerOrgId,
        payments,
        asFinance,
        projectId: contractedId,
        customerEmail: 'vendor@example.com',
        aggregator,
        mailTo,
        proofPhoto: async () => {
          const upload = await seller.POST('/v1/media/uploads', {
            body: {
              purpose: 'proof_photo',
              contentType: 'image/png',
              sizeBytes: PNG.byteLength,
              orgId: seed.sellerOrgId,
            },
          });
          check(upload.data, `seller proof upload: ${JSON.stringify(upload.error)}`);
          const put = await fetch(upload.data.upload.url, {
            method: 'PUT',
            headers: upload.data.upload.headers,
            body: PNG,
          });
          check(put.ok, `seller proof to S3: HTTP ${put.status}`);
          await seller.POST('/v1/media/{mediaId}/complete', {
            params: { path: { mediaId: upload.data.id } },
          });
          return upload.data.id;
        },
      });
    }

    // Marketplace orders (R1-13): a two-seller checkout paid once → both delivered on the mock
    // carrier → one return refunded to source → the other seller paid after its window, then
    // reconciliation (scripts/smoke-marketplace.ts).
    await smokeMarketplace({
      asCustomer,
      customerEmail: 'vendor@example.com',
      siteAddressId: siteAddress.data.id,
      ops,
      seller,
      sellerOrgId: seed.sellerOrgId,
      newSeller,
      payments,
      asFinance,
      aggregator,
      mailTo,
      sitePhoto: async () => {
        const upload = await asCustomer.POST('/v1/media/uploads', {
          body: { purpose: 'site_photo', contentType: 'image/png', sizeBytes: PNG.byteLength },
        });
        check(upload.data, `site photo upload: ${JSON.stringify(upload.error)}`);
        const put = await fetch(upload.data.upload.url, {
          method: 'PUT',
          headers: upload.data.upload.headers,
          body: PNG,
        });
        check(put.ok, `site photo to S3: HTTP ${put.status}`);
        await asCustomer.POST('/v1/media/{mediaId}/complete', {
          params: { path: { mediaId: upload.data.id } },
        });
        return upload.data.id;
      },
      coreApiUrl: CORE_API,
      logisticsSecret: env['core-api']?.LOGISTICS_WEBHOOK_SECRET ?? '',
    });
    await searchStep();
  }

  // Signing and the first milestone (R1-22 slice A): both parties sign through the mock e-sign
  // provider's signed webhook, the customer funds milestone 1, the mock aggregator captures it,
  // and Payments' hold event reaches core-api's queue and marks the milestone funded.
  if (!work) {
    skipped('milestones, the change request, quick jobs and the second city', EDITION.edition);
  } else {
    const { platformTemplates, floorItem } = work;
    const signing = await asCustomer.POST('/v1/projects/{id}/contract/sign', {
      params: { path: { id: contractedId } },
    });
    check(signing.data?.url, `signing link: ${JSON.stringify(signing.error)}`);
    const vendorSigning = await vendor.POST('/v1/orgs/{orgId}/projects/{id}/contract/sign', {
      params: { path: { orgId: seed.vendorOrgId, id: contractedId } },
    });
    check(vendorSigning.data?.url, `vendor signing link: ${JSON.stringify(vendorSigning.error)}`);
    const envelopeRef = `env_${signing.data.contractId}`;
    const signedAt = new Date().toISOString();
    const signatures = await fetch(
      `${CORE_API}/v1/webhooks/esign/mock`,
      signedHook(env['core-api']?.ESIGN_WEBHOOK_SECRET ?? '', [
        { envelopeRef, role: 'customer', outcome: 'signed', at: signedAt },
        { envelopeRef, role: 'vendor', outcome: 'signed', at: signedAt },
      ]),
    );
    check(signatures.ok, `e-sign webhook: ${signatures.status} ${await signatures.text()}`);
    const schedule = await asCustomer.GET('/v1/projects/{id}/milestones', {
      params: { path: { id: contractedId } },
    });
    const firstMilestone = schedule.data?.milestones[0];
    check(
      firstMilestone && schedule.data!.milestones.at(-1)?.kind === 'handover',
      `milestones: ${JSON.stringify(schedule.error ?? schedule.data)}`,
    );
    const funding = await asCustomer.POST('/v1/projects/{id}/milestones/{milestoneId}/fund', {
      params: { path: { id: contractedId, milestoneId: firstMilestone.id } },
      body: {},
      headers: { 'idempotency-key': randomUUID() },
    });
    check(funding.data, `funding: ${JSON.stringify(funding.error)}`);
    await aggregator({
      type: 'payment.captured',
      providerOrderRef: String(funding.data.checkout['orderRef']),
      providerPaymentRef: `pay_smoke_${Date.now()}`,
      amountPaise: firstMilestone.amountPaise,
      method: 'upi',
    });
    await eventually('milestone 1 funded', async () => {
      const { data } = await asCustomer.GET('/v1/projects/{id}/milestones', {
        params: { path: { id: contractedId } },
      });
      return data?.milestones[0]?.status === 'funded' ? true : undefined;
    });
    step(
      `both parties signed (mock e-sign); milestone 1 of ${schedule.data!.milestones.length} funded into a hold (₹${Number(firstMilestone.amountPaise) / 100})`,
    );
    // TP-10: the vendor hears the contract is signed and that milestone 1 is funded.
    const signedMail = await mailTo('vendor@example.com', 'Contract signed');
    const fundedMail = await mailTo('vendor@example.com', 'A milestone is funded');
    step(`vendor emailed: "${signedMail.Subject}", "${fundedMail.Subject}"`);

    // The plan's verify (R1-22 slice B): each milestone is completed with a proof photo, approved,
    // and released by Payments with Pricing's breakdown; the first payout settles; the handover's
    // release (the 10% retention) completes the project.
    // Added after a preview of the rule (adaptability.md §10.2, A6).
    const commissionRule = {
      kind: 'commission' as const,
      scope: `party:${seed.vendorOrgId}`,
      rateBps: 1000,
      effectiveFrom: new Date().toISOString(),
    };
    const previewed = await ops.POST('/admin/customise/previews', {
      body: { pricingRules: [commissionRule] },
    });
    check(previewed.data, `commission preview: ${JSON.stringify(previewed.error)}`);
    const rule = await ops.POST('/admin/pricing/rules', { body: commissionRule });
    check(rule.data, `commission rule: ${JSON.stringify(rule.error)}`);
    const proofPhoto = async () => {
      const upload = await vendor.POST('/v1/media/uploads', {
        body: {
          purpose: 'proof_photo',
          contentType: 'image/png',
          sizeBytes: PNG.byteLength,
          orgId: seed.vendorOrgId,
        },
      });
      check(upload.data, `proof upload: ${JSON.stringify(upload.error)}`);
      const put = await fetch(upload.data.upload.url, {
        method: 'PUT',
        headers: upload.data.upload.headers,
        body: PNG,
      });
      check(put.ok, `proof to S3: HTTP ${put.status}`);
      await vendor.POST('/v1/media/{mediaId}/complete', {
        params: { path: { mediaId: upload.data.id } },
      });
      return upload.data.id;
    };
    /**
     * A change request (R1-22 slice C, M7): the vendor proposes 120 sq ft instead of 100 as a new
     * quote version, the customer accepts, both sign the new contract version, and the unpaid
     * milestones are re-planned; the released first one stays as it was.
     */
    const changeRequest = async (releasedId: string) => {
      const quoteKey = 'quote.smoke.floor';
      let quoteTemplate = platformTemplates.data?.templates.find((t) => t.key === quoteKey)?.id;
      if (!quoteTemplate) {
        const created = await templatesApi.POST('/v1/platform/templates', {
          body: {
            type: 'quote',
            key: quoteKey,
            name: 'Floor tiling',
            content: {
              serviceCode: 'tiling',
              sections: [
                {
                  title: 'Floor',
                  lines: [{ workItemId: floorItem.id, quantityVar: 'floor_area' }],
                },
              ],
            },
            variablesSchema: { type: 'object' },
          },
        });
        check(created.data, `quote template: ${JSON.stringify(created.error)}`);
        await templatesApi.POST('/v1/platform/templates/{templateId}/publish', {
          params: { path: { templateId: created.data.id } },
        });
        quoteTemplate = created.data.id;
      }
      const card = await vendor.POST('/v1/orgs/{orgId}/rate-cards', {
        ...vendorOrg,
        body: { name: 'Bengaluru tiling rates', city: 'Bengaluru' },
      });
      check(card.data, `vendor rate card: ${JSON.stringify(card.error)}`);
      await vendor.POST('/v1/orgs/{orgId}/rate-cards/{cardId}/rates', {
        params: { path: { orgId: seed.vendorOrgId, cardId: card.data.id } },
        body: { workItemId: floorItem.id, ratePaise: '4500' },
      });
      const proposed = await vendor.POST('/v1/orgs/{orgId}/projects/{id}/changes', {
        params: { path: { orgId: seed.vendorOrgId, id: contractedId } },
        body: {
          templateId: quoteTemplate,
          variables: { city: 'Bengaluru', quantities: { floor_area: '120' } },
          reason: 'The customer added 20 sq ft of balcony floor.',
        },
      });
      // 120 sq ft × ₹45 + 18% GST = ₹6,372 against the ₹5,310 contract.
      check(
        proposed.data?.priceImpactPaise === '106200',
        `change request: ${JSON.stringify(proposed.error ?? proposed.data)}`,
      );
      const accepted = await asCustomer.POST('/v1/projects/{id}/changes/{changeId}/accept', {
        params: { path: { id: contractedId, changeId: proposed.data.id } },
      });
      check(accepted.data?.contract.version === 2, `accept: ${JSON.stringify(accepted.error)}`);
      await eventually('the changed contract PDF', async () => {
        const { data } = await asCustomer.GET('/v1/projects/{id}/contract/pdf', {
          params: { path: { id: contractedId } },
        });
        return data?.status === 'ready' ? true : undefined;
      });
      const resign = await asCustomer.POST('/v1/projects/{id}/contract/sign', {
        params: { path: { id: contractedId } },
      });
      check(resign.data?.url, `signing the change: ${JSON.stringify(resign.error)}`);
      const changedRef = `env_${resign.data.contractId}`;
      const at = new Date().toISOString();
      const both = await fetch(
        `${CORE_API}/v1/webhooks/esign/mock`,
        signedHook(env['core-api']?.ESIGN_WEBHOOK_SECRET ?? '', [
          { envelopeRef: changedRef, role: 'customer', outcome: 'signed', at },
          { envelopeRef: changedRef, role: 'vendor', outcome: 'signed', at },
        ]),
      );
      check(both.ok, `e-sign webhook (change): ${both.status}`);
      const replanned = await asCustomer.GET('/v1/projects/{id}/milestones', {
        params: { path: { id: contractedId } },
      });
      const rows = replanned.data?.milestones ?? [];
      check(
        rows[0]?.id === releasedId &&
          rows.slice(1).every((r) => r.contractId === accepted.data!.contract.id) &&
          rows.reduce((sum, r) => sum + BigInt(r.amountPaise), 0n) === 637200n,
        `re-planned milestones: ${JSON.stringify(replanned.data ?? replanned.error)}`,
      );
      step(
        `change request accepted (+₹1,062); contract v2 signed again; milestones 2–${rows.length} re-planned, milestone 1 kept`,
      );
      return rows;
    };
    /**
     * R1-23: the vendor's daily update, sent twice as an offline queue would, is recorded once; the
     * customer's home shows it with the money state, and the project thread carries a message.
     */
    const dailyUpdate = async () => {
      const update = {
        clientId: randomUUID(),
        workDate: new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10),
        notes: 'Floor levelled and the first room tiled.',
        progressPct: 30,
        photoIds: [await proofPhoto()],
        issues: [{ text: 'Waiting for the second batch of tiles.' }],
        materials: [{ name: 'Tile adhesive', quantity: '4', unit: 'bag' }],
        capturedAt: new Date().toISOString(),
      };
      const post = () =>
        vendor.POST('/v1/orgs/{orgId}/projects/{id}/updates', {
          params: { path: { orgId: seed.vendorOrgId, id: contractedId } },
          body: update,
        });
      const first = await post();
      const again = await post();
      check(
        first.response.status === 201 &&
          again.response.status === 200 &&
          again.data?.id === first.data?.id,
        `daily update: ${first.response.status}/${again.response.status} ${JSON.stringify(first.error ?? again.error)}`,
      );
      const home = await asCustomer.GET('/v1/projects/{id}/home', {
        params: { path: { id: contractedId } },
      });
      check(
        home.data?.updates.filter((u) => u.clientId === update.clientId).length === 1 &&
          home.data.money.releasedPaise !== '0',
        `project home: ${JSON.stringify(home.error ?? home.data?.money)}`,
      );
      const message = await asCustomer.POST('/v1/projects/{id}/messages', {
        params: { path: { id: contractedId } },
        body: { body: 'Can the grouting be grey?', clientId: randomUUID() },
      });
      check(message.response.status === 201, `thread: ${JSON.stringify(message.error)}`);
      const seen = await vendor.GET('/v1/orgs/{orgId}/projects/{id}/messages', {
        params: { path: { orgId: seed.vendorOrgId, id: contractedId }, query: {} },
      });
      check(
        seen.data?.messages.some((m) => !m.mine),
        `vendor thread: ${JSON.stringify(seen.error)}`,
      );
      step(
        `daily update sent twice, recorded once; the home shows it with ${home.data!.money.lines.length} money lines; the thread reached the vendor`,
      );
    };
    const milestoneStatus = async (index: number) =>
      (
        await asCustomer.GET('/v1/projects/{id}/milestones', {
          params: { path: { id: contractedId } },
        })
      ).data?.milestones[index]?.status;
    let milestones = schedule.data!.milestones;
    for (let index = 0; index < milestones.length; index += 1) {
      const m = milestones[index]!;
      const label = `milestone ${index + 1}`;
      if (index > 0) {
        const next = await asCustomer.POST('/v1/projects/{id}/milestones/{milestoneId}/fund', {
          params: { path: { id: contractedId, milestoneId: m.id } },
          body: {},
          headers: { 'idempotency-key': randomUUID() },
        });
        check(next.data, `${label} funding: ${JSON.stringify(next.error)}`);
        const paid =
          BigInt(m.amountPaise) +
          BigInt(next.data.milestone.feePaise) +
          BigInt(next.data.milestone.feeGstPaise);
        await aggregator({
          type: 'payment.captured',
          providerOrderRef: String(next.data.checkout['orderRef']),
          providerPaymentRef: `pay_smoke_${Date.now()}_${index}`,
          amountPaise: String(paid),
          method: 'upi',
        });
        await eventually(`${label} funded`, async () =>
          (await milestoneStatus(index)) === 'funded' ? true : undefined,
        );
      }
      const done = await vendor.POST(
        '/v1/orgs/{orgId}/projects/{id}/milestones/{milestoneId}/complete',
        {
          params: { path: { orgId: seed.vendorOrgId, id: contractedId, milestoneId: m.id } },
          body: { proofPhotoIds: [await proofPhoto()] },
        },
      );
      check(
        done.data?.status === 'completed',
        `${label} completion: ${JSON.stringify(done.error)}`,
      );
      const approved = await asCustomer.POST('/v1/projects/{id}/milestones/{milestoneId}/approve', {
        params: { path: { id: contractedId, milestoneId: m.id } },
      });
      check(approved.data, `${label} approval: ${JSON.stringify(approved.error)}`);
      await eventually(`${label} released`, async () =>
        (await milestoneStatus(index)) === 'released' ? true : undefined,
      );
      if (index === 0) {
        const holds = await payments.GET('/v1/holds', { params: { query: { purposeRef: m.id } } });
        const holdId = holds.data?.holds[0]?.id;
        check(holdId, `${label} hold: ${JSON.stringify(holds.error)}`);
        const commission = await asFinance.GET('/v1/invoices', { params: { query: { holdId } } });
        check(
          commission.data?.invoices.some((i) => i.kind === 'commission'),
          `${label} commission invoice: ${JSON.stringify(commission.data ?? commission.error)}`,
        );
        // Q3: the registered vendor's own tax invoice to the customer, issued on its behalf.
        check(
          commission.data!.invoices.some(
            (i) => i.kind === 'supply' && i.issuerGstin === '29AAKFS1234P1Z5',
          ),
          `${label} supplier invoice: ${JSON.stringify(commission.data)}`,
        );
        const payouts = await payments.GET('/v1/holds/{holdId}/payouts', {
          params: { path: { holdId } },
        });
        const payout = payouts.data?.payouts[0];
        check(payout?.providerTransferRef, `${label} payout: ${JSON.stringify(payouts.data)}`);
        await aggregator({
          type: 'transfer.settled',
          payoutId: payout.id,
          providerTransferRef: payout.providerTransferRef,
        });
        await eventually(`${label} payout settled`, async () => {
          const { data } = await payments.GET('/v1/holds/{holdId}/payouts', {
            params: { path: { holdId } },
          });
          return data?.payouts[0]?.status === 'settled' ? true : undefined;
        });
        step(
          `${label} completed with proof, approved, released with Pricing's breakdown (commission and the vendor's own invoice issued), payout settled`,
        );
        await dailyUpdate();
        milestones = await changeRequest(m.id);
      }
    }
    const finished = await asCustomer.GET('/v1/projects/{id}', {
      params: { path: { id: contractedId } },
    });
    check(finished.data?.status === 'completed', `project is ${finished.data?.status}`);
    step(
      `every milestone released; the handover's retention (${milestones.at(-1)!.title}) closed the project`,
    );

    // Quick jobs (R1-25): book → pay → assign → complete → approve → release → invoices, and an
    // issue that freezes the money (scripts/smoke-quick-jobs.ts).
    const secondStaffToken = await secondStaffSignIn();
    await smokeQuickJobs({
      asCustomer,
      vendor,
      ops,
      secondOps: createCoreApiClient({ baseUrl: CORE_API, getToken: () => secondStaffToken }),
      payments,
      asFinance,
      vendorOrgId: seed.vendorOrgId,
      vendorGstin: '29AAKFS1234P1Z5',
      siteAddressId: siteAddress.data.id,
      workItemId: floorItem.id,
      aggregator,
      mailTo,
      customerEmail: 'vendor@example.com',
      proofPhoto,
    });

    // A second city (R3-01, docs/design/cities.md): Hyderabad's platform rate for the smoke work
    // item, the customer's sites there and in planned Chennai, then a quick job end to end.
    const hydCard = await templatesApi.POST('/admin/pricing/rate-cards', {
      body: { name: 'Hyderabad rates', city: 'Hyderabad' },
    });
    check(hydCard.data, `Hyderabad rate card: ${JSON.stringify(hydCard.error)}`);
    const hydRate = await templatesApi.POST('/admin/pricing/rate-cards/{cardId}/rates', {
      params: { path: { cardId: hydCard.data.id } },
      body: { workItemId: floorItem.id, ratePaise: '4500' },
    });
    check(hydRate.data, `Hyderabad rate: ${JSON.stringify(hydRate.error)}`);
    const customerAddresses = createIdentityClient({
      baseUrl: IDENTITY,
      getToken: () => vendorToken,
    });
    const site2 = async (city: string, stateCode: 'TG' | 'TN', pincode: string) => {
      const res = await customerAddresses.POST('/v1/me/addresses', {
        body: {
          label: `Home, ${city}`,
          line1: '7, Temple Road',
          city,
          stateCode,
          pincode,
          contactName: 'Rohan Shetty',
        },
      });
      check(res.data, `${city} address: ${JSON.stringify(res.error)}`);
      return res.data.id;
    };
    await smokeSecondCity(
      {
        asCustomer,
        vendor,
        ops,
        secondOps: createCoreApiClient({ baseUrl: CORE_API, getToken: () => secondStaffToken }),
        payments,
        asFinance,
        vendorOrgId: seed.vendorOrgId,
        vendorGstin: '29AAKFS1234P1Z5',
        siteAddressId: siteAddress.data.id,
        workItemId: floorItem.id,
        aggregator,
        mailTo,
        customerEmail: 'vendor@example.com',
        proofPhoto,
      },
      {
        hyderabadAddressId: await site2('Hyderabad', 'TG', '500032'),
        chennaiAddressId: await site2('Chennai', 'TN', '600028'),
      },
    );
  }

  // Web push (R1-08): the PWAs read the VAPID key and register a browser; removed again so no
  // notification goes to this made-up endpoint.
  const key = await createCommsClient({ baseUrl: COMMS }).GET('/v1/push/public-key');
  check(key.data?.publicKey.length === 87, `push key: ${JSON.stringify(key.error)}`);
  const pushClient = createCommsClient({ baseUrl: COMMS, getToken: () => vendorToken });
  const browserEndpoint = `https://fcm.googleapis.com/fcm/send/smoke-${randomUUID()}`;
  const registered = await pushClient.POST('/v1/me/push-subscriptions', {
    body: {
      app: 'pro',
      endpoint: browserEndpoint,
      // A real browser's keys: Comms takes only a P-256 point and a 16-byte secret.
      keys: {
        p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
        auth: randomBytes(16).toString('base64url'),
      },
    },
  });
  check(registered.data, `push subscription: ${JSON.stringify(registered.error)}`);
  const removed = await pushClient.DELETE('/v1/me/push-subscriptions', {
    body: { endpoint: browserEndpoint },
  });
  check(removed.response.status === 204, `push removal: HTTP ${removed.response.status}`);
  step('web push key served; a browser registered and removed');

  step('smoke run finished');
} catch (error) {
  // An error without a message (a network failure, an AggregateError) shows its stack instead.
  process.stderr.write(
    `  ✗ ${error instanceof Error ? error.message || error.stack : String(error)}${
      error instanceof AggregateError ? ` (${error.errors.map(String).join('; ')})` : ''
    }\n`,
  );
  process.exit(1);
}
