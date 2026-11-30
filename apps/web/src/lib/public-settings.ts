// The deployment's public settings (docs/design/configuration.md §4, R2-72): the limits and windows
// the storefront shows, read from `GET /v1/settings/public` instead of copies in this app, so an
// admin's change in the Settings console reaches customers without a release. Revalidated every
// 60 seconds as core-api's own Cache-Control says; when core-api cannot answer in time (or rate
// limits, 429), or answers a value that is not one, the registry's shipped default stands in (C6),
// so no page breaks or waits on it. Where the cart answers its own sample cap, pages use that.
import { homeCityOf, nextDayCitiesOf } from '@platform/contracts/cities';
import { stateName } from '@platform/contracts/gst-states';
import { POLICIES, type PolicySlug } from '@platform/contracts/policies';
import { z } from 'zod';
import { LAUNCH_CITY, SAMPLE_NEXT_DAY_CITY } from './site';
import type { Fetch } from './fetch';

/** §4: the apps revalidate every 60 seconds. */
const PUBLIC_SETTINGS_TTL_SECONDS = 60;
/** A page waits this long for the values before the defaults stand in. */
const PUBLIC_SETTINGS_TIMEOUT_MS = 1_500;

export interface PublicSettings {
  /** `commerce.samples.max_per_order`: D22's sample box. */
  samplesPerOrder: number;
  /** `commerce.shared_carts.link_days`: how long a new shared cart link works (H1). */
  shareDays: number;
  /** `payments.bank_transfer.min_paise`: a milestone from this much may be paid by transfer (D35). */
  bankTransferMinPaise: number;
  // S3 (R2-74): the numbers the policies and pages publish (C7), no longer copied here.
  /** An unpaid checkout, booking or milestone lapses after this. */
  paymentWindowMinutes: number;
  /** A customer cancels or moves a consultation, site visit or quick job until this before it. */
  consultCutoffMinutes: number;
  siteVisitCutoffMinutes: number;
  quickJobCutoffMinutes: number;
  /** A done quick job's or milestone's money goes to the vendor after this unless an issue. */
  quickJobReleaseHours: number;
  milestoneReleaseDays: number;
  /** Damage to delivered goods is reported within this of the customer's confirmation. */
  claimWindowHours: number;
  /** A delivered order's money goes to the seller after this unless a claim is open. */
  releaseAfterDeliveryDays: number;
  grievanceAckHours: number;
  grievanceResolveDays: number;
  /** Vendors proposed for a project. */
  shortlistSize: number;
  /** A resolved request reopens when the customer writes within this. */
  reopenDays: number;
  /** A new account enters a referral code within this of joining (G1). */
  referralDays: number;
  /** Points pay at most 1/n of an order's goods; their coupon runs this many days (G4). */
  pointsGoodsMultiple: number;
  couponDays: number;
  /** The most of one item a buyer asks for on a line. */
  lineMaxQuantity: number;
  /** Working days a trade application waits for its review. */
  kycWorkingDays: number;
  /** How long a client board's approval link works. */
  boardLinkDays: number;
  /** The privacy notice's cookie lifetimes (C7): the campaign cookie and a referral link's code. */
  attributionCookieDays: number;
  referralCookieDays: number;
  /** CRM's lead promise (crm.md L3): the first call within this, in business hours (IST). */
  leadResponseMinutes: number;
  leadOpenHour: number;
  leadCloseHour: number;
  /** `reviews.limits.max_photos`: the most photos a review takes; may be none. */
  reviewPhotos: number;
  /** The warranty wallet (warranties.md Q8, §4): the reminder's lead time, documents per warranty. */
  warrantyReminderDays: number;
  warrantyMaxDocuments: number;
  /** BOQ imports (boq.md B1, B6; TD-02): rows a BOQ holds, rows one request sends, file kept. */
  boqMaxRows: number;
  boqBatchRows: number;
  boqSourceDays: number;
  /** `commerce.cart.max_lines`: the most items a cart holds (B5's batches). */
  cartMaxLines: number;
  /**
   * FG-01 (inspection-fees.md §11): a paid inspection's free window before the visit, and the
   * share refunded on a later cancellation (bps); the rest is the platform's cancellation charge.
   */
  inspectionFreeCancelHours: number;
  inspectionLateRefundBps: number;
}

/** The registry's shipped defaults (core-api's `settings.ts` files), used only as a fallback. */
export const PUBLIC_SETTING_DEFAULTS: PublicSettings = {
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
  // IT Rules 2021 r.3(2)(a), stricter than the E-Commerce Rules' 48 hours and a month (FG-02).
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
  boqMaxRows: 200,
  boqBatchRows: 100,
  boqSourceDays: 365,
  cartMaxLines: 50,
  inspectionFreeCancelHours: 24,
  inspectionLateRefundBps: 10_000,
};

const KEYS: Record<keyof PublicSettings, string> = {
  samplesPerOrder: 'commerce.samples.max_per_order',
  shareDays: 'commerce.shared_carts.link_days',
  bankTransferMinPaise: 'payments.bank_transfer.min_paise',
  paymentWindowMinutes: 'checkout.payment.window_minutes',
  consultCutoffMinutes: 'scheduling.types.consult.cutoff_minutes',
  siteVisitCutoffMinutes: 'scheduling.types.site_visit.cutoff_minutes',
  quickJobCutoffMinutes: 'scheduling.types.quick_job.cutoff_minutes',
  quickJobReleaseHours: 'projects.quick_jobs.auto_release_hours',
  milestoneReleaseDays: 'projects.milestones.auto_release_days',
  claimWindowHours: 'commerce.claims.window_hours',
  releaseAfterDeliveryDays: 'commerce.release.after_delivery_days',
  grievanceAckHours: 'support.deadlines.grievance.respond_hours',
  grievanceResolveDays: 'support.deadlines.grievance.resolve_days',
  shortlistSize: 'projects.shortlist.size',
  reopenDays: 'support.tickets.reopen_days',
  referralDays: 'growth.referrals.claim_window_days',
  pointsGoodsMultiple: 'growth.points.goods_multiple',
  couponDays: 'growth.coupons.valid_days',
  lineMaxQuantity: 'commerce.line.max_quantity',
  kycWorkingDays: 'network.kyc.turnaround_working_days',
  boardLinkDays: 'boards.client.link_days',
  attributionCookieDays: 'privacy.cookies.attribution_days',
  referralCookieDays: 'privacy.cookies.referral_days',
  leadResponseMinutes: 'crm.leads.first_response_minutes',
  leadOpenHour: 'crm.business_hours.open_hour_ist',
  leadCloseHour: 'crm.business_hours.close_hour_ist',
  reviewPhotos: 'reviews.limits.max_photos',
  warrantyReminderDays: 'aftersales.warranties.reminder_days',
  warrantyMaxDocuments: 'aftersales.warranties.max_documents',
  boqMaxRows: 'commerce.boq.max_rows',
  boqBatchRows: 'commerce.boq.batch_rows',
  boqSourceDays: 'commerce.boq.source_retention_days',
  cartMaxLines: 'commerce.cart.max_lines',
  inspectionFreeCancelHours: 'projects.inspections.fee_free_cancel_hours',
  inspectionLateRefundBps: 'projects.inspections.fee_late_refund_bps',
};

const Count = z.number().int().positive();
/** An hour of the day (IST): midnight is 0. */
const Hour = z.number().int().min(0).max(23);
/** A share in basis points: none of it to all of it. */
const Bps = z.number().int().min(0).max(10_000);
/** An amount, a review's photos and a free window may be nothing; JSON carries paise whole. */
const schemaOf = (name: keyof PublicSettings): z.ZodNumber => {
  if (
    name === 'bankTransferMinPaise' ||
    name === 'reviewPhotos' ||
    name === 'inspectionFreeCancelHours'
  ) {
    return z.number().int().nonnegative();
  }
  if (name === 'inspectionLateRefundBps') return Bps;
  return name === 'leadOpenHour' || name === 'leadCloseHour' ? Hour : Count;
};

/** What the policies publish (C7), as they state it: hours where a policy says hours. */
export interface PolicyFacts {
  paymentWindowMinutes: number;
  cancelCutoffHours: { consult: number; site_visit: number; quick_job: number };
  quickJobAutoReleaseHours: number;
  milestoneAutoReleaseDays: number;
  materialsClaimHours: number;
  materialsReleaseDays: number;
  grievanceAckHours: number;
  grievanceResolveDays: number;
  shortlistSize: number;
  attributionCookieDays: number;
  referralCookieDays: number;
  /**
   * FG-01: a paid site inspection's cancellation terms: the whole fee back until `freeCancelHours`
   * before the visit, then `lateRefundBps` of it; `lateChargeBps` is what the platform keeps then
   * (0: no cancellation charge, as shipped).
   */
  inspection: { freeCancelHours: number; lateRefundBps: number; lateChargeBps: number };
}

/** A cutoff in minutes as a policy says it: hours, to two places at most. */
const hoursOf = (minutes: number) => Math.round((minutes / 60) * 100) / 100;

export const policyFactsOf = (s: PublicSettings): PolicyFacts => ({
  paymentWindowMinutes: s.paymentWindowMinutes,
  cancelCutoffHours: {
    consult: hoursOf(s.consultCutoffMinutes),
    site_visit: hoursOf(s.siteVisitCutoffMinutes),
    quick_job: hoursOf(s.quickJobCutoffMinutes),
  },
  quickJobAutoReleaseHours: s.quickJobReleaseHours,
  milestoneAutoReleaseDays: s.milestoneReleaseDays,
  materialsClaimHours: s.claimWindowHours,
  materialsReleaseDays: s.releaseAfterDeliveryDays,
  grievanceAckHours: s.grievanceAckHours,
  grievanceResolveDays: s.grievanceResolveDays,
  shortlistSize: s.shortlistSize,
  attributionCookieDays: s.attributionCookieDays,
  referralCookieDays: s.referralCookieDays,
  inspection: {
    freeCancelHours: s.inspectionFreeCancelHours,
    lateRefundBps: s.inspectionLateRefundBps,
    lateChargeBps: 10_000 - s.inspectionLateRefundBps,
  },
});

/** The shipped facts, for a page rendered without a request (tests, a prerender). */
export const SHIPPED_POLICY_FACTS = policyFactsOf(PUBLIC_SETTING_DEFAULTS);
const Version = z.object({
  version: z.string().regex(/^\d{4}-\d{2}-v\d+$/),
  effective: z.iso.date(),
});
const Answer = z.object({
  values: z.record(z.string(), z.unknown()),
  // Narrowed per policy below, so a fault there never costs the values.
  policies: z.unknown().optional(),
  // The mode and the edition (editions.md §4.4), narrowed by `lib/edition.ts`.
  platform: z.unknown().optional(),
});

/** The public answer, or nothing when core-api cannot give one in time (the defaults stand in). */
export async function publicAnswer(
  coreApiUrl: string,
  fetchImpl: Fetch,
): Promise<z.infer<typeof Answer>> {
  try {
    const res = await fetchImpl(new URL('/v1/settings/public', coreApiUrl).toString(), {
      next: { revalidate: PUBLIC_SETTINGS_TTL_SECONDS },
      signal: AbortSignal.timeout(PUBLIC_SETTINGS_TIMEOUT_MS),
    });
    const parsed = res.ok ? Answer.safeParse(await res.json()) : null;
    if (parsed?.success) return parsed.data;
  } catch {
    // Unreachable or too slow: the defaults.
  }
  return { values: {} };
}

export type PolicyVersions = Record<PolicySlug, { version: string; effective: string }>;

/**
 * Each policy's version and the date it took effect (configuration.md C7): a change to a number a
 * policy publishes moves its version in the Settings console. A policy core-api does not answer
 * for (when it cannot answer in time) keeps the version shipped in the contracts.
 */
export async function policyVersions(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<PolicyVersions> {
  const answered = z
    .record(z.string(), z.unknown())
    .safeParse((await publicAnswer(coreApiUrl, fetchImpl)).policies);
  const policies = answered.success ? answered.data : {};
  return Object.fromEntries(
    (Object.keys(POLICIES) as PolicySlug[]).map((slug) => {
      const live = Version.safeParse(policies[slug]);
      const shipped = { version: POLICIES[slug].version, effective: POLICIES[slug].effective };
      return [slug, live.success ? live.data : shipped];
    }),
  ) as PolicyVersions;
}

/** Each public value this app uses, or its default when it is missing or not a whole number. */
export async function publicSettings(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<PublicSettings> {
  const { values } = await publicAnswer(coreApiUrl, fetchImpl);
  const read = (name: keyof PublicSettings) => {
    const value = schemaOf(name).safeParse(values[KEYS[name]]);
    return value.success ? value.data : PUBLIC_SETTING_DEFAULTS[name];
  };
  return Object.fromEntries(
    (Object.keys(KEYS) as (keyof PublicSettings)[]).map((name) => [name, read(name)]),
  ) as unknown as PublicSettings;
}

/** `search.offers.dispatch_windows_days`'s shipped value: the "ships within" choices, in days. */
export const SHIPPED_DISPATCH_WINDOWS: readonly number[] = [1, 3, 7];
/** As the register holds them and Search reads them: up to six whole days of 1 to 60, rising. */
const DispatchWindows = z
  .array(z.number().int().min(1).max(60))
  .min(1)
  .max(6)
  .refine((days) => days.every((d, i) => i === 0 || d > days[i - 1]!));

/** The dispatch windows in a public settings answer, the shipped ones when missing or unusable. */
export function dispatchWindowsFrom(values: Readonly<Record<string, unknown>>): readonly number[] {
  const windows = DispatchWindows.safeParse(values['search.offers.dispatch_windows_days']);
  return windows.success ? windows.data : SHIPPED_DISPATCH_WINDOWS;
}

/** The storefront's dispatch filter in force (R2-74); the shipped one when core-api cannot answer. */
export async function dispatchWindowsOf(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<readonly number[]> {
  return dispatchWindowsFrom((await publicAnswer(coreApiUrl, fetchImpl)).values);
}

// S4 (R2-75): the cities the site starts from, read with the values above (one answer). The
// reading of each value is @platform/contracts' (`cities.ts`), as in Seller Hub.

export interface SiteCities {
  /** `commerce.cities.home`: where pages without a city of their own price and book in. */
  home: string;
  /** `commerce.samples.next_day_cities`: where a seller that offers it delivers next day. */
  nextDaySamples: string[];
}

/** The cities in a public settings answer, each the shipped one when missing or unusable. */
export function citiesFrom(values: Readonly<Record<string, unknown>>): SiteCities {
  return {
    home: homeCityOf(values['commerce.cities.home']) ?? LAUNCH_CITY,
    nextDaySamples: nextDayCitiesOf(values['commerce.samples.next_day_cities']) ?? [
      SAMPLE_NEXT_DAY_CITY,
    ],
  };
}

/** The cities in force; the shipped ones when core-api cannot answer in time. */
export async function siteCitiesOf(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<SiteCities> {
  return citiesFrom((await publicAnswer(coreApiUrl, fetchImpl)).values);
}

// TC-01 (consumer-protection-2026.md CP8, CP10): the National Consumer Helpline and the yearly
// dark-pattern self-audit, read with the values above. A value core-api cannot give, or one that
// is not one, falls back to the shipped one, so the help page always says where else to go.

export interface ConsumerHelpline {
  /** `support.consumer_helpline.shown`: whether the help page and a grievance name it. */
  shown: boolean;
  phone: string;
  /** Where a complaint is registered with NCH, and where one is filed with a commission. */
  url: string;
  commissionUrl: string;
}

export const SHIPPED_HELPLINE: ConsumerHelpline = {
  shown: true,
  phone: '1915',
  url: 'https://consumerhelpline.gov.in',
  commissionUrl: 'https://edaakhil.nic.in',
};

const HelplinePhone = z.string().regex(/^[0-9+][0-9 -]{2,19}$/);
/** An address a customer opens: https only (the register's own pattern), never a script. */
const HttpsUrl = z
  .string()
  .max(300)
  .regex(/^https:\/\/[^\s<>"]+$/);

/** The helpline in a public settings answer, each value the shipped one when missing or unusable. */
export function helplineFrom(values: Readonly<Record<string, unknown>>): ConsumerHelpline {
  const read = <T>(schema: z.ZodType<T>, key: string, shipped: T): T => {
    const value = schema.safeParse(values[key]);
    return value.success ? value.data : shipped;
  };
  return {
    shown: read(z.boolean(), 'support.consumer_helpline.shown', SHIPPED_HELPLINE.shown),
    phone: read(HelplinePhone, 'support.consumer_helpline.phone', SHIPPED_HELPLINE.phone),
    url: read(HttpsUrl, 'support.consumer_helpline.url', SHIPPED_HELPLINE.url),
    commissionUrl: read(
      HttpsUrl,
      'support.consumer_helpline.commission_url',
      SHIPPED_HELPLINE.commissionUrl,
    ),
  };
}

/** The helpline in force; the shipped one when core-api cannot answer in time. */
export async function helplineOf(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<ConsumerHelpline> {
  return helplineFrom((await publicAnswer(coreApiUrl, fetchImpl)).values);
}

/** One yearly self-audit certificate, as `compliance.dark_patterns.certificates` holds it. */
export interface SelfAuditCertificate {
  auditedOn: string;
  period: string;
  signedBy: string;
  designation: string;
  statement: string;
  certificateUrl: string | null;
}

export interface SelfAudit {
  /** The latest certificate, or none when none is published yet. */
  latest: SelfAuditCertificate | null;
  /** The earlier ones, newest first. */
  earlier: SelfAuditCertificate[];
  /** The day the next is due: the latest's date plus `renew_months`; null without one. */
  dueOn: string | null;
}

const Line = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[^<>\n]+$/);
const Certificate = z
  .object({
    audited_on: z.iso.date(),
    period: Line,
    signed_by: Line,
    designation: Line,
    statement: z
      .string()
      .min(1)
      .max(2000)
      .regex(/^[^<>]+$/),
    certificate_url: HttpsUrl.optional(),
  })
  .transform((c): SelfAuditCertificate => ({
    auditedOn: c.audited_on,
    period: c.period,
    signedBy: c.signed_by,
    designation: c.designation,
    statement: c.statement,
    certificateUrl: c.certificate_url ?? null,
  }));
const SHIPPED_RENEW_MONTHS = 12;

/** `2026-03-31` plus a number of months, as a calendar date (the last day when the month is short). */
export function addMonths(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** The self-audit in a public settings answer; certificates that do not fit are left out. */
export function selfAuditFrom(values: Readonly<Record<string, unknown>>): SelfAudit {
  const raw = values['compliance.dark_patterns.certificates'];
  const certificates = (Array.isArray(raw) ? raw : [])
    .map((item) => Certificate.safeParse(item))
    .flatMap((parsed) => (parsed.success ? [parsed.data] : []))
    .sort((a, b) => (a.auditedOn < b.auditedOn ? 1 : a.auditedOn > b.auditedOn ? -1 : 0));
  const months = z
    .number()
    .int()
    .min(1)
    .max(24)
    .safeParse(values['compliance.dark_patterns.renew_months']);
  const [latest = null, ...earlier] = certificates;
  return {
    latest,
    earlier,
    dueOn: latest
      ? addMonths(latest.auditedOn, months.success ? months.data : SHIPPED_RENEW_MONTHS)
      : null,
  };
}

/** The self-audit in force; none published when core-api cannot answer in time. */
export async function selfAuditOf(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<SelfAudit> {
  return selfAuditFrom((await publicAnswer(coreApiUrl, fetchImpl)).values);
}

// ---- The platform's RERA agent registrations (service-licences.md SL7, TC-06) -----------------

/** One registration with a state's RERA, as `brand.rera.agent_registrations` holds it. */
export interface ReraRegistration {
  /** The two-digit GST state code. */
  stateCode: string;
  stateName: string;
  number: string;
}

/** The services whose pages show the platform's registration: property sales (RERA Act s.10). */
export const PROPERTY_SALE_SERVICES: ReadonlySet<string> = new Set(['property_sale']);

const Registration = z.object({
  state: z.string().regex(/^\d{2}$/),
  number: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9/. -]{0,59}$/),
});

/** The registrations in a public settings answer; one that does not fit is left out; none shipped. */
export function reraRegistrationsFrom(
  values: Readonly<Record<string, unknown>>,
): ReraRegistration[] {
  const raw = values['brand.rera.agent_registrations'];
  return (Array.isArray(raw) ? raw : [])
    .map((item) => Registration.safeParse(item))
    .flatMap((parsed) =>
      parsed.success
        ? [
            {
              stateCode: parsed.data.state,
              stateName: stateName(parsed.data.state),
              number: parsed.data.number,
            },
          ]
        : [],
    );
}

/** The registrations in force; none when core-api cannot answer in time. */
export async function reraRegistrationsOf(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<ReraRegistration[]> {
  return reraRegistrationsFrom((await publicAnswer(coreApiUrl, fetchImpl)).values);
}
