// The storefront's public settings (configuration.md §4, R2-72): read from core-api every 60
// seconds, each value falling back to the registry's shipped default when the call fails or the
// value is not a whole number, so the pages never break.
import { describe, expect, it, vi } from 'vitest';
import { POLICIES } from '@platform/contracts/policies';
import { createCookieDays } from '../src/lib/cookie-days';
import {
  addMonths,
  dispatchWindowsFrom,
  dispatchWindowsOf,
  helplineFrom,
  policyVersions,
  PUBLIC_SETTING_DEFAULTS,
  publicSettings,
  reraRegistrationsFrom,
  reraRegistrationsOf,
  selfAuditFrom,
  SHIPPED_HELPLINE,
} from '../src/lib/public-settings';

const CORE = 'http://core.test';
const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe('public settings', () => {
  it('reads the values in force, revalidating every minute', async () => {
    const fetchImpl = answer(200, {
      values: {
        'commerce.samples.max_per_order': 3,
        'commerce.shared_carts.link_days': 30,
        'commerce.reorders.max_live': 9,
        'payments.bank_transfer.min_paise': 5_000_000,
      },
    });
    await expect(publicSettings(CORE, fetchImpl)).resolves.toEqual({
      ...PUBLIC_SETTING_DEFAULTS,
      samplesPerOrder: 3,
      shareDays: 30,
      bankTransferMinPaise: 5_000_000,
    });
    expect(fetchImpl).toHaveBeenCalledWith('http://core.test/v1/settings/public', {
      next: { revalidate: 60 },
      signal: expect.any(AbortSignal),
    });
  });

  it('falls back to the shipped defaults when core-api fails or cannot be reached', async () => {
    // Each the registry's shipped default (core-api's settings.ts files, C10).
    expect(PUBLIC_SETTING_DEFAULTS).toEqual({
      samplesPerOrder: 5,
      shareDays: 14,
      bankTransferMinPaise: 10_000_000,
      paymentWindowMinutes: 30,
      consultCutoffMinutes: 60,
      siteVisitCutoffMinutes: 240,
      quickJobCutoffMinutes: 240,
      quickJobReleaseHours: 72,
      milestoneReleaseDays: 7,
      claimWindowHours: 48,
      releaseAfterDeliveryDays: 7,
      grievanceAckHours: 24,
      grievanceResolveDays: 15,
      shortlistSize: 3,
      reopenDays: 7,
      referralDays: 7,
      pointsGoodsMultiple: 5,
      couponDays: 30,
      lineMaxQuantity: 100_000,
      kycWorkingDays: 2,
      boardLinkDays: 30,
      attributionCookieDays: 90,
      referralCookieDays: 7,
      leadResponseMinutes: 15,
      leadOpenHour: 9,
      leadCloseHour: 21,
      reviewPhotos: 6,
      warrantyReminderDays: 30,
      warrantyMaxDocuments: 5,
      // TD-02 (boq.md B1, B5, B6): a BOQ's rows, its upload's batches, its file kept; the cart.
      boqMaxRows: 200,
      boqBatchRows: 100,
      boqSourceDays: 365,
      cartMaxLines: 50,
      // FG-01 (inspection-fees.md §11): a paid inspection's free window; all of it back later.
      inspectionFreeCancelHours: 24,
      inspectionLateRefundBps: 10_000,
    });
    await expect(publicSettings(CORE, answer(503, { error: {} }))).resolves.toEqual(
      PUBLIC_SETTING_DEFAULTS,
    );
    await expect(publicSettings(CORE, answer(429, { error: {} }))).resolves.toEqual(
      PUBLIC_SETTING_DEFAULTS,
    );
    await expect(publicSettings(CORE, answer(200, { nope: true }))).resolves.toEqual(
      PUBLIC_SETTING_DEFAULTS,
    );
    const down = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(publicSettings(CORE, down)).resolves.toEqual(PUBLIC_SETTING_DEFAULTS);
  });

  it('reads a paid inspection’s window and late share, refusing a share past all of it (FG-01)', async () => {
    const read = (values: Record<string, unknown>) => publicSettings(CORE, answer(200, { values }));
    await expect(
      read({
        'projects.inspections.fee_free_cancel_hours': 0,
        'projects.inspections.fee_late_refund_bps': 5_000,
      }),
    ).resolves.toMatchObject({ inspectionFreeCancelHours: 0, inspectionLateRefundBps: 5_000 });
    await expect(
      read({
        'projects.inspections.fee_free_cancel_hours': -1,
        'projects.inspections.fee_late_refund_bps': 10_001,
      }),
    ).resolves.toMatchObject({ inspectionFreeCancelHours: 24, inspectionLateRefundBps: 10_000 });
  });

  it('stops waiting after a moment and uses the defaults', async () => {
    // Never answers until its signal gives up, as fetch does (1.5 s; AbortSignal.timeout's timer
    // is Node's own, so fake timers do not reach it).
    const slow = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );
    await expect(publicSettings(CORE, slow)).resolves.toEqual(PUBLIC_SETTING_DEFAULTS);
  });

  it('keeps the default for a value that is missing or not a whole number', async () => {
    const odd = answer(200, {
      values: { 'commerce.samples.max_per_order': '7', 'commerce.shared_carts.link_days': 21 },
    });
    await expect(publicSettings(CORE, odd)).resolves.toEqual({
      ...PUBLIC_SETTING_DEFAULTS,
      shareDays: 21,
    });
    const zero = answer(200, { values: { 'commerce.samples.max_per_order': 0 } });
    await expect(publicSettings(CORE, zero)).resolves.toEqual(PUBLIC_SETTING_DEFAULTS);
    // An amount may be nothing (every milestone may then be paid by transfer), never below it.
    const amounts = answer(200, { values: { 'payments.bank_transfer.min_paise': 0 } });
    await expect(publicSettings(CORE, amounts)).resolves.toMatchObject({ bankTransferMinPaise: 0 });
    const negative = answer(200, { values: { 'payments.bank_transfer.min_paise': -1 } });
    await expect(publicSettings(CORE, negative)).resolves.toEqual(PUBLIC_SETTING_DEFAULTS);
  });
});

describe('S3 keys (R2-74)', () => {
  it('reads the numbers the policies publish from their settings', async () => {
    const fetchImpl = answer(200, {
      values: {
        'checkout.payment.window_minutes': 45,
        'scheduling.types.quick_job.cutoff_minutes': 360,
        'support.deadlines.grievance.resolve_days': 20,
        'growth.referrals.claim_window_days': 14,
        'network.kyc.turnaround_working_days': 3,
        'crm.leads.first_response_minutes': 30,
        'crm.business_hours.open_hour_ist': 0,
        'crm.business_hours.close_hour_ist': 24,
      },
    });
    await expect(publicSettings(CORE, fetchImpl)).resolves.toMatchObject({
      leadResponseMinutes: 30,
      // Midnight opens a day; 24 is not an hour of one, so the default stands.
      leadOpenHour: 0,
      leadCloseHour: 21,
      paymentWindowMinutes: 45,
      quickJobCutoffMinutes: 360,
      grievanceResolveDays: 20,
      referralDays: 14,
      kycWorkingDays: 3,
      shortlistSize: 3,
    });
  });

  it('reads how many photos a review takes, which may be none', async () => {
    const none = answer(200, { values: { 'reviews.limits.max_photos': 0 } });
    await expect(publicSettings(CORE, none)).resolves.toMatchObject({ reviewPhotos: 0 });
    const three = answer(200, { values: { 'reviews.limits.max_photos': 3 } });
    await expect(publicSettings(CORE, three)).resolves.toMatchObject({ reviewPhotos: 3 });
    const odd = answer(200, { values: { 'reviews.limits.max_photos': -1 } });
    await expect(publicSettings(CORE, odd)).resolves.toMatchObject({ reviewPhotos: 6 });
  });

  it('offers the dispatch windows in force, else the shipped ones', async () => {
    const key = 'search.offers.dispatch_windows_days';
    await expect(
      dispatchWindowsOf(CORE, answer(200, { values: { [key]: [2, 5, 10] } })),
    ).resolves.toEqual([2, 5, 10]);
    await expect(dispatchWindowsOf(CORE, answer(503, { error: {} }))).resolves.toEqual([1, 3, 7]);
    // Not rising, empty, too many, out of bounds or not whole days: the shipped choices.
    for (const odd of [[5, 2], [], [1, 2, 3, 4, 5, 6, 7], [0, 3], [3, 61], [1.5], '1,3', null])
      expect(dispatchWindowsFrom({ [key]: odd }), JSON.stringify(odd)).toEqual([1, 3, 7]);
  });
});

describe('the cookie lifetimes the proxy sets (privacy.cookies.*, R2-74)', () => {
  const settings = (attributionCookieDays: number, referralCookieDays: number) => ({
    ...PUBLIC_SETTING_DEFAULTS,
    attributionCookieDays,
    referralCookieDays,
  });

  it('answers the shipped days at once, then the values read in the background', async () => {
    let now = 0;
    const read = vi.fn(async () => settings(30, 14));
    const days = createCookieDays(read, () => now);
    expect(days()).toEqual({ attributionCookieDays: 90, referralCookieDays: 7 });
    await vi.waitFor(() =>
      expect(days()).toEqual({ attributionCookieDays: 30, referralCookieDays: 14 }),
    );
    // Read again only once a minute has passed.
    now = 59_000;
    days();
    expect(read).toHaveBeenCalledTimes(1);
    now = 60_000;
    days();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps the values held when core-api cannot answer, or the app is not configured', async () => {
    let now = 0;
    let fail = false;
    const read = vi.fn(async () => {
      if (fail) throw new Error('web is missing configuration: CORE_API_URL');
      return settings(45, 3);
    });
    const days = createCookieDays(read, () => now);
    days();
    await vi.waitFor(() => expect(days().referralCookieDays).toBe(3));
    fail = true;
    now = 120_000;
    days();
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(days()).toEqual({ attributionCookieDays: 45, referralCookieDays: 3 });
  });
});

describe('policy versions (configuration.md C7)', () => {
  const shipped = Object.fromEntries(
    Object.entries(POLICIES).map(([slug, p]) => [
      slug,
      { version: p.version, effective: p.effective },
    ]),
  );

  it('shows the version in force and its date, and the shipped one for a policy not answered', async () => {
    const live = answer(200, {
      values: {},
      policies: {
        refunds: { version: '2026-12-v1', effective: '2026-12-01' },
        terms: { version: 'v9', effective: '2026-12-01' },
      },
    });
    await expect(policyVersions(CORE, live)).resolves.toEqual({
      ...shipped,
      refunds: { version: '2026-12-v1', effective: '2026-12-01' },
    });
  });

  it('keeps the values when the versions are malformed', async () => {
    const odd = answer(200, { values: { 'commerce.samples.max_per_order': 3 }, policies: 'x' });
    await expect(policyVersions(CORE, odd)).resolves.toEqual(shipped);
    await expect(publicSettings(CORE, odd)).resolves.toMatchObject({ samplesPerOrder: 3 });
  });

  it('falls back to the shipped versions when core-api fails or answers none', async () => {
    await expect(policyVersions(CORE, answer(503, { error: {} }))).resolves.toEqual(shipped);
    await expect(policyVersions(CORE, answer(200, { values: {} }))).resolves.toEqual(shipped);
  });
});

describe('the National Consumer Helpline and the self-audit (TC-01 CP8, CP10)', () => {
  it('reads the helpline in force, each value the shipped one when unusable', () => {
    expect(helplineFrom({})).toEqual(SHIPPED_HELPLINE);
    expect(
      helplineFrom({
        'support.consumer_helpline.shown': false,
        'support.consumer_helpline.phone': '1800-11-4000',
        'support.consumer_helpline.url': 'javascript:alert(1)',
        'support.consumer_helpline.commission_url': 'https://e-jagriti.gov.in',
      }),
    ).toEqual({
      shown: false,
      phone: '1800-11-4000',
      url: SHIPPED_HELPLINE.url,
      commissionUrl: 'https://e-jagriti.gov.in',
    });
  });

  it('publishes the latest certificate and says when the next is due', () => {
    const certificate = (auditedOn: string) => ({
      audited_on: auditedOn,
      period: `Year to ${auditedOn}`,
      signed_by: 'A. Officer',
      designation: 'Director',
      statement: 'We found no dark pattern.',
    });
    expect(selfAuditFrom({})).toEqual({ latest: null, earlier: [], dueOn: null });
    const audit = selfAuditFrom({
      'compliance.dark_patterns.certificates': [
        certificate('2026-01-31'),
        { ...certificate('2027-01-31'), certificate_url: 'https://example.com/c.pdf' },
        { ...certificate('2027-06-01'), statement: '<script>' },
      ],
      'compliance.dark_patterns.renew_months': 13,
    });
    expect(audit.latest).toMatchObject({
      auditedOn: '2027-01-31',
      signedBy: 'A. Officer',
      certificateUrl: 'https://example.com/c.pdf',
    });
    expect(audit.earlier.map((c) => c.auditedOn)).toEqual(['2026-01-31']);
    expect(audit.dueOn).toBe('2028-02-29');
  });

  it('adds months as a calendar does', () => {
    expect(addMonths('2026-03-31', 12)).toBe('2027-03-31');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-11-15', 2)).toBe('2027-01-15');
  });
});

describe('the platform’s RERA agent registrations (TC-06, service-licences.md SL7)', () => {
  it('shows none as shipped, and one per state with the state’s name', () => {
    expect(reraRegistrationsFrom({})).toEqual([]);
    expect(
      reraRegistrationsFrom({
        'brand.rera.agent_registrations': [
          { state: '29', number: 'PRM/KA/RERA/1251/310/AG/180514/001234' },
          { state: 'KA', number: 'A1' },
          { state: '27', number: '<b>x</b>' },
        ],
      }),
    ).toEqual([
      {
        stateCode: '29',
        stateName: 'Karnataka',
        number: 'PRM/KA/RERA/1251/310/AG/180514/001234',
      },
    ]);
  });

  it('shows none when core-api cannot answer', async () => {
    expect(await reraRegistrationsOf(CORE, answer(503, {}))).toEqual([]);
  });
});
