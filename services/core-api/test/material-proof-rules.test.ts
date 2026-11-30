// Proof of material authenticity's rules (docs/design/material-proof.md §3; TP-06), pure: a
// buyer's check never says "matches" without evidence and a differing batch is always a mismatch
// (P6); the lines a category needs a certificate for and those not yet covered (P4); a
// certificate's standing from its latest check (P3, P5); the strongest badge (P7); the order
// states a seller may attach in and a buyer may check in (P2, P5).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { materialProofRules } from '../src/modules/commerce';

const {
  judgeCheck,
  normaliseBatch,
  requiredLines,
  missingCertificates,
  standing,
  strongestBadge,
  mayAttach,
  mayCheck,
} = materialProofRules;

const check = (over: Partial<Parameters<typeof judgeCheck>[0]> = {}) => ({
  certificateBatch: 'HT-4471',
  batchSeen: null,
  documentSeen: false,
  chosen: 'matches' as const,
  note: null,
  ...over,
});

describe('normaliseBatch', () => {
  it('ignores case, spaces, dashes, dots and slashes', () => {
    expect(normaliseBatch(' ht 4471 ')).toBe('HT4471');
    expect(normaliseBatch('Ht-44.71/')).toBe('HT4471');
  });
});

describe('judgeCheck (P6)', () => {
  it('matches when the batch read on the goods is the certificate’s', () => {
    expect(judgeCheck(check({ batchSeen: 'ht 4471' }))).toEqual({ ok: true, outcome: 'matches' });
  });

  it('matches on the document seen alone', () => {
    expect(judgeCheck(check({ documentSeen: true }))).toEqual({ ok: true, outcome: 'matches' });
  });

  it('refuses "matches" with no evidence', () => {
    expect(judgeCheck(check())).toEqual({ ok: false, code: 'CHECK_NO_EVIDENCE' });
  });

  it('a differing batch is a mismatch whatever was chosen, and needs a note', () => {
    expect(judgeCheck(check({ batchSeen: 'HT-9999', documentSeen: true }))).toEqual({
      ok: false,
      code: 'CHECK_NOTE_REQUIRED',
    });
    expect(
      judgeCheck(check({ batchSeen: 'HT-9999', documentSeen: true, note: 'Tag reads 9999.' })),
    ).toEqual({ ok: true, outcome: 'mismatch' });
  });

  it('a mismatch chosen needs a note', () => {
    expect(judgeCheck(check({ chosen: 'mismatch' }))).toEqual({
      ok: false,
      code: 'CHECK_NOTE_REQUIRED',
    });
    expect(judgeCheck(check({ chosen: 'mismatch', note: 'No ISI mark on the bags.' }))).toEqual({
      ok: true,
      outcome: 'mismatch',
    });
  });

  /** A reading is a batch with something to compare. */
  const read = (s: string | null) => (s !== null && normaliseBatch(s) !== '' ? s : null);
  const batch = fc.stringMatching(/^[A-Za-z0-9 -]{1,20}$/);
  const input = fc.record({
    certificateBatch: batch,
    batchSeen: fc.option(batch, { nil: null }),
    documentSeen: fc.boolean(),
    chosen: fc.constantFrom('matches' as const, 'mismatch' as const),
    note: fc.option(fc.constant('Checked at the gate.'), { nil: null }),
  });

  it('property: "matches" always has evidence that agrees with the certificate', () => {
    fc.assert(
      fc.property(input, (i) => {
        const out = judgeCheck(i);
        if (!out.ok || out.outcome !== 'matches') return;
        const seen = read(i.batchSeen);
        const batchAgrees =
          seen !== null && normaliseBatch(seen) === normaliseBatch(i.certificateBatch);
        expect(batchAgrees || (seen === null && i.documentSeen)).toBe(true);
      }),
    );
  });

  it('property: a batch read that differs never matches', () => {
    fc.assert(
      fc.property(input, (i) => {
        const seen = read(i.batchSeen);
        fc.pre(seen !== null && normaliseBatch(seen) !== normaliseBatch(i.certificateBatch));
        const out = judgeCheck(i);
        expect(out.ok ? out.outcome : out.code).not.toBe('matches');
      }),
    );
  });
});

describe('requiredLines and missingCertificates (P4)', () => {
  const lines = [
    { lineNo: 1, categoryPath: ['cat_tmt', 'cat_steel'] },
    { lineNo: 2, categoryPath: ['cat_tiles'] },
    { lineNo: 3, categoryPath: ['cat_opc', 'cat_cement'] },
  ];
  const on = new Set(['cat_steel', 'cat_opc']);

  it('a line needs one when its category or an ancestor is switched on', () => {
    expect(requiredLines(lines, (c) => on.has(c))).toEqual([1, 3]);
  });

  it('withdrawn certificates cover nothing', () => {
    expect(
      missingCertificates(
        [1, 3],
        [
          { lineNos: [1], withdrawn: false },
          { lineNos: [3], withdrawn: true },
        ],
      ),
    ).toEqual([3]);
  });

  it('property: every required line is either covered by an active certificate or reported', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 20 }), { maxLength: 10 }),
        fc.array(
          fc.record({
            lineNos: fc.uniqueArray(fc.integer({ min: 1, max: 20 }), {
              minLength: 1,
              maxLength: 5,
            }),
            withdrawn: fc.boolean(),
          }),
          { maxLength: 6 },
        ),
        (required, certificates) => {
          const missing = new Set(missingCertificates(required, certificates));
          for (const lineNo of required) {
            const covered = certificates.some((c) => !c.withdrawn && c.lineNos.includes(lineNo));
            expect(covered).toBe(!missing.has(lineNo));
          }
          for (const lineNo of missing) expect(required).toContain(lineNo);
        },
      ),
    );
  });
});

describe('standing (P3, P5)', () => {
  const at = (iso: string) => new Date(iso);
  it('withdrawn wins, then the latest check, else unchecked', () => {
    expect(standing({ withdrawnAt: at('2026-11-02T00:00:00Z') }, [])).toBe('withdrawn');
    expect(standing({ withdrawnAt: null }, [])).toBe('unchecked');
    expect(
      standing({ withdrawnAt: null }, [
        { outcome: 'mismatch', checkedAt: at('2026-11-02T10:00:00Z'), id: 'mcc_2' },
        { outcome: 'matches', checkedAt: at('2026-11-02T09:00:00Z'), id: 'mcc_1' },
      ]),
    ).toBe('mismatch');
  });
});

describe('strongestBadge (P7)', () => {
  it('a distributor’s badge wins over a dealer’s; none is null', () => {
    expect(strongestBadge(['dealer', 'distributor', 'dealer'])).toBe('distributor');
    expect(strongestBadge(['dealer'])).toBe('dealer');
    expect(strongestBadge([])).toBeNull();
  });
});

describe('when to attach and check (P2, P5)', () => {
  it('a seller attaches from payment until delivery', () => {
    expect(['paid', 'confirmed', 'dispatched', 'delivered'].every(mayAttach)).toBe(true);
    expect(['pending_payment', 'released', 'refunded', 'cancelled'].some(mayAttach)).toBe(false);
  });
  it('a buyer checks once the goods left', () => {
    expect(['dispatched', 'delivered', 'claimed', 'returning', 'released'].every(mayCheck)).toBe(
      true,
    );
    expect(['paid', 'confirmed', 'cancelled'].some(mayCheck)).toBe(false);
  });
});
