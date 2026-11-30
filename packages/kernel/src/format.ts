import type { Money } from './money';

/** Indian grouping: last three digits, then groups of two (1,23,45,678). */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3);
  const tail = digits.slice(-3);
  return `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${tail}`;
}

/** `₹1,23,456.78`, exact for any amount (no floating point). */
export function formatInr(money: Money): string {
  const negative = money.amountPaise < 0n;
  const paise = negative ? -money.amountPaise : money.amountPaise;
  const rupees = groupIndian((paise / 100n).toString());
  const fraction = (paise % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}₹${rupees}.${fraction}`;
}

const LAKH = 100_000n;
const CRORE = 10_000_000n;

/**
 * Short Indian form for dashboards and tables: `₹95,000`, `₹1.2 L`, `₹3.45 Cr`. Rupees only,
 * rounded half up to two decimals of the unit; use formatInr wherever exactness matters.
 */
export function formatInrCompact(money: Money): string {
  const negative = money.amountPaise < 0n;
  const paise = negative ? -money.amountPaise : money.amountPaise;
  const rupees = (paise + 50n) / 100n;
  const sign = negative ? '-' : '';
  if (rupees < LAKH) return `${sign}₹${groupIndian(rupees.toString())}`;
  const inUnit = (unit: bigint) => (rupees * 100n + unit / 2n) / unit;
  // 99,99,999 rounds to 100 L, which reads better as 1 Cr.
  const crore = rupees >= CRORE || inUnit(LAKH) >= 10_000n;
  const label = crore ? 'Cr' : 'L';
  const hundredths = inUnit(crore ? CRORE : LAKH);
  const whole = groupIndian((hundredths / 100n).toString());
  const fraction = (hundredths % 100n).toString().padStart(2, '0').replace(/0+$/, '');
  return `${sign}₹${whole}${fraction ? `.${fraction}` : ''} ${label}`;
}
