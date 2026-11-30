// FG-06 (docs/design/seller-invoicing.md §2.2, §3.1), pure: a supplier's documents need an IRN
// exactly when its declared band lies wholly above the threshold, and the threshold may only be a
// band edge; the written authority's state with rounds, a withdrawal and the grace.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  authorityState,
  BAND_FLOOR_PAISE,
  CRORE_PAISE,
  einvoicingApplies,
  THRESHOLD_EDGES_PAISE,
  TURNOVER_BANDS,
  type TurnoverBand,
} from '../src/modules/network';
import { EINVOICE_SUPPLIER_THRESHOLD, SUPPLIER_THRESHOLD_EDGES } from '../src/modules/pricing';

const band = fc.constantFrom(...TURNOVER_BANDS);
const edge = fc.constantFrom(...THRESHOLD_EDGES_PAISE);
const rank = (b: TurnoverBand) => TURNOVER_BANDS.indexOf(b);

describe('whether a supplier’s documents need an IRN', () => {
  it('applies exactly to bands whose floor is at or above the threshold', () => {
    fc.assert(
      fc.property(band, edge, (b, threshold) => {
        expect(einvoicingApplies(b, threshold)).toBe(BAND_FLOOR_PAISE[b] >= threshold);
      }),
    );
  });

  it('is monotonic: a higher band never needs less', () => {
    fc.assert(
      fc.property(band, band, edge, (a, b, threshold) => {
        if (rank(a) <= rank(b) && einvoicingApplies(a, threshold)) {
          expect(einvoicingApplies(b, threshold)).toBe(true);
        }
      }),
    );
  });

  it('never applies to a supplier that has not declared', () => {
    fc.assert(
      fc.property(edge, (threshold) => {
        expect(einvoicingApplies(null, threshold)).toBe(false);
      }),
    );
  });

  it('at ₹5 crore, applies above "up to ₹5 crore" only', () => {
    const five = 5 * CRORE_PAISE;
    expect(TURNOVER_BANDS.filter((b) => einvoicingApplies(b, five))).toEqual(
      TURNOVER_BANDS.filter((b) => b !== 'upto_5cr'),
    );
    expect(einvoicingApplies('5cr_to_10cr', 10 * CRORE_PAISE)).toBe(false);
    expect(einvoicingApplies('10cr_to_20cr', 10 * CRORE_PAISE)).toBe(true);
  });
});

describe('the threshold setting', () => {
  it('takes only a band edge, so no band straddles it, and ships at ₹5 crore', () => {
    expect([...SUPPLIER_THRESHOLD_EDGES]).toEqual([...THRESHOLD_EDGES_PAISE]);
    expect(EINVOICE_SUPPLIER_THRESHOLD.default).toBe(5 * CRORE_PAISE);
    expect(EINVOICE_SUPPLIER_THRESHOLD.help).toContain('CA to confirm');
    for (const value of THRESHOLD_EDGES_PAISE) {
      expect(EINVOICE_SUPPLIER_THRESHOLD.valueCheck?.(value)).toEqual([]);
    }
    expect(EINVOICE_SUPPLIER_THRESHOLD.valueCheck?.(3 * CRORE_PAISE)).toHaveLength(1);
  });
});

describe('the authority’s state with rounds, a withdrawal and the grace', () => {
  const terms = { required: true, honourEarlier: false, version: '2026-11-v1', textSha256: 'a' };
  const accepted = (round: number, version = '2026-11-v1') => ({
    version,
    textSha256: 'a',
    acceptedAt: new Date(0),
    round,
  });

  it('counts only the current round’s acceptances', () => {
    expect(authorityState([accepted(0)], terms, { round: 1, inGrace: false })).toEqual({
      status: 'revoked',
      authorises: false,
      inGrace: false,
    });
    expect(
      authorityState([accepted(0), accepted(1)], terms, { round: 1, inGrace: false }).status,
    ).toBe('current');
  });

  it('never lets a withdrawal be authorised: not by the grace, nor by not being required', () => {
    const withdrawn = [accepted(0)];
    expect(authorityState(withdrawn, terms, { round: 1, inGrace: true }).authorises).toBe(false);
    expect(
      authorityState(withdrawn, { ...terms, required: false }, { round: 1, inGrace: false })
        .authorises,
    ).toBe(false);
  });

  it('lets the grace authorise a business that never accepted, or only an earlier version', () => {
    expect(authorityState([], terms, { round: 0, inGrace: true })).toEqual({
      status: 'missing',
      authorises: true,
      inGrace: true,
    });
    expect(authorityState([accepted(0, '2026-10-v1')], terms, { round: 0, inGrace: true })).toEqual(
      { status: 'outdated', authorises: true, inGrace: true },
    );
    // A current acceptance is not "in grace".
    expect(authorityState([accepted(0)], terms, { round: 0, inGrace: true }).inGrace).toBe(false);
  });

  it('agrees with the rule for any history (property)', () => {
    const history = fc.array(
      fc.record({
        version: fc.constantFrom('2026-10-v1', '2026-11-v1'),
        round: fc.integer({ min: 0, max: 3 }),
      }),
      { maxLength: 6 },
    );
    fc.assert(
      fc.property(
        history,
        fc.integer({ min: 0, max: 3 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (rows, round, inGrace, required, honourEarlier) => {
          const t = { ...terms, required, honourEarlier };
          const state = authorityState(
            rows.map((r) => ({ ...r, textSha256: 'a', acceptedAt: new Date(0) })),
            t,
            { round, inGrace },
          );
          const live = rows.filter((r) => r.round === round);
          if (live.length === 0 && round > 0) expect(state.authorises).toBe(false);
          if (live.some((r) => r.version === t.version)) {
            expect(state).toMatchObject({ status: 'current', authorises: true });
          }
          if (state.inGrace) expect(state.authorises).toBe(true);
        },
      ),
    );
  });
});
