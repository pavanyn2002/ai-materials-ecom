// How Seller Hub says money, counts and dates (ui-direction.md §1, §3): rupees and counts in
// Indian grouping, dates in India Standard Time, every state in words. Pure: unit-tested.

/** Indian grouping of a whole number's digits: 1,20,000. */
function grouped(digits: string): string {
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return rest ? `${rest},${last3}` : last3;
}

/** ₹1,20,000 or ₹5,310.50, from paise; exact for any size (no floating point). */
export function rupees(paise: string | bigint): string {
  const value = BigInt(paise);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const fraction = abs % 100n;
  const paisePart = fraction === 0n ? '' : `.${fraction.toString().padStart(2, '0')}`;
  return `${negative ? '−' : ''}₹${grouped((abs / 100n).toString())}${paisePart}`;
}

/** A count in Indian grouping: 1,00,000 units. */
export const count = (n: number): string =>
  `${n < 0 ? '−' : ''}${grouped(String(Math.trunc(Math.abs(n))))}`;

/** Paise as the rupees a form field shows: 1200 or 1199.50; empty for none. */
export function rupeesField(paise: string | null | undefined): string {
  if (!paise) return '';
  const value = BigInt(paise);
  const fraction = value % 100n;
  return fraction === 0n
    ? (value / 100n).toString()
    : `${value / 100n}.${fraction.toString().padStart(2, '0')}`;
}

/** Rupees typed by a person ("1,500", "1500.5") as paise; null when it is not an amount. */
export function paiseFromRupees(input: string): string | null {
  const clean = input.replace(/[₹,\s]/g, '');
  const match = /^(\d{1,11})(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) return null;
  const paise = BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0');
  return paise > 0n ? paise.toString() : null;
}

const IST = 'Asia/Kolkata';

/** "15 Oct 2026", in IST. */
export const day = (at: string | Date) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: IST }).format(new Date(at));

/** A `YYYY-MM-DD` date as "15 Oct 2026", without a time zone shift. */
export const calendarDay = (date: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );

/** "November 2026" for `2026-11`. */
export const monthName = (month: string) =>
  new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

/** "15 Oct, 4:30 pm", in IST. */
export const moment = (at: string | Date) =>
  new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: IST,
  }).format(new Date(at));

/** "1 location", "3 locations". */
export const plural = (n: number, one: string, many = `${one}s`) =>
  `${count(n)} ${n === 1 ? one : many}`;
