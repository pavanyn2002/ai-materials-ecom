// A levy's rate as Finance adds it (docs/design/adaptability.md §4.2, R3-15; ops-logistics-finance.md,
// FS-04): a levy besides GST, a 4 to 8 digit HSN or SAC, a percentage and/or an amount per unit of a
// UQC, from the start of a later IST day (one person adds it, so never the day it is added), and
// the notification or advice it comes from. core-api checks it against the levy's computation and
// ceilings again. Pure: unit-tested.

/** The highest rate core-api takes: 1,000,000 basis points (cess rates above 100% existed). */
const MAX_RATE_BPS = 1_000_000;
const MAX_SPECIFIC_PAISE = 100_000_000_000n;
const HSN_SAC = /^\d{4,8}$/;
const LEVY_CODE = /^[A-Z][A-Z0-9_]{1,39}$/;
const UQC = /^[A-Z]{3}$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const PERCENT = /^(\d{1,4})(?:\.(\d{1,2}))?$/;
const RUPEES = /^(\d{1,9})(?:\.(\d{1,2}))?$/;
const IST_MS = 330 * 60_000;

export interface LevyRateBody {
  levyCode: string;
  code: string;
  rateBps: number;
  specificPaise?: string;
  uqc?: string;
  effectiveFrom: string;
  citation: string;
}

/** "12.5" percent as basis points (1250); null when not a percentage to two places. */
export function bpsOf(percent: string): number | null {
  const match = PERCENT.exec(percent.trim());
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bps <= MAX_RATE_BPS ? bps : null;
}

/** The IST day after `now`, as YYYY-MM-DD: the soonest a levy rate takes effect. */
export function soonestDay(now: Date): string {
  return new Date(now.getTime() + IST_MS + 24 * 60 * 60_000).toISOString().slice(0, 10);
}

/** 00:00 IST of a day, as an instant. */
export const istMidnight = (day: string) => new Date(`${day}T00:00:00+05:30`).toISOString();

type Form = { get(name: string): unknown };
const text = (form: Form, name: string) => String(form.get(name) ?? '').trim();

/**
 * The form read into `POST /admin/pricing/levy-rates`, or `levy_rate_form`: a rate, an amount per
 * unit with its UQC, or both; a day after today (IST); a citation of 1 to 500 characters.
 */
export function readLevyRate(
  form: Form,
  levyCodes: readonly string[],
  now: Date,
): { ok: true; body: LevyRateBody } | { ok: false; error: string } {
  const bad = { ok: false as const, error: 'levy_rate_form' };
  const levyCode = text(form, 'levyCode');
  const code = text(form, 'code');
  const percent = text(form, 'percent');
  const amount = text(form, 'specificRupees').replace(/^₹/, '').replace(/,/g, '');
  const uqc = text(form, 'uqc').toUpperCase();
  const day = text(form, 'effectiveDay');
  const citation = text(form, 'citation');
  if (!LEVY_CODE.test(levyCode) || levyCode === 'GST' || !levyCodes.includes(levyCode)) return bad;
  if (!HSN_SAC.test(code)) return bad;
  if (percent === '' && amount === '') return bad;
  const rateBps = percent === '' ? 0 : bpsOf(percent);
  if (rateBps === null) return bad;
  let specific: { specificPaise: string; uqc: string } | null = null;
  if (amount !== '' || uqc !== '') {
    const match = RUPEES.exec(amount);
    if (!match || !UQC.test(uqc)) return bad;
    const paise = BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
    if (paise > MAX_SPECIFIC_PAISE) return bad;
    specific = { specificPaise: paise.toString(), uqc };
  }
  const real = DAY.test(day) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day);
  if (!real || day < soonestDay(now)) return bad;
  if (citation.length < 1 || citation.length > 500) return bad;
  return {
    ok: true,
    body: {
      levyCode,
      code,
      rateBps,
      ...(specific ?? {}),
      effectiveFrom: istMidnight(day),
      citation,
    },
  };
}
