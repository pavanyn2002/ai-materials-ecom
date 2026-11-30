// Money as staff read and type it. Amounts travel as paise strings and are converted as text,
// never through floating point. Pure: unit-tested.
import { formatInr, Money } from '@platform/kernel';

/** ₹1,50,000.00 from paise, in Indian grouping (the kernel's formatter). */
export const rupees = (paise: string | bigint): string =>
  formatInr(Money.ofPaise(typeof paise === 'bigint' ? paise : BigInt(paise)));

/** The API's ceiling for a price: a positive whole number of paise up to 13 digits. */
const MAX_PAISE_DIGITS = 13;
const RUPEES = /^(\d+)(?:\.(\d{1,2}))?$/;

/**
 * Rupees typed by a person ("1,500", "₹1,50,000.50", "Rs 99.9") as paise; null when it is not
 * a positive amount with at most two decimals.
 */
export function paiseFromRupees(input: string): string | null {
  const clean = input.replace(/^\s*(?:₹|rs\.?)/i, '').replace(/[,\s]/g, '');
  const match = RUPEES.exec(clean);
  if (!match) return null;
  const digits = `${match[1]}${(match[2] ?? '').padEnd(2, '0')}`.replace(/^0+/, '');
  if (digits === '' || digits.length > MAX_PAISE_DIGITS) return null;
  return digits;
}

/** A plain amount to prefill a form: "1500.50", "1500", "0.07". */
export function rupeesInput(paise: string): string {
  const padded = paise.padStart(3, '0');
  const whole = padded.slice(0, -2).replace(/^0+(?=\d)/, '');
  const fraction = padded.slice(-2);
  return fraction === '00' ? whole : `${whole}.${fraction}`;
}

/** A GST rate in basis points as a percentage: 1800 → "18%", 250 → "2.5%". */
export function gstRate(bps: number | null): string {
  if (bps === null) return 'No rate';
  const whole = Math.trunc(bps / 100);
  const rest = String(bps % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return rest ? `${whole}.${rest}%` : `${whole}%`;
}
