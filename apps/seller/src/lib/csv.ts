// CSV for a seller's accountant (RFC 4180, as Pro's and Ops' downloads): text cells defused
// against spreadsheet formulas (R1-52 APP-13), amounts in rupees with two decimals written as
// numbers, IST dates. Pure.

/** A spreadsheet runs a cell starting with these as a formula (CSV injection). */
const FORMULA = /^[=+\-@\t\r]/;

/** A text cell: a formula defused with a leading `'`, quoted when it holds a comma, quote or line break. */
export const text = (value: string) => {
  const safe = FORMULA.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** Paise as rupees with two decimals, signed, never a formula: `-1180.50`. */
export function rupeesPlain(paise: string | bigint): string {
  const value = BigInt(paise);
  const sign = value < 0n ? '-' : '';
  const abs = value < 0n ? -value : value;
  return `${sign}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

/** An instant as `YYYY-MM-DD HH:MM` in IST. */
export const istDateTime = (iso: string) =>
  new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ');

/** An instant's IST date, `YYYY-MM-DD`. */
export const istDate = (iso: string) => istDateTime(iso).slice(0, 10);

/** Rows of cells (already written through `text` or `rupeesPlain`) as one CSV file. */
export const toCsv = (rows: readonly (readonly string[])[]) =>
  `${rows.map((row) => row.join(',')).join('\r\n')}\r\n`;

/** A month `YYYY-MM`, or null. */
export const monthOf = (value: string | null | undefined): string | null =>
  value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : null;

/** This month in IST, `YYYY-MM`, and the months either side of a given one. */
export const thisMonth = (now = new Date()) =>
  new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 7);
export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
export function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}
