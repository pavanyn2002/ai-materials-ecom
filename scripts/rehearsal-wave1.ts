// `pnpm rehearse:wave1` (R1-60, docs/rehearsals/wave1.md): Wave 1's launch gate rehearsed on the
// local stack, through the same APIs the apps call. After `pnpm smoke` (the demo vendor verified,
// the anchor sellers onboarded, the tiling packages and products loaded):
//   - 20 projects in Bengaluru, each from its own customer: a package quote, the request, Ops'
//     match and shortlist, the customer's choice and the contract, both signatures (mock e-sign),
//     then every milestone funded into a hold (mock aggregator), completed with a proof photo,
//     approved, released with Pricing's breakdown and paid out, to the handover that completes it;
//     the first six also order their materials from the two anchor sellers, delivered and released;
//   - 100 quick jobs from the same customers: booked, paid in full, confirmed by Ops, accepted,
//     completed with proof, approved, released and paid out;
//   - daily reconciliation of the day (Payments' RECONCILE_TODAY, local only), and every break it
//     opens counted as unexplained;
//   - each payout's time from release to settlement, in working days.
// The mock bank settles each payout when the run reports its transfer, at once. Writes
// .local/rehearsal/wave1.json and exits non-zero when an exit criterion fails.
import { randomUUID } from 'node:crypto';
import {
  aggregator,
  coreApi,
  holdOf,
  istDate,
  memberSession,
  otpSession,
  paymentsApi,
  proofPhoto,
  reconcile,
  seed,
  serviceToken,
  settlePayout,
  signedByBoth,
  siteAddress,
  staffToken,
  startNow,
  workingDaysBetween,
  writeReport,
  type CoreApi,
  type Payments,
  type PayoutTiming,
} from './rehearsal-kit';
import { check, eventually, step } from './smoke-kit';
import { catalogue } from './smoke-materials';

const PROJECTS = Number(process.env.REHEARSAL_PROJECTS ?? 20);
const QUICK_JOBS = Number(process.env.REHEARSAL_QUICK_JOBS ?? 100);
const MATERIALS_PROJECTS = Number(process.env.REHEARSAL_MATERIALS_PROJECTS ?? 6);
/** The exit criterion: payouts within 2 working days of approval. */
const PAYOUT_WORKING_DAYS = 2;
const PROJECT_PACKAGE = 'smoke-floor-tiling';
const QUICK_JOB_PACKAGE = 'smoke-tile-repair';
/** smoke-marketplace.ts's second anchor seller. */
const SECOND_ANCHOR = { email: 'seller2@example.com' };

interface Customer {
  email: string;
  client: CoreApi;
  addressId: string;
}

interface Run {
  ops: CoreApi;
  vendor: CoreApi;
  payments: Payments;
  asFinance: Payments;
  customers: Customer[];
  anchors: { orgId: string; client: CoreApi }[];
  variants: { tiles: string; adhesive: string };
  payouts: (PayoutTiming & { what: string })[];
  failures: string[];
}

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

async function signInCustomers(n: number): Promise<Customer[]> {
  const out: Customer[] = [];
  for (let i = 1; i <= n; i += 1) {
    const email = `wave1-${String(i).padStart(3, '0')}@example.com`;
    const { sessionToken } = await otpSession(email);
    out.push({
      email,
      client: coreApi(sessionToken),
      addressId: await siteAddress(sessionToken, i),
    });
  }
  return out;
}

/** Both anchor sellers sell the smoke tiles and adhesive on a Bengaluru price list. */
async function anchorSellers(r: Pick<Run, 'ops'>, variants: Run['variants']) {
  const second = await otpSession(SECOND_ANCHOR.email);
  check(second.activeOrgId, `${SECOND_ANCHOR.email} has no seller organisation: run pnpm smoke`);
  const anchors = [
    {
      orgId: seed.sellerOrgId,
      client: coreApi(await memberSession('seller@example.com', seed.sellerOrgId)),
    },
    { orgId: second.activeOrgId, client: coreApi(second.sessionToken) },
  ];
  for (const anchor of anchors) {
    const prices = await r.ops.PUT('/admin/commerce/price-list', {
      body: {
        sellerOrgId: anchor.orgId,
        city: 'Bengaluru',
        items: [
          { variantId: variants.tiles, pricePaise: '100000', unit: 'BOX' },
          { variantId: variants.adhesive, pricePaise: '40000', unit: 'BAG', minQuantity: 2 },
        ],
      },
    });
    check(prices.data, `price list of ${anchor.orgId}: ${JSON.stringify(prices.error)}`);
  }
  return anchors;
}

/** A project's materials from one anchor seller: ordered, paid, delivered, released, paid out. */
async function materialsOrder(r: Run, customer: Customer, projectId: string, n: number) {
  const anchor = r.anchors[n % r.anchors.length]!;
  const project = { params: { path: { projectId } } };
  const line = async (variantId: string, quantity: number) => {
    const res = await customer.client.POST('/v1/projects/{projectId}/materials', {
      ...project,
      body: { variantId, quantity },
    });
    check(res.data, `materials list line: ${JSON.stringify(res.error)}`);
    return res.data.id;
  };
  const tiles = await line(r.variants.tiles, 12);
  const adhesive = await line(r.variants.adhesive, 4);
  // 12 boxes at ₹1,000 and 4 bags at ₹400, with 18% GST: ₹16,048.
  const total = '1604800';
  const placed = await customer.client.POST('/v1/projects/{projectId}/materials-orders', {
    params: { path: { projectId }, header: { 'idempotency-key': randomUUID() } },
    body: {
      sellerOrgId: anchor.orgId,
      lines: [
        { itemId: tiles, quantity: 12 },
        { itemId: adhesive, quantity: 4 },
      ],
      siteNote: 'Rehearsal: ground floor.',
    },
  });
  check(
    placed.data?.order.money.amountPaise === total,
    `materials order: ${JSON.stringify(placed.error ?? placed.data?.order.money)}`,
  );
  const id = placed.data.order.id;
  await aggregator({
    type: 'payment.captured',
    providerOrderRef: String(placed.data.checkout['orderRef']),
    providerPaymentRef: `pay_rh_mat_${randomUUID()}`,
    amountPaise: total,
    method: 'upi',
  });
  const status = async () =>
    (await customer.client.GET('/v1/materials-orders/{id}', { params: { path: { id } } })).data
      ?.status;
  await eventually(`materials order ${id} paid`, async () =>
    (await status()) === 'paid' ? true : undefined,
  );
  const at = { params: { path: { orgId: anchor.orgId, id } } };
  const confirmed = await anchor.client.POST('/v1/orgs/{orgId}/materials-orders/{id}/confirm', {
    ...at,
    body: { promisedDate: today() },
  });
  check(confirmed.data?.status === 'confirmed', `confirm: ${JSON.stringify(confirmed.error)}`);
  const sent = await anchor.client.POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
    ...at,
    body: { vehicleNumber: 'KA01AB1234' },
  });
  check(sent.data?.status === 'dispatched', `dispatch: ${JSON.stringify(sent.error)}`);
  const done = await anchor.client.POST('/v1/orgs/{orgId}/materials-orders/{id}/deliver', {
    ...at,
    body: {
      proofPhotoIds: [await proofPhoto(anchor.client, anchor.orgId)],
      receivedBy: 'Rehearsal site supervisor',
    },
  });
  check(done.data?.status === 'delivered', `delivery: ${JSON.stringify(done.error)}`);
  // Payments' auto-release seven days on, now: the breakdown core-api scheduled (as smoke does).
  const scheduled = (await r.ops.GET('/admin/materials-orders/{id}', { params: { path: { id } } }))
    .data?.release;
  check(scheduled, 'the scheduled release');
  const hold = await holdOf(r.payments, id);
  const { netPaise: _net, ...breakdown } = scheduled;
  const released = await r.payments.POST('/v1/holds/{holdId}/release', {
    params: { path: { holdId: hold.id } },
    body: breakdown as never,
  });
  check(released.data, `materials release: ${JSON.stringify(released.error)}`);
  await eventually(`materials order ${id} released`, async () =>
    (await status()) === 'released' ? true : undefined,
  );
  r.payouts.push({ what: `materials ${id}`, ...(await settlePayout(r.payments, hold.id)) });
}

/** One project from request to handover; its milestones' count. */
async function project(r: Run, customer: Customer, n: number): Promise<number> {
  const quote = await customer.client.POST('/v1/packages/{slug}/quotes', {
    params: { path: { slug: PROJECT_PACKAGE } },
    body: { city: 'Bengaluru', quantity: '100' },
    headers: { 'idempotency-key': randomUUID() },
  });
  check(quote.data, `project ${n} package quote: ${JSON.stringify(quote.error)}`);
  const requested = await customer.client.POST('/v1/projects', {
    body: {
      addressId: customer.addressId,
      packageQuoteId: quote.data.id,
      request: {
        scope: `Rehearsal project ${n}: retile the bathroom floor, about 100 sq ft.`,
        budgetBand: '1l_3l',
        timeline: 'within_1m',
        propertyType: 'apartment',
      },
    },
    headers: { 'idempotency-key': randomUUID() },
  });
  check(requested.data, `project ${n} request: ${JSON.stringify(requested.error)}`);
  const id = requested.data.id;
  const path = { params: { path: { id } } };
  const match = await r.ops.POST('/admin/projects/{id}/match', path);
  check(
    match.data?.shortlist.some((s) => s.orgId === seed.vendorOrgId),
    `project ${n} matching: ${JSON.stringify(match.error ?? match.data)}`,
  );
  const shortlisted = await r.ops.POST('/admin/projects/{id}/shortlist', {
    ...path,
    body: { vendorOrgIds: [seed.vendorOrgId], note: 'Rehearsal: the bench tiler' },
  });
  check(shortlisted.data, `project ${n} shortlist: ${JSON.stringify(shortlisted.error)}`);
  const chosen = await customer.client.POST('/v1/projects/{id}/choose', {
    ...path,
    body: { vendorOrgId: seed.vendorOrgId, startDate: today() },
    headers: { 'idempotency-key': randomUUID() },
  });
  check(chosen.data, `project ${n} contract: ${JSON.stringify(chosen.error)}`);
  await eventually(
    `project ${n} contract PDF`,
    async () => {
      const { data } = await customer.client.GET('/v1/projects/{id}/contract/pdf', path);
      return data?.status === 'ready' ? true : undefined;
    },
    60_000,
  );
  const signing = await customer.client.POST('/v1/projects/{id}/contract/sign', path);
  check(signing.data?.contractId, `project ${n} signing: ${JSON.stringify(signing.error)}`);
  const vendorSigning = await r.vendor.POST('/v1/orgs/{orgId}/projects/{id}/contract/sign', {
    params: { path: { orgId: seed.vendorOrgId, id } },
  });
  check(vendorSigning.data, `project ${n} vendor signing: ${JSON.stringify(vendorSigning.error)}`);
  await signedByBoth(signing.data.contractId);
  if (n <= MATERIALS_PROJECTS) await materialsOrder(r, customer, id, n);

  const milestones = async () =>
    (await customer.client.GET('/v1/projects/{id}/milestones', path)).data?.milestones ?? [];
  const plan = await eventually(`project ${n} milestones`, async () => {
    const rows = await milestones();
    return rows.length > 0 && rows.at(-1)?.kind === 'handover' ? rows : undefined;
  });
  for (const [index, m] of plan.entries()) {
    const label = `project ${n} milestone ${index + 1}`;
    const funded = await customer.client.POST('/v1/projects/{id}/milestones/{milestoneId}/fund', {
      params: { path: { id, milestoneId: m.id } },
      body: {},
      headers: { 'idempotency-key': randomUUID() },
    });
    check(funded.data, `${label} funding: ${JSON.stringify(funded.error)}`);
    const paid =
      BigInt(m.amountPaise) +
      BigInt(funded.data.milestone.feePaise ?? '0') +
      BigInt(funded.data.milestone.feeGstPaise ?? '0');
    await aggregator({
      type: 'payment.captured',
      providerOrderRef: String(funded.data.checkout['orderRef']),
      providerPaymentRef: `pay_rh_${randomUUID()}`,
      amountPaise: String(paid),
      method: 'upi',
    });
    const statusOf = async () => (await milestones())[index]?.status;
    await eventually(`${label} funded`, async () =>
      (await statusOf()) === 'funded' ? true : undefined,
    );
    const done = await r.vendor.POST(
      '/v1/orgs/{orgId}/projects/{id}/milestones/{milestoneId}/complete',
      {
        params: { path: { orgId: seed.vendorOrgId, id, milestoneId: m.id } },
        body: { proofPhotoIds: [await proofPhoto(r.vendor, seed.vendorOrgId)] },
      },
    );
    check(done.data?.status === 'completed', `${label} completion: ${JSON.stringify(done.error)}`);
    const approved = await customer.client.POST(
      '/v1/projects/{id}/milestones/{milestoneId}/approve',
      { params: { path: { id, milestoneId: m.id } } },
    );
    check(approved.data, `${label} approval: ${JSON.stringify(approved.error)}`);
    await eventually(`${label} released`, async () =>
      (await statusOf()) === 'released' ? true : undefined,
    );
    const hold = await holdOf(r.payments, m.id);
    r.payouts.push({ what: label, ...(await settlePayout(r.payments, hold.id)) });
  }
  const finished = await customer.client.GET('/v1/projects/{id}', path);
  check(finished.data?.status === 'completed', `project ${n} is ${finished.data?.status}`);
  return plan.length;
}

/** One quick job from booking to payout. */
async function quickJob(r: Run, customer: Customer, n: number): Promise<void> {
  const quote = await customer.client.POST('/v1/packages/{slug}/quotes', {
    params: { path: { slug: QUICK_JOB_PACKAGE } },
    body: { city: 'Bengaluru', quantity: '1' },
    headers: { 'idempotency-key': randomUUID() },
  });
  check(quote.data, `quick job ${n} quote: ${JSON.stringify(quote.error)}`);
  const slots = await customer.client.GET('/v1/quick-jobs/slots', {
    params: {
      query: { packageQuoteId: quote.data.id, addressId: customer.addressId, days: 14 },
    },
  });
  const startsAt = slots.data?.starts[0];
  check(startsAt, `quick job ${n} slots: ${JSON.stringify(slots.error ?? slots.data)}`);
  const booked = await customer.client.POST('/v1/quick-jobs', {
    body: {
      packageQuoteId: quote.data.id,
      addressId: customer.addressId,
      startsAt,
      notes: `Rehearsal job ${n}.`,
    },
    headers: { 'idempotency-key': randomUUID() },
  });
  check(booked.data, `quick job ${n} booking: ${JSON.stringify(booked.error)}`);
  const id = booked.data.job.id;
  await aggregator({
    type: 'payment.captured',
    providerOrderRef: String(booked.data.checkout['orderRef']),
    providerPaymentRef: `pay_rh_job_${randomUUID()}`,
    amountPaise: booked.data.job.money.totalPaise,
    method: 'upi',
  });
  const status = async () =>
    (await customer.client.GET('/v1/quick-jobs/{id}', { params: { path: { id } } })).data?.status;
  await eventually(`quick job ${n} paid`, async () =>
    (await status()) === 'paid' ? true : undefined,
  );
  const assigned = await r.ops.POST('/admin/quick-jobs/{id}/assign', {
    params: { path: { id } },
    body: { vendorOrgId: seed.vendorOrgId, note: 'Rehearsal: the bench tiler' },
  });
  check(assigned.data?.holdId, `quick job ${n} assignment: ${JSON.stringify(assigned.error)}`);
  const at = { params: { path: { orgId: seed.vendorOrgId, id } } };
  const accepted = await r.vendor.POST('/v1/orgs/{orgId}/quick-jobs/{id}/accept', at);
  check(accepted.data, `quick job ${n} acceptance: ${JSON.stringify(accepted.error)}`);
  await startNow(id);
  const done = await r.vendor.POST('/v1/orgs/{orgId}/quick-jobs/{id}/complete', {
    ...at,
    body: { proofPhotoIds: [await proofPhoto(r.vendor, seed.vendorOrgId)] },
  });
  check(
    done.data?.status === 'completed',
    `quick job ${n} completion: ${JSON.stringify(done.error)}`,
  );
  const approved = await customer.client.POST('/v1/quick-jobs/{id}/approve', {
    params: { path: { id } },
  });
  check(approved.data, `quick job ${n} approval: ${JSON.stringify(approved.error)}`);
  await eventually(`quick job ${n} released`, async () =>
    (await status()) === 'released' ? true : undefined,
  );
  r.payouts.push({
    what: `quick job ${n}`,
    ...(await settlePayout(r.payments, assigned.data.holdId)),
  });
}

async function main() {
  const startedAt = new Date().toISOString();
  process.stdout.write(`rehearsal: Wave 1 (${PROJECTS} projects, ${QUICK_JOBS} quick jobs)\n`);
  const staff = await staffToken();
  const ops = coreApi(staff);
  const run: Run = {
    ops,
    vendor: coreApi(await memberSession('vendor@example.com', seed.vendorOrgId)),
    payments: paymentsApi(await serviceToken()),
    asFinance: paymentsApi(staff),
    customers: await signInCustomers(PROJECTS),
    anchors: [],
    variants: { tiles: '', adhesive: '' },
    payouts: [],
    failures: [],
  };
  const { tiles, adhesive } = await catalogue({ ops });
  run.variants = { tiles, adhesive };
  run.anchors = await anchorSellers(run, run.variants);
  step(`${run.customers.length} customers signed in with their sites; two anchor sellers priced`);

  let projectsDone = 0;
  let milestones = 0;
  for (let n = 1; n <= PROJECTS; n += 1) {
    try {
      milestones += await project(run, run.customers[(n - 1) % run.customers.length]!, n);
      projectsDone += 1;
    } catch (error) {
      run.failures.push(`project ${n}: ${(error as Error).message}`);
    }
  }
  step(`${projectsDone} of ${PROJECTS} projects completed (${milestones} milestones released)`);

  let jobsDone = 0;
  for (let n = 1; n <= QUICK_JOBS; n += 1) {
    try {
      await quickJob(run, run.customers[(n - 1) % run.customers.length]!, n);
      jobsDone += 1;
    } catch (error) {
      run.failures.push(`quick job ${n}: ${(error as Error).message}`);
    }
  }
  step(`${jobsDone} of ${QUICK_JOBS} quick jobs completed and paid out`);

  // Daily reconciliation of today, every money movement of the run in it (RECONCILE_TODAY).
  const day = istDate();
  const reconciled = await reconcile(run.asFinance, day);
  step(
    `reconciliation of ${day}: the aggregator's ${reconciled.lines} lines imported, trial balance ${reconciled.run.trialBalancePaise}, ${reconciled.run.breaksFound} breaks found, ${reconciled.open.length} open`,
  );

  const late = run.payouts.filter(
    (p) => workingDaysBetween(p.releasedAt, p.settledAt) > PAYOUT_WORKING_DAYS,
  );
  const longestMs = Math.max(
    0,
    ...run.payouts.map((p) => Date.parse(p.settledAt) - Date.parse(p.releasedAt)),
  );
  const criteria = {
    projects: { target: PROJECTS, measured: projectsDone, pass: projectsDone === PROJECTS },
    quickJobs: { target: QUICK_JOBS, measured: jobsDone, pass: jobsDone === QUICK_JOBS },
    materialsOrders: {
      target: MATERIALS_PROJECTS,
      measured: run.payouts.filter((p) => p.what.startsWith('materials')).length,
      pass: run.payouts.filter((p) => p.what.startsWith('materials')).length === MATERIALS_PROJECTS,
    },
    reconciliation: {
      target: 'every line of the day matched, zero unexplained breaks, trial balance 0',
      measured: {
        reportLines: reconciled.lines,
        breaksFound: reconciled.run.breaksFound,
        open: reconciled.open.length,
        trialBalancePaise: reconciled.run.trialBalancePaise,
      },
      pass:
        reconciled.lines > 0 &&
        reconciled.open.length === 0 &&
        reconciled.run.trialBalancePaise === '0',
    },
    payouts: {
      target: `within ${PAYOUT_WORKING_DAYS} working days of release`,
      measured: { count: run.payouts.length, late: late.length, longestSeconds: longestMs / 1000 },
      pass: late.length === 0 && run.payouts.length > 0,
    },
  };
  const pass = Object.values(criteria).every((c) => c.pass) && run.failures.length === 0;
  const file = writeReport('wave1', {
    startedAt,
    finishedAt: new Date().toISOString(),
    pass,
    criteria,
    failures: run.failures,
    openBreaks: reconciled.open,
    payouts: run.payouts,
  });
  step(`report written to ${file}: ${pass ? 'PASS' : 'FAIL'}`);
  for (const failure of run.failures.slice(0, 20)) process.stdout.write(`  ✗ ${failure}\n`);
  if (!pass) process.exit(1);
}

await main();
