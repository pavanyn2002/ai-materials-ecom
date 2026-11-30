// Quick jobs for the customer (public-site.md §3; quick-jobs.md §3, §5): where a booking is in its
// steps, what the job page asks of the customer in each state, the money in words, and the free
// cancellation window. The API stays the authority: these rules only decide what to offer.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { z } from 'zod';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountJobs } from '../../i18n/messages/lib-account-jobs';
import { moment, rupees, type Tone } from './format';

const t = (locale: Locale) => translator(locale, libAccountJobs);

type Ok<P extends keyof CoreApiPaths, M extends 'get' | 'post'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type Job = Ok<'/v1/quick-jobs/{id}', 'get'>;
/** What booking a held quote charges now, line by line (consumer-protection-2026.md CP7). */
export type BookingCharge = Ok<'/v1/quick-jobs/charge', 'get'>;
export type JobStatus = Job['status'];

const PKQ = /^pkq_[0-9A-HJKMNP-TV-Z]{26}$/;
const ADR = /^adr_[0-9A-HJKMNP-TV-Z]{26}$/;
export const PACKAGE_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const CITY_NAME = /^[A-Za-z .-]{2,80}$/;
export const QUANTITY = /^\d{1,6}(\.\d{1,2})?$/;
export { JOB_ID } from './ids';

export const JOB_TONE: Record<JobStatus, Tone> = {
  pending_payment: 'waiting',
  // An installation paid with its goods (installation.md §3): a time once they arrive.
  unscheduled: 'safe',
  paid: 'safe',
  assigned: 'safe',
  accepted: 'safe',
  completed: 'waiting',
  issue: 'problem',
  approved: 'safe',
  settling: 'safe',
  released: 'done',
  refunding: 'problem',
  refunded: 'done',
  cancelled: 'neutral',
};

/** A job's state in words, and its tone. */
export const jobStatus = (status: JobStatus, locale: Locale): { label: string; tone: Tone } => ({
  label: t(locale)(`status.${status}`),
  tone: JOB_TONE[status],
});

/** How far the job's money has come on the track: 0 not paid, 2 held, 3 released. */
export function jobMoneyStep(status: JobStatus): 0 | 2 | 3 {
  if (status === 'released') return 3;
  if (['pending_payment', 'cancelled', 'refunded'].includes(status)) return 0;
  return 2;
}

/**
 * The latest moment the customer may cancel themselves; null while it has no time yet. The job
 * carries its cutoff (quick-jobs.md Q2): `scheduling.types.quick_job.cutoff_minutes` as it stood
 * when the job was booked, which core-api enforces (C3).
 */
export const cancelBy = (job: Pick<Job, 'startsAt' | 'cancelCutoffMinutes'>) =>
  job.startsAt ? new Date(Date.parse(job.startsAt) - job.cancelCutoffMinutes * 60_000) : null;

/**
 * Free cancellation is offered for a paid job that has not started, until the cutoff; an
 * installation without its time yet may be cancelled any time (installation.md §3).
 */
export function canCancel(
  job: Pick<Job, 'status' | 'startsAt' | 'cancelCutoffMinutes'>,
  now: Date,
): boolean {
  if (job.status === 'unscheduled') return true;
  const by = cancelBy(job);
  return ['paid', 'assigned', 'accepted'].includes(job.status) && by !== null && now <= by;
}

const who = (job: Pick<Job, 'vendor'>, locale: Locale) =>
  job.vendor?.name ?? t(locale)('theProfessional');

/** The professional's share: the work and its GST, without the platform fee and its GST. */
export const workPaise = (job: Pick<Job, 'money'>) =>
  BigInt(job.money.taxablePaise) + BigInt(job.money.gstPaise);

/** The money in one sentence (ui-direction.md §1): where it is and what happens next. */
export function jobMoneySentence(job: Job, locale: Locale): string {
  const say = t(locale);
  const amount = rupees(job.money.totalPaise);
  const work = rupees(workPaise(job));
  // With a platform fee, only the work's share goes to the professional; say how much.
  const whole = workPaise(job) === BigInt(job.money.totalPaise);
  switch (job.status) {
    case 'pending_payment':
      return say('moneyToPay', { amount });
    case 'unscheduled':
      return whole
        ? say('moneyInstallation', { amount })
        : say('moneyInstallationShare', { amount, work });
    case 'paid':
    case 'assigned':
    case 'accepted':
      return whole
        ? say('moneyHeld', { amount, who: who(job, locale) })
        : say('moneyHeldShare', { amount, work, who: who(job, locale) });
    case 'completed': {
      const values = { amount, work, who: who(job, locale) };
      if (job.autoReleaseAt) {
        const when = moment(job.autoReleaseAt);
        return whole
          ? say('moneyApproveAuto', { ...values, when })
          : say('moneyApproveShareAuto', { ...values, when });
      }
      return whole ? say('moneyApprove', values) : say('moneyApproveShare', values);
    }
    case 'issue':
      return say('moneyIssue', { amount });
    case 'approved':
      return say('moneyApproved', { work, who: who(job, locale) });
    case 'released':
      return job.releasedAt
        ? say('moneyReleasedOn', { work, who: who(job, locale), when: moment(job.releasedAt) })
        : say('moneyReleased', { work, who: who(job, locale) });
    case 'settling':
      return say('moneySettling', { who: who(job, locale) });
    case 'refunding':
      return say('moneyRefunding', { amount });
    case 'refunded':
      return say('moneyRefunded', { amount });
    case 'cancelled':
      return say('moneyCancelled');
  }
}

export type JobNext =
  | { kind: 'pay' }
  /** Paid with its AMC plan or its goods order, never on its own (amc-plans.md A2). */
  | { kind: 'pay_plan'; subscriptionId: string }
  | { kind: 'pay_order' }
  /** An installation (installation.md §3): its goods arrived, or are still on their way. */
  | { kind: 'schedule' }
  | { kind: 'awaiting_goods' }
  | { kind: 'confirming' }
  | { kind: 'coming'; vendor: string; at: string }
  | { kind: 'approve' }
  | { kind: 'reviewing' }
  | { kind: 'paying_out' }
  | { kind: 'review' }
  | { kind: 'refund' }
  | { kind: 'settled_in_part'; vendor: string }
  | { kind: 'closed' };

/** What the job page puts first, by state (public-site.md §3). */
export function jobNext(job: Job, locale: Locale): JobNext {
  switch (job.status) {
    case 'pending_payment':
      if (job.amc) return { kind: 'pay_plan', subscriptionId: job.amc.subscriptionId };
      return job.installation ? { kind: 'pay_order' } : { kind: 'pay' };
    case 'unscheduled':
      // An AMC plan's visit is given its time in its window (amc-plans.md A3); core-api says
      // when it opens.
      return job.installation?.deliveredAt || job.amc
        ? { kind: 'schedule' }
        : { kind: 'awaiting_goods' };
    case 'paid':
    case 'assigned':
      return { kind: 'confirming' };
    case 'accepted':
      // An accepted job always has its time.
      return { kind: 'coming', vendor: who(job, locale), at: job.startsAt! };
    case 'completed':
      return { kind: 'approve' };
    case 'issue':
      return { kind: 'reviewing' };
    case 'approved':
      return { kind: 'paying_out' };
    case 'released':
      return { kind: 'review' };
    case 'settling':
      return { kind: 'settled_in_part', vendor: who(job, locale) };
    case 'refunding':
    case 'refunded':
      return { kind: 'refund' };
    case 'cancelled':
      return { kind: 'closed' };
  }
}

/** "Thu 16 Oct, 10:00 am", or what the customer is told while an installation has no time. */
export const whenText = (job: Pick<Job, 'startsAt'> & Partial<Pick<Job, 'amc'>>, locale: Locale) =>
  job.startsAt
    ? moment(job.startsAt)
    : job.amc
      ? t(locale)('whenInWindow')
      : t(locale)('whenAfterDelivery');

/** States that finish elsewhere (Payments), so the job page reads itself again. */
export const settling = (status: JobStatus) =>
  status === 'pending_payment' ||
  status === 'approved' ||
  status === 'settling' ||
  status === 'refunding';

export type BookingStep =
  | { step: 'price'; slug: string; city: string; quantity: string | undefined }
  | { step: 'site'; quoteId: string }
  | { step: 'time'; quoteId: string; addressId: string }
  | { step: 'none' };

/** Where a booking is, from its URL: ids only, each re-read from the API as the customer (W4). */
export function bookingStep(search: Record<string, string | undefined>): BookingStep {
  const { quote, address, package: slug, city, quantity } = search;
  if (quote && PKQ.test(quote)) {
    return address && ADR.test(address)
      ? { step: 'time', quoteId: quote, addressId: address }
      : { step: 'site', quoteId: quote };
  }
  if (slug && PACKAGE_SLUG.test(slug) && city && CITY_NAME.test(city)) {
    return {
      step: 'price',
      slug,
      city,
      quantity: quantity && QUANTITY.test(quantity) ? quantity : undefined,
    };
  }
  return { step: 'none' };
}

/** The booking's URL at a step. */
export const bookingPath = (params: Record<string, string>) =>
  `/account/jobs/new?${new URLSearchParams(params).toString()}`;

/** The URL of a step, to come back to after signing in. */
export function stepPath(step: BookingStep): string {
  switch (step.step) {
    case 'price':
      return bookingPath({
        package: step.slug,
        city: step.city,
        ...(step.quantity ? { quantity: step.quantity } : {}),
      });
    case 'site':
      return bookingPath({ quote: step.quoteId });
    case 'time':
      return bookingPath({ quote: step.quoteId, address: step.addressId });
    case 'none':
      return '/account/jobs/new';
  }
}

const Snapshot = z.object({
  packageName: z.string(),
  serviceCode: z.string(),
  city: z.string(),
  quantity: z.string(),
  unit: z.string(),
  totals: z.object({ gstPaise: z.string(), totalPaise: z.string() }),
});
export type QuoteSnapshot = z.infer<typeof Snapshot>;

/** The frozen quote's facts the booking shows; null when the snapshot is not one we know. */
export const quoteSnapshot = (snapshot: unknown): QuoteSnapshot | null =>
  Snapshot.safeParse(snapshot).data ?? null;

const IST_MS = 330 * 60_000;
const DAY = new Intl.DateTimeFormat('en-IN', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  // i18n-ignore: a time zone id
  timeZone: 'Asia/Kolkata',
});
const TIME = new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric',
  minute: '2-digit',
  // i18n-ignore: a time zone id
  timeZone: 'Asia/Kolkata',
});

export interface SlotDay {
  date: string;
  label: string;
  times: { at: string; label: string }[];
}

/** Free start times grouped by their day in IST, each day in order. */
export function slotDays(starts: readonly string[], limitPerDay = 12): SlotDay[] {
  const days = new Map<string, SlotDay>();
  for (const at of [...starts].sort()) {
    const when = new Date(at);
    const date = new Date(when.getTime() + IST_MS).toISOString().slice(0, 10);
    const day = days.get(date) ?? { date, label: DAY.format(when), times: [] };
    if (day.times.length < limitPerDay) day.times.push({ at, label: TIME.format(when) });
    days.set(date, day);
  }
  return [...days.values()];
}

export const CANCEL_REASON = z.string().trim().min(3).max(500);
export const ISSUE_TEXT = z.string().trim().min(10).max(2000);
export const NOTES = z.string().trim().max(1000);
