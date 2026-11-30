// A delivery challan for each part of a supplier's own delivery (docs/design/own-delivery.md C1–C4,
// FG-14; CGST Rules r.55(1)(c), r.55(5): goods supplied in lots, the tax invoice issued whole with
// the first lot and each later lot carried under a delivery challan). Pure: the number's form, the
// financial year, and each line's value and tax pro rata to what the part carries. An engineering
// reading of the rule, not legal advice: the CA confirms the form and its fields.
import type { OrderLine } from './rules';
import type { PartLine } from './receiving-rules';

/** r.55(1): a running serial number of at most sixteen characters, unique for a financial year. */
export const CHALLAN_NUMBER_MAX = 16;

/** The Indian financial year of an IST day, as `2627` for April 2026 to March 2027. */
export function financialYearOf(day: string): string {
  const [y, m] = day.split('-').map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, '0')}${String((start + 1) % 100).padStart(2, '0')}`;
}

/**
 * C2: `<prefix>/<FY>/<serial>`: the prefix the seller's setting gives (letters and digits, at most
 * four), the year, the serial zero-padded to six. Refused (null) when it would not fit r.55's
 * sixteen characters or the prefix is not letters and digits.
 */
export function challanNumber(
  prefix: string,
  financialYear: string,
  serial: number,
): string | null {
  if (!/^[A-Z0-9]{1,4}$/.test(prefix) || !Number.isInteger(serial) || serial < 1) return null;
  const number = `${prefix}/${financialYear}/${String(serial).padStart(6, '0')}`;
  return number.length <= CHALLAN_NUMBER_MAX ? number : null;
}

export interface ChallanLine {
  lineNo: number;
  description: string;
  hsn: string;
  unit: string;
  quantity: number;
  batch: string | null;
  taxablePaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
}

/** Half up, as invoices round tax to the paisa. */
const share = (whole: bigint, part: number, of: number): bigint =>
  of <= 0 ? 0n : (whole * BigInt(part) * 2n + BigInt(of)) / (2n * BigInt(of));

/**
 * C3: each line the part carries, with its value and tax pro rata to the quantity sent (the
 * order's line as priced, so a part's lines add up to no more than the invoice's). Lines the part
 * does not carry are left out; a line not on the order is an error in the caller.
 */
export function challanLines(
  order: readonly OrderLine[],
  part: readonly PartLine[],
): ChallanLine[] {
  const byNo = new Map(order.map((l) => [l.lineNo, l]));
  return part
    .filter((p) => p.quantity > 0)
    .map((p) => {
      const line = byNo.get(p.lineNo);
      if (!line) throw new Error(`part line ${p.lineNo} is not on the order`);
      return {
        lineNo: p.lineNo,
        description: line.description,
        hsn: line.hsn,
        unit: line.unit,
        quantity: p.quantity,
        batch: p.batch ?? null,
        taxablePaise: share(BigInt(line.taxablePaise), p.quantity, line.quantity),
        gstRateBps: line.gstRateBps,
        gstPaise: share(BigInt(line.gstPaise), p.quantity, line.quantity),
      };
    });
}

export function challanTotals(lines: readonly ChallanLine[]) {
  const taxablePaise = lines.reduce((s, l) => s + l.taxablePaise, 0n);
  const gstPaise = lines.reduce((s, l) => s + l.gstPaise, 0n);
  return { taxablePaise, gstPaise, totalPaise: taxablePaise + gstPaise };
}
