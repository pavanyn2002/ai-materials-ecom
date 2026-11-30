// Previews' pure rules (docs/design/adaptability.md §10.2, A6; R3-37): which changes need a preview,
// a draft's key, the 24-hour freshness, samples kept to a reader's cities, a policy version a value
// bumps, and the pricing a preview re-prices with.
import { AppError, DEFAULT_EDITION, partOn } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS } from '../src/app';
import {
  assertPreviewFresh,
  draftKeyOf,
  effectsFor,
  itemNeedsPreview,
  pickSamples,
  PREVIEW_MAX_AGE_MS,
  ruleDraftKey,
  ruleProblems,
  type PreviewEffect,
} from '../src/modules/customise';
import { ruleAt, type RuleRow } from '../src/modules/pricing';
import { policyBumps, previewedChange, type ActiveRow } from '../src/modules/settings';
import { indiaMoment } from '../src/preview-money';
import { both, commissionWithGst, documentEffect, feeWithGst } from '../src/preview-money-rules';

const HOUR = 3_600_000;
const at = new Date('2026-10-13T06:00:00.000Z');
const definition = (key: string) => SETTING_DEFINITIONS.find((d) => d.key === key)!;
const codeOf = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error instanceof AppError ? error.code : String(error);
  }
  return null;
};

/**
 * A two-person amount and a one-person setting this tree registers: the store's (ads' minimum bid,
 * samples per order), or the shared base's without it (freight's margin, growth's points).
 */
const TWO_PERSON_MONEY = partOn(DEFAULT_EDITION, 'ads')
  ? 'ads.bids.min_paise'
  : 'fees.freight.margin_bps';
const ONE_PERSON = partOn(DEFAULT_EDITION, 'commerce')
  ? 'commerce.samples.max_per_order'
  : 'growth.points.min_redeem';

describe('which changes A6 names', () => {
  it('settings: tax, policy and money that two people decide; nothing else', () => {
    expect(previewedChange(definition('tax.tds.ecommerce.rate_bps'))).toBe('tax');
    expect(previewedChange(definition('checkout.payment.window_minutes'))).toBe('policy');
    expect(previewedChange(definition(TWO_PERSON_MONEY))).toBe('money');
    // Two people, but not money, tax or policy: a retention, a model, a legal name.
    expect(previewedChange(definition('privacy.retention.ai_calls_days'))).toBeNull();
    expect(previewedChange(definition('brand.legal.gstin'))).toBeNull();
    // One person, whatever its unit.
    expect(previewedChange(definition(ONE_PERSON))).toBeNull();
  });

  it('definitions: a two-person revision of a kind that names its change, or a statutory kind', () => {
    const approval = { previewed: 'approval' as const };
    expect(itemNeedsPreview(approval, { twoPerson: true })).toBe(true);
    expect(itemNeedsPreview(approval, { twoPerson: false })).toBe(false);
    expect(itemNeedsPreview({ statutory: true }, { twoPerson: true })).toBe(true);
    expect(itemNeedsPreview({}, { twoPerson: true })).toBe(false);
  });
});

describe('a draft’s key (A6 finds it)', () => {
  it('is a draft’s id, or a proposed rule’s values with its instant normalised', () => {
    expect(
      draftKeyOf({ type: 'setting', id: 'cfv_1', key: 'k.a.b', scope: 'default', validFrom: null }),
    ).toBe('setting:cfv_1');
    expect(draftKeyOf({ type: 'item', id: 'cfi_1', kind: 'k', key: 'x', revision: 2 })).toBe(
      'item:cfi_1',
    );
    const rule = {
      kind: 'commission' as const,
      scope: 'default',
      rateBps: 400,
      amountPaise: null,
      effectiveFrom: '2026-10-13T11:30:00+05:30',
    };
    expect(ruleDraftKey(rule)).toBe(
      'pricing_rule|commission|default|400|-|2026-10-13T06:00:00.000Z',
    );
    expect(ruleDraftKey({ ...rule, effectiveFrom: '2026-10-13T06:00:00Z' })).toBe(
      ruleDraftKey(rule),
    );
    // Another rate is another rule.
    expect(ruleDraftKey({ ...rule, rateBps: 401 })).not.toBe(ruleDraftKey(rule));
    // From when it is added: no instant, so it is the same rule whenever it is added.
    expect(ruleDraftKey({ ...rule, effectiveFrom: null })).toBe(
      'pricing_rule|commission|default|400|-|-',
    );
  });

  it('a rule as the pricing route takes it', () => {
    const base = { scope: 'default', effectiveFrom: at.toISOString() };
    expect(ruleProblems({ ...base, kind: 'commission', rateBps: 100, amountPaise: null })).toEqual(
      [],
    );
    expect(
      ruleProblems({ ...base, kind: 'commission', rateBps: null, amountPaise: '5' }),
    ).toHaveLength(1);
    expect(
      ruleProblems({ ...base, kind: 'platform_fee', rateBps: null, amountPaise: '5' }),
    ).toEqual([]);
    const fee = { ...base, kind: 'platform_fee' as const };
    expect(ruleProblems({ ...fee, rateBps: 1, amountPaise: '5' })).toEqual([
      'a platform fee is a rate or an amount, not both',
    ]);
    expect(ruleProblems({ ...fee, rateBps: null, amountPaise: null })).toEqual([
      'a rule needs a rate (rateBps) or an amount (amountPaise)',
    ]);
  });
});

describe('freshness (A6)', () => {
  it('refuses without a preview, with one older than 24 hours, and passes one within them', () => {
    expect(codeOf(() => assertPreviewFresh(null, at, 'setting:cfv_1'))).toBe('PREVIEW_REQUIRED');
    const made = (ms: number) => ({ id: 'cpv_1', requestedAt: new Date(at.getTime() - ms) });
    expect(assertPreviewFresh(made(PREVIEW_MAX_AGE_MS), at, 'k')).toBe('cpv_1');
    expect(codeOf(() => assertPreviewFresh(made(PREVIEW_MAX_AGE_MS + 1), at, 'k'))).toBe(
      'PREVIEW_STALE',
    );
  });
});

describe('samples (cities.md C7)', () => {
  const effect = (placed: boolean): PreviewEffect => ({
    effect: 'checkouts',
    draft: null,
    label: 'Checkouts',
    placed,
    counts: { changed: 3 },
    samples: [
      { id: 'a', city: 'Bengaluru', pincode: '560038' },
      { id: 'b', city: 'Hyderabad', pincode: '500001' },
      { id: 'c' },
    ],
    truncated: false,
    notes: [],
  });

  it('a scoped reader sees placed samples in their cities only; counts stay whole', () => {
    const hyderabad = ({ city }: { city: string }) => city === 'Hyderabad';
    const [placed] = effectsFor([effect(true)], hyderabad);
    // A sample with no city is every city's, as an Ops task or an approval with none is.
    expect(placed!.samples.map((s) => s.id)).toEqual(['b', 'c']);
    expect(placed!.counts).toEqual({ changed: 3 });
    // Not records in places (a coverage, a render): shown whole.
    expect(effectsFor([effect(false)], hyderabad)[0]!.samples).toHaveLength(3);
    expect(effectsFor([effect(true)], undefined)[0]!.samples).toHaveLength(3);
  });

  it('gives a scoped reader none of an automation dry run: its runs are every city’s (PVW-1)', () => {
    const run: PreviewEffect = { ...effect(true), effect: 'dry_run', draft: 'leads.idle' };
    const hyderabad = ({ city }: { city: string }) => city === 'Hyderabad';
    const [seen] = effectsFor([run], hyderabad);
    expect(seen).toMatchObject({ failed: 'AUTOMATIONS_SCOPED', samples: [], counts: {} });
    expect(effectsFor([run], undefined)[0]!.samples).toHaveLength(3);
  });

  it('keeps the changed ones first, at most twenty', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ i, changed: i % 3 === 0 }));
    const picked = pickSamples(rows, (r) => r.changed);
    expect(picked).toHaveLength(20);
    expect(picked.slice(0, 10).every((r) => r.changed)).toBe(true);
  });
});

describe('policy versions a value bumps (C7)', () => {
  const window = definition('checkout.payment.window_minutes');
  const version = definition('policy.refunds.version');
  const defs = new Map([window, version].map((d) => [d.key, d]));
  const from = new Date('2026-11-05T00:00:00+05:30');

  it('names the next version of the month, unless one starts at that instant', () => {
    const rows: ActiveRow[] = [];
    const bumps = policyBumps(
      (k) => defs.get(k),
      () => rows,
      [{ key: window.key, validFrom: from }],
    );
    expect(bumps).toEqual([
      { key: window.key, policy: 'refunds', at: from, from: version.default, to: '2026-11-v1' },
    ]);
    const taken = [
      { id: 'cfv_v', key: version.key, scope: 'default', value: '2026-11-v1', validFrom: from },
    ];
    expect(
      policyBumps(
        (k) => defs.get(k),
        () => taken,
        [{ key: window.key, validFrom: from }],
      ),
    ).toEqual([]);
    expect(
      policyBumps(
        (k) => defs.get(k),
        () => [],
        [{ key: 'ads.bids.min_paise', validFrom: from }],
      ),
    ).toEqual([]);
  });
});

describe('re-pricing with drafts', () => {
  const rows: RuleRow[] = [
    { kind: 'commission', scope: 'default', rateBps: 200, amountPaise: null, effectiveFrom: at },
    {
      kind: 'commission',
      scope: 'category:c1',
      rateBps: 500,
      amountPaise: null,
      effectiveFrom: at,
    },
  ];

  it('picks a rule as the service does: the first scope with one in force, its latest', () => {
    const later = new Date(at.getTime() + HOUR);
    const proposed: RuleRow = { ...rows[1]!, rateBps: 700, effectiveFrom: later };
    expect(ruleAt(rows, 'commission', ['party:o', 'category:c1', 'default'], later)?.rateBps).toBe(
      500,
    );
    expect(
      ruleAt([proposed, ...rows], 'commission', ['party:o', 'category:c1', 'default'], later)
        ?.rateBps,
    ).toBe(700);
    // Not yet in force before its start.
    expect(ruleAt([proposed, ...rows], 'commission', ['category:c1'], at)?.rateBps).toBe(500);
    expect(ruleAt(rows, 'platform_fee', ['default'], at)).toBeUndefined();
  });

  it('prices commission and fees with their GST, and counts an effect’s documents', () => {
    expect(commissionWithGst(1_000_000n, 500n, 1800n)).toBe(59_000n);
    expect(commissionWithGst(1_000_000n, null, 1800n)).toBeNull();
    expect(feeWithGst(1_000_000n, { amountPaise: 9_900n }, 1800n)).toBe(11_682n);
    expect(feeWithGst(1_000_000n, undefined, 1800n)).toBe(0n);
    expect(both(59_000n, 82_600n)).toEqual({
      inForcePaise: '59000',
      withDraftsPaise: '82600',
      changePaise: '23600',
    });
    const effect = documentEffect(
      'quotes',
      'Quotes',
      [
        { changed: false, unpriced: false, sample: { id: 'q1' } },
        { changed: true, unpriced: false, sample: { id: 'q2' } },
        { changed: false, unpriced: true, sample: { id: 'q3' } },
      ],
      false,
    );
    expect(effect.counts).toEqual({ examined: 3, changed: 1, unchanged: 1, unpriced: 1 });
    expect(effect.samples[0]).toEqual({ id: 'q2' });
  });
});

describe('the moment a preview prices at', () => {
  it('is said in India time, as Ops shows its times', () => {
    expect(indiaMoment(new Date('2026-11-28T23:39:41.567Z'))).toBe('29 Nov 2026, 5:09 am IST');
  });
});
