// How the customer area says money, dates and states (ui-direction.md §1, §3): rupees in Indian
// grouping, dates in India Standard Time, and every state in words (in the reader's language; the
// numbers and dates stay en-IN by design).
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { status as statusMessages } from '../../i18n/messages/status';

/** ₹40,000 or ₹5,310.50, from a paise string; exact for any size (no floating point). */
export function rupees(paise: string | bigint): string {
  const value = BigInt(paise);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = (abs / 100n).toString();
  const fraction = abs % 100n;
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  const grouped = rest ? `${rest},${last3}` : last3;
  const paisePart = fraction === 0n ? '' : `.${fraction.toString().padStart(2, '0')}`;
  return `${negative ? '−' : ''}₹${grouped}${paisePart}`;
}

// i18n-ignore: an IANA time zone ID, not text
const IST = 'Asia/Kolkata';

/** "15 Oct 2026", in IST. */
export const day = (at: string | Date) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: IST }).format(new Date(at));

/** "15 Oct, 4:30 pm", in IST. */
export const moment = (at: string | Date) =>
  new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: IST,
  }).format(new Date(at));

/** A `YYYY-MM-DD` date as "15 Oct 2026", without a time zone shift. */
export const calendarDay = (date: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );

/** Today's date in IST, `YYYY-MM-DD`. */
export const istToday = (now = new Date()) =>
  new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** A project's status in words; undefined for a status we have no words for. */
export function projectStatusLabel(status: string, locale: Locale): string | undefined {
  const key = `project_${status}`;
  return hasKey(statusMessages, key) ? translator(locale, statusMessages)(key) : undefined;
}

/** Each milestone state's tone (ui-direction.md §4: colour never alone). */
const MILESTONE_TONE: Readonly<Record<string, Tone>> = {
  pending: 'neutral',
  funding: 'waiting',
  funded: 'safe',
  completed: 'waiting',
  approved: 'safe',
  issue: 'problem',
  settling: 'safe',
  released: 'done',
  refunding: 'problem',
  refunded: 'done',
  cancelled: 'neutral',
};

/** A milestone's state in words, and its tone; undefined for a state we have no words for. */
export function milestoneStatus(
  status: string,
  locale: Locale,
): { label: string; tone: Tone } | undefined {
  const key = `milestone_${status}`;
  if (!Object.hasOwn(MILESTONE_TONE, status) || !hasKey(statusMessages, key)) return undefined;
  return { label: translator(locale, statusMessages)(key), tone: MILESTONE_TONE[status]! };
}

export type Tone = 'neutral' | 'waiting' | 'safe' | 'problem' | 'done';

/** A tone as a badge colour (TF-UI-12): the words carry the state, the colour repeats them. */
export const TONE_BADGE: Readonly<
  Record<Tone, 'neutral' | 'warning' | 'success' | 'danger' | 'brand'>
> = {
  neutral: 'neutral',
  waiting: 'warning',
  safe: 'success',
  problem: 'danger',
  done: 'brand',
};

/** A project's status as a badge colour: under way, done, ended, or still before the contract. */
export function projectTone(status: string): 'brand' | 'success' | 'neutral' | 'info' {
  if (status === 'contracted') return 'brand';
  if (status === 'completed') return 'success';
  if (status === 'cancelled') return 'neutral';
  return 'info';
}

/** How far a milestone's money has come: 0 none, 1 paid in, 2 held, 3 released (the track). */
export function moneyStep(status: string): number {
  if (status === 'released') return 3;
  if (['funded', 'completed', 'approved', 'issue', 'settling', 'refunding'].includes(status)) {
    return 2;
  }
  if (status === 'funding') return 1;
  return 0;
}

/** A booking's kind in words; undefined for a kind we have no words for. */
export function bookingLabel(kind: string, locale: Locale): string | undefined {
  const key = `booking_${kind}`;
  return hasKey(statusMessages, key) ? translator(locale, statusMessages)(key) : undefined;
}

export const SERVICE_FALLBACK = (code: string) =>
  code.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** An Indian mobile as people type it: Identity's "+919123456780" as "9123456780". */
export const nationalMobile = (phone: string | null | undefined) =>
  phone ? phone.replace(/^\+91(?=[6-9]\d{9}$)/, '') : '';
