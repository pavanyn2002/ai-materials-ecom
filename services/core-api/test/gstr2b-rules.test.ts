// GSTR-2B reconciliation's pure rules (docs/design/gstr2b-reconciliation.md §2, §8; FG-29): the
// number key (case, spaces, separators and leading zeros never change it; runs stay apart), rupees
// read without floating point, periods and dates, the tolerance at and past its edge, each document
// matched at most once and every entry and in-period book document reported once (property tests),
// pairing by nearest date, totals per outcome with credit notes negative, follow-ups' staleness and
// the export's quoting.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { gstr2bRules } from '../src/modules/commerce';

const {
  bookItemKey,
  booksWithoutCopies,
  csvCell,
  currentEntries,
  differencesOf,
  entryItemKey,
  exportCsv,
  followUpPasses,
  isoDate,
  istDay,
  latestFollowUps,
  numberKey,
  outcomeTotals,
  paiseToRupees,
  periodDays,
  periodOfReturn,
  periodStarted,
  reconcile,
  rupeesToPaise,
  toleranceFor,
} = gstr2bRules;
type BookDocument = gstr2bRules.BookDocument;
type Gstr2bEntry = gstr2bRules.Gstr2bEntry;
type Tolerance = gstr2bRules.Tolerance;

const S1 = '29AAACZ1111A1ZZ';
const S2 = '27AAACZ2222B1ZV';
const OCTOBER = { from: '2026-10-01', to: '2026-11-01' };
const EXACT: Tolerance = { amountPaise: 0n, amountBps: 0, dateDays: 0 };
const RUPEE: Tolerance = { amountPaise: 100n, amountBps: 0, dateDays: 0 };

function entry(change: Partial<Gstr2bEntry> = {}): Gstr2bEntry {
  const number = change.number ?? 'ZCT/42';
  return {
    entryNo: 1,
    section: 'b2b',
    docType: 'invoice',
    supplierGstin: S1,
    supplierName: 'Zenith Cement Traders',
    number,
    numberKey: numberKey(number),
    docDate: '2026-10-12',
    originalNumber: null,
    originalDate: null,
    invoiceType: 'R',
    placeOfSupply: '29',
    reverseCharge: false,
    itcAvailability: 'Y',
    itcReason: null,
    valuePaise: 4_864_000n,
    taxablePaise: 3_800_000n,
    igstPaise: 0n,
    cgstPaise: 532_000n,
    sgstPaise: 532_000n,
    cessPaise: 0n,
    supplierPeriod: '2026-10',
    supplierFiledOn: '2026-11-11',
    valueMismatch: false,
    ...change,
  };
}

function book(change: Partial<BookDocument> = {}): BookDocument {
  return {
    source: 'outside',
    id: 'sdc_01',
    docType: 'invoice',
    supplierGstin: S1,
    supplierName: 'Zenith Cement Traders',
    number: 'ZCT-0042',
    docDate: '2026-10-12',
    taxablePaise: 3_800_000n,
    taxPaise: 1_064_000n,
    orderId: null,
    purchaseOrderId: 'opo_01',
    ...change,
  };
}

describe('the number key (G-M1)', () => {
  it('meets the usual ways one number is typed, and keeps runs apart', () => {
    expect(numberKey('inv/0042')).toBe('INV-42');
    expect(numberKey('INV-42')).toBe('INV-42');
    expect(numberKey(' INV 042 ')).toBe('INV-42');
    expect(numberKey('INV042')).toBe('INV-42');
    expect(numberKey('2026-27/000')).toBe('2026-27-0');
    expect(numberKey('12/3')).not.toBe(numberKey('1/23'));
    expect(numberKey('A10')).not.toBe(numberKey('A1-0'));
  });

  const token = fc.oneof(fc.stringMatching(/^[A-Za-z]{1,4}$/), fc.stringMatching(/^[0-9]{1,5}$/));
  const separator = fc.constantFrom('/', '-', ' ', '.', '_', '\\', '  ', '');

  it('is unchanged by case, separators and leading zeros (property)', () => {
    fc.assert(
      fc.property(
        fc.array(token, { minLength: 1, maxLength: 5 }),
        fc.array(separator, { minLength: 5, maxLength: 5 }),
        fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 5, maxLength: 5 }),
        (tokens, seps, zeros) => {
          // Runs of one kind next to each other merge: keep a separator between them.
          const plain = tokens.join('/');
          const written = tokens
            .map((t, i) => (/^[0-9]/.test(t) ? '0'.repeat(zeros[i]!) + t : t))
            .map((t, i) => (i % 2 ? t.toLowerCase() : t.toUpperCase()))
            .reduce((acc, t, i) => (i === 0 ? t : `${acc}${seps[i] || '/'}${t}`), '');
          expect(numberKey(written)).toBe(numberKey(plain));
        },
      ),
    );
  });

  it('is idempotent and never empty for a number with a letter or digit (property)', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 20 }), (raw) => {
        const key = numberKey(raw);
        expect(numberKey(key)).toBe(key);
        if (/[A-Za-z0-9]/.test(raw)) expect(key).not.toBe('');
      }),
    );
  });
});

describe('rupees, dates and periods', () => {
  it('reads rupees as the portal writes them, to the paisa', () => {
    expect(rupeesToPaise(38000)).toBe(3_800_000n);
    expect(rupeesToPaise(0.1 + 0.2)).toBe(30n);
    expect(rupeesToPaise(11800.5)).toBe(1_180_050n);
    expect(rupeesToPaise('1,23,456.78')).toBe(12_345_678n);
    expect(rupeesToPaise('₹ 1,000')).toBe(100_000n);
    expect(rupeesToPaise('.5')).toBe(50n);
    expect(rupeesToPaise('10.005')).toBe(1001n);
    expect(rupeesToPaise('-90')).toBe(-9000n);
    for (const bad of ['', 'abc', '1.2.3', null, undefined, Number.NaN, {}, '1e5']) {
      expect(rupeesToPaise(bad)).toBeNull();
    }
  });

  it('reads any whole paise written with grouping back to its paise (property)', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 13n }), (paise) => {
        const rupees = String(paise / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        expect(rupeesToPaise(`${rupees}.${String(paise % 100n).padStart(2, '0')}`)).toBe(paise);
      }),
    );
  });

  it('reads dates in the portal’s forms and refuses impossible ones', () => {
    expect(isoDate('12-10-2026')).toBe('2026-10-12');
    expect(isoDate('5/1/2027')).toBe('2027-01-05');
    expect(isoDate('2026-10-12')).toBe('2026-10-12');
    expect(isoDate('01-Oct-2026')).toBe('2026-10-01');
    expect(isoDate('31-02-2026')).toBeNull();
    expect(isoDate('Oct-26')).toBeNull();
    expect(isoDate(20261012)).toBeNull();
    expect(istDay(new Date('2026-10-31T19:00:00Z'))).toBe('2026-11-01');
  });

  it('turns a return period into ours, with its days and the books’ window', () => {
    expect(periodOfReturn('102026')).toBe('2026-10');
    expect(periodOfReturn(12026)).toBe('2026-01');
    expect(periodOfReturn('132026')).toBeNull();
    expect(periodDays('2026-10', 12)).toEqual({
      from: '2026-10-01',
      to: '2026-11-01',
      booksFrom: '2025-10-01',
    });
    expect(periodDays('2027-01').to).toBe('2027-02-01');
    expect(periodStarted('2026-11', '2026-11-27')).toBe(true);
    expect(periodStarted('2026-12', '2026-11-27')).toBe(false);
  });
});

describe('tolerance (G-M2)', () => {
  it('takes the larger of the flat amount and the share', () => {
    expect(toleranceFor(1_000_000n, { amountPaise: 100n, amountBps: 0, dateDays: 0 })).toBe(100n);
    expect(toleranceFor(1_000_000n, { amountPaise: 100n, amountBps: 10, dateDays: 0 })).toBe(1000n);
    expect(toleranceFor(-1_000_000n, { amountPaise: 0n, amountBps: 10, dateDays: 0 })).toBe(1000n);
  });

  it('matches at the edge and not past it, for amounts and dates (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10_000n }),
        fc.bigInt({ min: -20_000n, max: 20_000n }),
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: -8, max: 8 }),
        (flat, gap, days, shift) => {
          const t: Tolerance = { amountPaise: flat, amountBps: 0, dateDays: days };
          const date = new Date(Date.UTC(2026, 9, 12 + shift)).toISOString().slice(0, 10);
          const found = differencesOf(
            entry(),
            book({ taxablePaise: 3_800_000n + gap, docDate: date }),
            t,
          );
          expect(found.includes('taxable')).toBe((gap < 0n ? -gap : gap) > flat);
          expect(found.includes('date')).toBe(Math.abs(shift) > days);
          expect(found.includes('tax')).toBe(false);
        },
      ),
    );
  });
});

describe('the match (G-M1 to G-M2, G3)', () => {
  it('gives each outcome, with its differences', () => {
    const items = reconcile({
      entries: [
        entry(),
        entry({
          number: 'ZCT/51',
          taxablePaise: 1_000_000n,
          cgstPaise: 90_000n,
          sgstPaise: 90_000n,
          docDate: '2026-10-20',
        }),
        entry({ number: 'ZS-777', supplierGstin: S2 }),
      ],
      books: [
        book(),
        book({
          id: 'sdc_02',
          number: 'zct 51',
          taxablePaise: 1_010_000n,
          taxPaise: 180_000n,
          docDate: '2026-10-21',
        }),
        book({ id: 'inv_09', source: 'platform', number: 'SP/1', docDate: '2026-10-30' }),
        book({ id: 'sdc_03', number: 'OLD/1', docDate: '2026-08-02' }),
      ],
      period: OCTOBER,
      tolerance: RUPEE,
    });
    expect(items.map((i) => [i.outcome, i.differences, i.key])).toEqual([
      ['matched', [], `2b:${S1}:invoice:ZCT-42`],
      ['mismatch', ['taxable', 'date'], `2b:${S1}:invoice:ZCT-51`],
      ['in_2b_only', [], `2b:${S2}:invoice:ZS-777`],
      ['in_books_only', [], 'books:platform:inv_09'],
    ]);
  });

  it('never pairs other types or suppliers, and pairs repeats by nearest date', () => {
    const items = reconcile({
      entries: [
        entry({ entryNo: 1, docDate: '2026-10-25' }),
        entry({ entryNo: 2, docDate: '2026-10-02' }),
        entry({ entryNo: 3, docType: 'credit_note' }),
      ],
      books: [
        book({ id: 'a', docDate: '2026-10-03' }),
        book({ id: 'b', docDate: '2026-10-24' }),
        book({ id: 'c', supplierGstin: S2 }),
      ],
      period: OCTOBER,
      tolerance: { ...RUPEE, dateDays: 1 },
    });
    expect(items.map((i) => [i.entry?.entryNo ?? null, i.book?.id ?? null, i.outcome])).toEqual([
      [1, 'b', 'matched'],
      [2, 'a', 'matched'],
      [3, null, 'in_2b_only'],
      [null, 'c', 'in_books_only'],
    ]);
    // The same document twice in one import keeps two keys.
    expect(items[1]!.key).toBe(`${items[0]!.key}#2`);
  });

  const gstin = fc.constantFrom(S1, S2);
  const type = fc.constantFrom('invoice', 'credit_note', 'debit_note' as const);
  const num = fc.constantFrom('A/1', 'a-01', 'A 001', 'B/2', 'C3', 'c/03');
  const day = fc
    .integer({ min: 1, max: 28 })
    .map((d) => `2026-${d % 3 === 0 ? '09' : '10'}-${String(d).padStart(2, '0')}`);
  const paise = fc.bigInt({ min: 0n, max: 100_000n });
  const anEntry = fc.record({ gstin, type, num, day, paise }).map((r) =>
    entry({
      supplierGstin: r.gstin,
      docType: r.type,
      number: r.num,
      numberKey: numberKey(r.num),
      docDate: r.day,
      taxablePaise: r.paise,
    }),
  );
  const aBook = fc.record({ gstin, type, num, day, paise }).map((r) =>
    book({
      supplierGstin: r.gstin,
      docType: r.type,
      number: r.num,
      docDate: r.day,
      taxablePaise: r.paise,
    }),
  );

  it('uses each document at most once and reports each entry and in-period book once (property)', () => {
    fc.assert(
      fc.property(
        fc.array(anEntry, { maxLength: 12 }),
        fc.array(aBook, { maxLength: 12 }),
        (raw, rawBooks) => {
          const entries = raw.map((e, i) => ({ ...e, entryNo: i + 1 }));
          const books = rawBooks.map((b, i) => ({ ...b, id: `b${i}` }));
          const items = reconcile({ entries, books, period: OCTOBER, tolerance: RUPEE });
          const usedBooks = items.flatMap((i) => (i.book ? [i.book.id] : []));
          expect(new Set(usedBooks).size).toBe(usedBooks.length);
          const usedEntries = items.flatMap((i) => (i.entry ? [i.entry.entryNo] : []));
          expect(usedEntries.sort((a, b) => a - b)).toEqual(entries.map((e) => e.entryNo));
          for (const b of books) {
            const inPeriod = b.docDate >= OCTOBER.from && b.docDate < OCTOBER.to;
            if (inPeriod) expect(usedBooks).toContain(b.id);
          }
          for (const i of items) {
            if (i.entry && i.book) {
              expect(i.book.supplierGstin).toBe(i.entry.supplierGstin);
              expect(i.book.docType).toBe(i.entry.docType);
              expect(numberKey(i.book.number)).toBe(i.entry.numberKey);
            }
          }
          expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
        },
      ),
    );
  });

  it('lets an amendment stand for its original, and keeps the platform’s invoice over a copy', () => {
    const original = entry({ entryNo: 1, number: 'ZT/9' });
    const amended = entry({ entryNo: 2, section: 'b2ba', number: 'ZT/9A', originalNumber: 'ZT/9' });
    const other = entry({ entryNo: 3, number: 'ZT/10' });
    expect(currentEntries([original, amended, other]).map((e) => e.entryNo)).toEqual([2, 3]);
    const issued = book({ source: 'platform', id: 'inv_1', number: 'SP/2627/000001' });
    const copy = book({ source: 'recorded', id: 'sdc_9', number: 'sp-2627-1' });
    const own = book({ source: 'recorded', id: 'sdc_8', number: 'OWN/1' });
    expect(booksWithoutCopies([copy, issued, own]).map((b) => b.id)).toEqual(['inv_1', 'sdc_8']);
  });
});

describe('totals per outcome (G-M3)', () => {
  it('counts eligible ITC from 2B, ITC at risk from the books, credit notes negative', () => {
    const items = reconcile({
      entries: [
        entry(),
        entry({ number: 'N', itcAvailability: 'N' }),
        entry({
          number: 'CN',
          docType: 'credit_note',
          taxablePaise: 100_000n,
          cgstPaise: 9000n,
          sgstPaise: 9000n,
        }),
      ],
      books: [
        book(),
        book({ id: 'x', number: 'X', taxablePaise: 50_000n, taxPaise: 9000n }),
        book({
          id: 'y',
          number: 'Y',
          docType: 'credit_note',
          taxablePaise: 10_000n,
          taxPaise: 1800n,
        }),
      ],
      period: OCTOBER,
      tolerance: EXACT,
    });
    const totals = outcomeTotals(items);
    expect(totals.matched).toEqual({
      count: 1,
      taxablePaise: 3_800_000n,
      taxPaise: 1_064_000n,
      eligibleItcPaise: 1_064_000n,
      atRiskItcPaise: 0n,
    });
    expect(totals.in_2b_only).toMatchObject({ count: 2, eligibleItcPaise: -18_000n });
    expect(totals.in_books_only).toMatchObject({
      count: 2,
      atRiskItcPaise: 7200n,
      eligibleItcPaise: 0n,
    });
    expect(totals.mismatch.count).toBe(0);
  });
});

describe('follow-ups (G-F1)', () => {
  const at = (s: string) => new Date(`2026-11-2${s}T10:00:00Z`);
  it('keeps the newest per item, stale once the outcome moved, and filters by it', () => {
    const rows = [
      {
        itemKey: 'k',
        outcome: 'in_books_only' as const,
        status: 'followed_up' as const,
        decidedAt: at('1'),
      },
      {
        itemKey: 'k',
        outcome: 'in_books_only' as const,
        status: 'accepted' as const,
        decidedAt: at('3'),
      },
      {
        itemKey: 'j',
        outcome: 'mismatch' as const,
        status: 'accepted' as const,
        decidedAt: at('2'),
      },
    ];
    const latest = latestFollowUps(rows);
    expect(latest.get('k')?.status).toBe('accepted');
    const item = reconcile({ entries: [], books: [book()], period: OCTOBER, tolerance: EXACT })[0]!;
    expect(followUpPasses('accepted', item, latest.get('k'))).toBe(true);
    expect(followUpPasses('open', item, latest.get('k'))).toBe(false);
    expect(followUpPasses('open', { ...item, outcome: 'matched' }, latest.get('k'))).toBe(true);
    expect(followUpPasses(undefined, item, undefined)).toBe(true);
    expect(followUpPasses('open', item, undefined)).toBe(true);
    expect(entryItemKey(entry())).toBe(`2b:${S1}:invoice:ZCT-42`);
    expect(bookItemKey(book())).toBe('books:outside:sdc_01');
  });
});

describe('the export (G-E1)', () => {
  it('quotes cells, guards formulas and writes rupees', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('-12.00', false)).toBe('-12.00');
    expect(csvCell(null)).toBe('');
    expect(paiseToRupees(-1_234_505n)).toBe('-12345.05');
    expect(paiseToRupees(7n)).toBe('0.07');
    const items = reconcile({
      entries: [entry({ supplierName: '=cmd' })],
      books: [book({ id: 'z', number: 'Z' })],
      period: OCTOBER,
      tolerance: EXACT,
    });
    const notes = new Map([
      [
        items[1]!.key,
        {
          itemKey: items[1]!.key,
          outcome: 'in_books_only' as const,
          status: 'followed_up' as const,
          decidedAt: new Date(),
          note: 'Asked, 2 Nov',
        },
      ],
    ]);
    const lines = exportCsv(items, notes).trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("'=cmd");
    expect(lines[1]).toContain('38000.00,10640.00,Y,10640.00');
    expect(lines[2]).toMatch(/^in_books_only,.*followed_up,"Asked, 2 Nov"$/);
  });
});
