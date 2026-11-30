// MSME 45-day payments (docs/design/msme-payments.md MP1 to MP6; FG-03): the most days a buyer
// may take to pay a supplier with a Udyam number (MSMED Act s.15: 45 with a written agreement,
// 15 without), an account's and an order's days capped to it, the warning day added to the
// reminders, and where an unpaid order stands for the buyer's income tax (Income-tax Act
// s.43B(h)). An engineering reading, not legal advice: the days are settings for a CA or lawyer to
// confirm. Pure: days are IST `yyyy-mm-dd`.
import { addDays } from './supplier-credit-rules';

/** MP1's settings as they stand. */
export interface MsmeRule {
  enabled: boolean;
  /** The most days agreed in writing (s.15 proviso: 45). */
  withAgreementDays: number;
  /** The days when nothing is agreed in writing (s.2(b), the "appointed day": 15). */
  withoutAgreementDays: number;
  /** MP4: days before the due day the buyer is warned; 0 sends no extra warning. */
  warnDaysBefore: number;
}

/** MP1: whether the supplier's credit is under the MSMED Act's days: it gave a Udyam number. */
export const isMsme = (rule: Pick<MsmeRule, 'enabled'>, udyamNumber: string | null): boolean =>
  rule.enabled && udyamNumber !== null && udyamNumber.length > 0;

/**
 * MP1: the most days a buyer may be given to pay this supplier, or null when the Act's days do not
 * apply (not an MSME, or the check is off). The lower of the two settings when nothing is in writing.
 */
export function msmeMaxDays(
  rule: MsmeRule,
  udyamNumber: string | null,
  writtenAgreement: boolean,
): number | null {
  if (!isMsme(rule, udyamNumber)) return null;
  return writtenAgreement
    ? rule.withAgreementDays
    : Math.min(rule.withoutAgreementDays, rule.withAgreementDays);
}

/** MP2: an order's days: the account's, never more than the cap. */
export const cappedDays = (termsDays: number, maxDays: number | null): number =>
  maxDays === null ? termsDays : Math.min(termsDays, maxDays);

/** MP2: whether days a supplier asks for are more than the cap allows. */
export const overCap = (termsDays: number, maxDays: number | null): boolean =>
  maxDays !== null && termsDays > maxDays;

/**
 * MP4: the reminder offsets of an MSME order: the supplier's own (none when it switched them off)
 * and the warning day before the due day, each once, in order. Others keep the supplier's.
 */
export function msmeOffsets(
  supplierOffsets: readonly number[],
  msme: boolean,
  warnDaysBefore: number,
): number[] {
  const all = msme && warnDaysBefore > 0 ? [...supplierOffsets, -warnDaysBefore] : supplierOffsets;
  return [...new Set(all)].sort((a, b) => a - b);
}

const DAY = /^(\d{4})-(\d{2})-\d{2}$/;

/** The Indian financial year (April to March) a day falls in, as `2026-27`, and its last day. */
export function financialYearOf(day: string): { year: string; endsOn: string } {
  const m = DAY.exec(day);
  if (!m) throw new Error(`Not a day: ${day}`);
  const start = Number(m[2]) >= 4 ? Number(m[1]) : Number(m[1]) - 1;
  return {
    year: `${start}-${String((start + 1) % 100).padStart(2, '0')}`,
    endsOn: `${start + 1}-03-31`,
  };
}

/**
 * MP5, s.43B(h): where an unpaid MSME order stands for the buyer's income tax on a day.
 * - `in_time`: paid by its due day, it is an expense of the year it was bought in.
 * - `late`: past its due day but that year has not ended: paid before it ends, it is still that
 *   year's expense (s.43B allows a sum in the year it is actually paid); interest runs (s.16).
 * - `moved`: past its due day and the year has ended unpaid: it is no expense of that year, only of
 *   the year it is paid in.
 */
export const DEDUCTIONS = ['in_time', 'late', 'moved'] as const;
export type Deduction = (typeof DEDUCTIONS)[number];

export interface DeductionStanding {
  deduction: Deduction;
  /** The year the goods were accepted in: the purchase's year. */
  purchaseYear: string;
  /** Its last day: 31 March. */
  yearEndsOn: string;
}

export function deductionOf(deliveredOn: string, dueOn: string, today: string): DeductionStanding {
  const { year, endsOn } = financialYearOf(deliveredOn);
  const deduction: Deduction = today <= dueOn ? 'in_time' : today <= endsOn ? 'late' : 'moved';
  return { deduction, purchaseYear: year, yearEndsOn: endsOn };
}

/** The last day an MSME order may be paid on and still meet the Act: its own due day. */
export const msmeDueOn = (deliveredOn: string, termsDays: number): string =>
  addDays(deliveredOn, termsDays);
