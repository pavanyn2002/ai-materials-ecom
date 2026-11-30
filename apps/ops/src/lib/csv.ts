// A queue's rows as CSV (ops-operations.md §4.5): built in the browser from what the page already
// shows, so nothing new is read. Pure: unit-tested.

export interface CsvColumn<Row> {
  header: string;
  value: (row: Row) => string | number | boolean | null | undefined;
  /** `number`: amounts as decimal text ("-1500.05"), written as the numbers they are. */
  type?: 'text' | 'number';
}

/** A spreadsheet runs a cell starting with these as a formula (CSV injection). */
const FORMULA = /^[=+\-@\t\r]/;
/** A plain decimal, which a spreadsheet reads as a number and never runs. */
const DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * One cell: text that would run as a formula defused with a leading `'`, then quoted when it holds
 * `"`, `,` or a newline. Numbers stay numbers (R1-52): a JavaScript number, or a plain decimal in
 * a `number` column, is never defused, so a negative amount is not turned into text.
 */
export function csvCell(
  value: string | number | boolean | null | undefined,
  type: 'text' | 'number' = 'text',
): string {
  const text = value === null || value === undefined ? '' : String(value);
  const isNumber =
    typeof value === 'number' ? Number.isFinite(value) : type === 'number' && DECIMAL.test(text);
  const safe = !isNumber && FORMULA.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** RFC 4180: a header line, then one line per row, CRLF between lines. */
export function toCsv<Row>(columns: readonly CsvColumn<Row>[], rows: readonly Row[]): string {
  const lines = [
    columns.map((c) => csvCell(c.header)),
    ...rows.map((row) => columns.map((c) => csvCell(c.value(row), c.type))),
  ];
  return `${lines.map((cells) => cells.join(',')).join('\r\n')}\r\n`;
}

/** `materials-orders-2026-10-16.csv`: the queue's name and the day in India. */
export function csvFileName(name: string, now: Date): string {
  const day = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'export'}-${day}.csv`;
}
