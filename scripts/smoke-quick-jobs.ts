// Quick jobs on the running stack (R1-25, docs/design/quick-jobs.md), called from scripts/smoke.ts:
// the plan's verify. A tile repair booked as a two-hour quick job is paid in full into a hold at
// booking (D19), Ops confirm the vendor holding the time, the vendor accepts, completes with a
// proof photo and is approved; Payments releases with the commission and the vendor's own invoice,
// and the customer is asked for a review. A second job's issue freezes its hold until Ops release
// it. The 72-hour auto-release runs in core-api's tests (quick-job-work.test.ts), which control
// the clock; so does the rule that a job is completed no earlier than just before its time, which
// the smoke run checks once and then meets by moving the job's start. Safe to re-run: the package
// is made once and each run books the next free times. Run with Projects (editions.md §7).
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { createCoreApiClient } from '../packages/contracts/src/clients/core-api/index';
import type { createPaymentsClient } from '../packages/contracts/src/clients/payments/index';
import { localAdminUrl } from './local-env';
import { check, eventually, step } from './smoke-kit';

type CoreApi = ReturnType<typeof createCoreApiClient>;
type Payments = ReturnType<typeof createPaymentsClient>;

/**
 * The booked time arrives. A vendor completes a job no earlier than 30 minutes before its time
 * (R1-52) and the smoke run cannot wait for a slot, so it stands in for the clock: it moves the
 * accepted job, and its booking by the same amount, to start now in the local database. The
 * database rightly refuses to move a booking, so this one local transaction runs without triggers.
 */
async function startNow(jobId: string): Promise<void> {
  const client = new pg.Client({ connectionString: localAdminUrl('smoke') });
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

export interface QuickJobSmoke {
  /** The customer (the demo user, who also owns the demo vendor). */
  asCustomer: CoreApi;
  vendor: CoreApi;
  /** Staff with Ops and catalogue permissions. */
  ops: CoreApi;
  /** A second Ops member, who approves what the first asks (R1-52). */
  secondOps: CoreApi;
  /** A service client that reads holds; a finance client that reads invoices. */
  payments: Payments;
  asFinance: Payments;
  vendorOrgId: string;
  vendorGstin: string;
  siteAddressId: string;
  /** The smoke run's labour-only floor tiling work item, with its Bengaluru rate of ₹45. */
  workItemId: string;
  aggregator: (event: Record<string, unknown>) => Promise<void>;
  mailTo: (address: string, subjectPart: string) => Promise<{ Subject: string }>;
  customerEmail: string;
  proofPhoto: () => Promise<string>;
}

const SLUG = 'smoke-tile-repair';
/** 20 sq ft × ₹45 = ₹900, plus 18% GST. */
const PRICE = '106200';
const ALL_DAY = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  startMinute: 0,
  endMinute: 1440,
}));

/**
 * Book → pay → Ops confirm → accept → complete with proof, in a city at an address; returns the
 * job and its hold.
 */
async function bookAndComplete(
  s: QuickJobSmoke,
  label: string,
  place: { city: string; addressId: string } = { city: 'Bengaluru', addressId: s.siteAddressId },
) {
  const { asCustomer, vendor, ops } = s;
  const orgPath = { orgId: s.vendorOrgId };
  const quote = await asCustomer.POST('/v1/packages/{slug}/quotes', {
    params: { path: { slug: SLUG } },
    body: { city: place.city, quantity: '1' },
    headers: { 'idempotency-key': randomUUID() },
  });
  check(quote.data?.totalPaise === PRICE, `${label} quote: ${JSON.stringify(quote.error)}`);
  const slots = await asCustomer.GET('/v1/quick-jobs/slots', {
    params: { query: { packageQuoteId: quote.data.id, addressId: place.addressId, days: 14 } },
  });
  const startsAt = slots.data?.starts[0];
  check(startsAt, `${label} slots: ${JSON.stringify(slots.error ?? slots.data)}`);
  const booked = await asCustomer.POST('/v1/quick-jobs', {
    body: {
      packageQuoteId: quote.data.id,
      addressId: place.addressId,
      startsAt,
      notes: 'Ring the bell twice.',
    },
    headers: { 'idempotency-key': randomUUID() },
  });
  check(
    booked.data?.job.status === 'pending_payment' && booked.data.job.money.totalPaise === PRICE,
    `${label} booking: ${JSON.stringify(booked.error ?? booked.data)}`,
  );
  const jobId = booked.data.job.id;
  await s.aggregator({
    type: 'payment.captured',
    providerOrderRef: String(booked.data.checkout['orderRef']),
    providerPaymentRef: `pay_smoke_job_${Date.now()}`,
    amountPaise: PRICE,
    method: 'upi',
  });
  const status = async () =>
    (await asCustomer.GET('/v1/quick-jobs/{id}', { params: { path: { id: jobId } } })).data?.status;
  await eventually(`${label} paid`, async () => ((await status()) === 'paid' ? true : undefined));
  const candidates = await ops.GET('/admin/quick-jobs/{id}/candidates', {
    params: { path: { id: jobId }, query: {} },
  });
  check(
    candidates.data?.vendors.some((v) => v.orgId === s.vendorOrgId && v.free),
    `${label} candidates: ${JSON.stringify(candidates.error ?? candidates.data)}`,
  );
  const assigned = await ops.POST('/admin/quick-jobs/{id}/assign', {
    params: { path: { id: jobId } },
    body: { vendorOrgId: s.vendorOrgId, note: 'Our tiler on the bench' },
  });
  check(
    assigned.data?.status === 'assigned' && assigned.data.holdId,
    `${label} assignment: ${JSON.stringify(assigned.error)}`,
  );
  const accepted = await vendor.POST('/v1/orgs/{orgId}/quick-jobs/{id}/accept', {
    params: { path: { ...orgPath, id: jobId } },
  });
  check(
    accepted.data?.status === 'accepted' && accepted.data.site?.line1,
    `${label} acceptance: ${JSON.stringify(accepted.error ?? accepted.data)}`,
  );
  const complete = {
    params: { path: { ...orgPath, id: jobId } },
    body: { proofPhotoIds: [await s.proofPhoto()] },
  };
  const early = await vendor.POST('/v1/orgs/{orgId}/quick-jobs/{id}/complete', complete);
  check(
    early.error?.error.code === 'JOB_NOT_STARTED',
    `${label} completed before its time: ${JSON.stringify(early.error ?? early.data)}`,
  );
  await startNow(jobId);
  const done = await vendor.POST('/v1/orgs/{orgId}/quick-jobs/{id}/complete', complete);
  check(done.data?.status === 'completed', `${label} completion: ${JSON.stringify(done.error)}`);
  return { jobId, holdId: assigned.data.holdId, startsAt, status };
}

export async function smokeQuickJobs(s: QuickJobSmoke): Promise<void> {
  const { asCustomer, vendor, ops } = s;
  const orgPath = { orgId: s.vendorOrgId };
  // The vendor keeps its calendar open round the clock, so the run finds a time whenever it runs.
  const hours = await vendor.PUT('/v1/orgs/{orgId}/scheduling/hours', {
    params: { path: orgPath },
    body: { hours: ALL_DAY },
  });
  check(hours.data, `vendor hours: ${JSON.stringify(hours.error)}`);
  const existing = (
    await ops.GET('/admin/catalogue/packages', { params: { query: {} } })
  ).data?.packages.find((p) => p.slug === SLUG);
  const packageId =
    existing?.id ??
    (
      await ops.POST('/admin/catalogue/packages', {
        body: {
          slug: SLUG,
          serviceCode: 'tiling',
          name: 'Tile repair',
          summary: 'Replace cracked floor tiles, up to 20 sq ft, labour only.',
          kind: 'fixed',
          unit: 'nos',
          minQuantity: '1',
          maxQuantity: '1',
          lines: [{ workItemId: s.workItemId, perUnit: '20' }],
          jobMinutes: 120,
        },
      })
    ).data?.id;
  check(packageId, 'quick-job package');
  if (existing?.status !== 'active') {
    await ops.POST('/admin/catalogue/packages/{id}/status', {
      params: { path: { id: packageId } },
      body: { status: 'active' },
    });
  }

  const first = await bookAndComplete(s, 'quick job 1');
  step(
    `quick job booked for ${first.startsAt}, paid in full into a hold (₹1,062), confirmed by Ops, accepted, completed with a proof photo`,
  );
  const approved = await asCustomer.POST('/v1/quick-jobs/{id}/approve', {
    params: { path: { id: first.jobId } },
  });
  check(approved.data, `quick job approval: ${JSON.stringify(approved.error)}`);
  await eventually('quick job 1 released', async () =>
    (await first.status()) === 'released' ? true : undefined,
  );
  const invoices = await eventually('quick job invoices', async () => {
    const { data } = await s.asFinance.GET('/v1/invoices', {
      params: { query: { holdId: first.holdId } },
    });
    return data && data.invoices.length > 0 ? data.invoices : undefined;
  });
  check(
    invoices.some((i) => i.kind === 'commission') &&
      invoices.some((i) => i.kind === 'supply' && i.issuerGstin === s.vendorGstin),
    `quick job invoices: ${JSON.stringify(invoices)}`,
  );
  const review = await s.mailTo(s.customerEmail, 'How did your job go');
  step(
    `quick job approved and released with the commission and the vendor's own invoices; review prompt emailed: "${review.Subject}"`,
  );

  const second = await bookAndComplete(s, 'quick job 2');
  const issue = await asCustomer.POST('/v1/quick-jobs/{id}/issue', {
    params: { path: { id: second.jobId } },
    body: { issue: 'One of the new tiles is already cracked.' },
  });
  check(issue.data?.status === 'issue', `quick job issue: ${JSON.stringify(issue.error)}`);
  const holds = await s.payments.GET('/v1/holds', {
    params: { query: { purposeRef: second.jobId } },
  });
  const hold = holds.data?.holds[0];
  check(
    hold?.disputed === true && hold.status === 'held',
    `quick job hold after the issue: ${JSON.stringify(holds.data ?? holds.error)}`,
  );
  const refused = await asCustomer.POST('/v1/quick-jobs/{id}/approve', {
    params: { path: { id: second.jobId } },
  });
  check(refused.error?.error.code === 'JOB_INVALID_STATE', 'approval while an issue is open');
  const resolved = await ops.POST('/admin/quick-jobs/{id}/resolve', {
    params: { path: { id: second.jobId } },
    body: { outcome: 'release', note: 'The vendor re-laid the tile.' },
  });
  check(
    resolved.data?.decision?.status === 'pending',
    `quick job release request: ${JSON.stringify(resolved.error ?? resolved.data)}`,
  );
  // A release on a dispute takes two Ops members (R1-52): the one who asked cannot approve it.
  const own = await ops.POST('/admin/quick-jobs/{id}/release/approve', {
    params: { path: { id: second.jobId } },
  });
  check(own.error?.error.code === 'OWN_REQUEST', 'the asker approving their own release');
  const released = await s.secondOps.POST('/admin/quick-jobs/{id}/release/approve', {
    params: { path: { id: second.jobId } },
  });
  check(released.data, `quick job release approval: ${JSON.stringify(released.error)}`);
  await eventually('quick job 2 released', async () =>
    (await second.status()) === 'released' ? true : undefined,
  );
  step(
    'a second quick job’s issue froze its hold (disputed at Payments) until one Ops member asked and another approved its release',
  );
}

/** The local seed's fake Telangana registration (core-api `seed:cities`, D30). */
const TELANGANA_GSTIN = '36AAAAA0000A1Z5';

export interface SecondCitySmoke {
  /** The customer's site in Hyderabad (live) and in Chennai (planned), from the local seed. */
  hyderabadAddressId: string;
  chennaiAddressId: string;
}

/**
 * R3-01 (docs/design/cities.md): a quick job in a second city runs end to end and the platform's
 * invoice comes from its Telangana GSTIN; a city still planned takes no booking.
 */
export async function smokeSecondCity(s: QuickJobSmoke, c: SecondCitySmoke): Promise<void> {
  const registry = await s.asCustomer.GET('/v1/cities');
  const hyderabad = registry.data?.cities.find((city) => city.slug === 'hyderabad');
  check(
    hyderabad?.status === 'live',
    `Hyderabad is not live: ${JSON.stringify(registry.error ?? registry.data)}`,
  );
  const job = await bookAndComplete(s, 'Hyderabad quick job', {
    city: 'Hyderabad',
    addressId: c.hyderabadAddressId,
  });
  const approved = await s.asCustomer.POST('/v1/quick-jobs/{id}/approve', {
    params: { path: { id: job.jobId } },
  });
  check(approved.data, `Hyderabad approval: ${JSON.stringify(approved.error)}`);
  await eventually('Hyderabad quick job released', async () =>
    (await job.status()) === 'released' ? true : undefined,
  );
  const invoices = await eventually('Hyderabad invoices', async () => {
    const { data } = await s.asFinance.GET('/v1/invoices', {
      params: { query: { holdId: job.holdId } },
    });
    return data && data.invoices.some((i) => i.kind === 'commission') ? data.invoices : undefined;
  });
  const commission = invoices.find((i) => i.kind === 'commission');
  check(
    commission && commission.issuerGstin === TELANGANA_GSTIN,
    `Hyderabad commission invoice issued by ${commission?.issuerGstin}, not ${TELANGANA_GSTIN}`,
  );
  const supply = invoices.find((i) => i.kind === 'supply');
  check(
    supply?.issuerGstin === s.vendorGstin && supply.placeOfSupply === '36',
    `Hyderabad supply invoice: ${JSON.stringify(supply)}`,
  );
  step(
    `a Hyderabad quick job ran end to end; the platform's commission invoice ${commission.number} came from its Telangana GSTIN, the vendor's own to a Telangana place of supply`,
  );

  const quote = await s.asCustomer.POST('/v1/packages/{slug}/quotes', {
    params: { path: { slug: SLUG } },
    body: { city: 'Bengaluru', quantity: '1' },
    headers: { 'idempotency-key': randomUUID() },
  });
  check(quote.data, `quote for the planned city: ${JSON.stringify(quote.error)}`);
  const refused = await s.asCustomer.POST('/v1/quick-jobs', {
    body: {
      packageQuoteId: quote.data.id,
      addressId: c.chennaiAddressId,
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
    },
    headers: { 'idempotency-key': randomUUID() },
  });
  check(
    refused.error?.error.code === 'CITY_NOT_LIVE',
    `a booking in planned Chennai: ${JSON.stringify(refused.error ?? refused.data)}`,
  );
  step('a booking in Chennai, still planned, was refused (CITY_NOT_LIVE)');
}
