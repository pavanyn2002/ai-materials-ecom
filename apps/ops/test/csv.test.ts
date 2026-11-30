// CSV export (ops-operations.md §4.5): escaping, and no formulas reach a spreadsheet.
import { describe, expect, it } from 'vitest';
import { csvCell, csvFileName, toCsv } from '../src/lib/csv';

describe('csv', () => {
  it('leaves plain cells alone and empties null', () => {
    expect(csvCell('qjb_1')).toBe('qjb_1');
    expect(csvCell(12)).toBe('12');
    expect(csvCell(true)).toBe('true');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it('quotes cells with commas, quotes or newlines, doubling quotes', () => {
    expect(csvCell('Pune, MH')).toBe('"Pune, MH"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell('cr\rhere')).toBe('"cr\rhere"');
  });

  it('defuses cells a spreadsheet would run as a formula', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+91 98')).toBe("'+91 98");
    expect(csvCell('-5')).toBe("'-5");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\tcmd')).toBe("'\tcmd");
    expect(csvCell('a=b')).toBe('a=b');
  });

  it('leaves numbers numbers: only text is defused (R1-52)', () => {
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(-0.5)).toBe('-0.5');
    // An amount column's decimal text is a number too; anything else in it is still text.
    expect(csvCell('-1500.05', 'number')).toBe('-1500.05');
    expect(csvCell('-1', 'number')).toBe('-1');
    expect(csvCell('-1+1', 'number')).toBe("'-1+1");
    expect(csvCell('=SUM(A1)', 'number')).toBe("'=SUM(A1)");
    expect(csvCell('-1500.05')).toBe("'-1500.05");
  });

  it('writes an amount column as numbers', () => {
    const csv = toCsv(
      [
        { header: 'Note', value: (r: { note: string; amount: string }) => r.note },
        { header: 'Amount', value: (r) => r.amount, type: 'number' },
      ],
      [{ note: '-refund', amount: '-12.50' }],
    );
    expect(csv).toBe("Note,Amount\r\n'-refund,-12.50\r\n");
  });

  it('builds a header and a line per row, CRLF-separated', () => {
    const csv = toCsv(
      [
        { header: 'Id', value: (r: { id: string; n: number | null }) => r.id },
        { header: 'Count, total', value: (r) => r.n },
      ],
      [
        { id: 'a', n: 1 },
        { id: '=b', n: null },
      ],
    );
    expect(csv).toBe('Id,"Count, total"\r\na,1\r\n\'=b,\r\n');
  });

  it('writes only the header for no rows', () => {
    expect(toCsv([{ header: 'Id', value: (r: { id: string }) => r.id }], [])).toBe('Id\r\n');
  });

  it('names the file after the queue and the day in India', () => {
    // 20:00 UTC is already the next day in India.
    expect(csvFileName('Materials orders', new Date('2026-10-16T20:00:00Z'))).toBe(
      'materials-orders-2026-10-17.csv',
    );
    expect(csvFileName('***', new Date('2026-10-16T00:00:00Z'))).toBe('export-2026-10-16.csv');
  });
});
