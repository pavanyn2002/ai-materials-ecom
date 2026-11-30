// Promotions as Ops run them (promotions.md §2, §3, §6, P7): words, the budget, the moves, and the
// form read as core-api takes it, with the code of what is wrong otherwise.
import { describe, expect, it } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  benefitOf,
  benefitText,
  budgetUse,
  formValues,
  isMove,
  isRunning,
  MOVE_NOTICE,
  movesFrom,
  parsePromotion,
  parseRunningChange,
  promotionError,
  scopeText,
  tenuresOf,
  termsOf,
  timing,
  usesText,
  versionOf,
  type Promotion,
} from '../src/lib/promotions';

const CAT = `cat_${'1'.repeat(26)}`;
const CAT2 = `cat_${'2'.repeat(26)}`;
const USER = `usr_${'3'.repeat(26)}`;
const NOW = new Date('2026-10-18T06:00:00.000Z'); // 11:30 IST

const form = (fields: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const one of [value].flat()) data.append(name, one);
  }
  return data;
};

const promotion = (over: Partial<Promotion> = {}): Promotion => ({
  id: `prm_${'4'.repeat(26)}`,
  name: 'Diwali tiles',
  kind: 'coupon',
  code: 'DIWALI500',
  benefit: { kind: 'percent', bps: 1000, capPaise: '50000' },
  minGoodsPaise: '200000',
  scope: { categories: [CAT], brands: ['Kajaria'] },
  startsAt: '2026-10-20T04:30:00.000Z',
  endsAt: '2026-11-05T18:29:45.000Z',
  budgetPaise: '10000000',
  perCustomer: 1,
  totalUses: 500,
  ownerRef: null,
  status: 'draft',
  reservedPaise: '0',
  spentPaise: '0',
  uses: 0,
  version: 1,
  createdBy: USER,
  createdAt: '2026-10-18T05:00:00.000Z',
  ...over,
});

const draftFields = {
  name: 'Diwali tiles',
  kind: 'coupon',
  code: ' diwali500 ',
  percent: '10',
  cap: '500',
  amount: '',
  minimum: '2,000',
  categories: '',
  brands: 'Kajaria, Somany, kajaria',
  startsAt: '2026-10-20T10:00',
  endsAt: '2026-11-05T23:59',
  budget: '1,00,000',
  perCustomer: '1',
  totalUses: '500',
  ownerRef: '',
};

describe('words', () => {
  it('reads what a promotion gives', () => {
    expect(benefitText({ kind: 'percent', bps: 1000, capPaise: '50000' })).toBe('10% up to ₹500');
    expect(benefitText({ kind: 'percent', bps: 250, capPaise: null })).toBe('2.5% off');
    expect(benefitText({ kind: 'amount', paise: '20000' })).toBe('₹200 off');
    expect(benefitText({ kind: 'amount', paise: '19950' })).toBe('₹199.50 off');
  });

  it('reads what it applies to and its uses', () => {
    expect(scopeText({})).toBe('Every product');
    expect(scopeText({ categories: [CAT] })).toBe('1 category');
    expect(scopeText({ categories: [CAT, CAT2], brands: ['Kajaria', 'Somany'] })).toBe(
      '2 categories · Kajaria, Somany',
    );
    expect(usesText({ uses: 3, totalUses: null })).toBe('3');
    expect(usesText({ uses: 3, totalUses: 500 })).toBe('3 of 500');
  });

  it('says why one that is not ended is not given now', () => {
    const p = promotion({ status: 'active' });
    expect(timing(p, new Date('2026-10-25T00:00:00Z'))).toBeNull();
    expect(timing(p, NOW)).toBe('Starts 20 Oct 2026, 10:00 am');
    expect(timing(p, new Date('2026-11-06T00:00:00Z'))).toBe('Past its end: no longer given');
    expect(timing(promotion({ status: 'ended' }), NOW)).toBeNull();
  });
});

describe('the budget', () => {
  it('splits it into spent and reserved shares, and what is left', () => {
    expect(
      budgetUse({ budgetPaise: '100000', spentPaise: '25000', reservedPaise: '5000' }),
    ).toEqual({ spentPct: 25, reservedPct: 5, leftPaise: '70000' });
    expect(budgetUse({ budgetPaise: '3', spentPaise: '1', reservedPaise: '0' }).spentPct).toBe(
      33.3,
    );
  });

  it('never shows more than the whole, or a negative remainder', () => {
    expect(budgetUse({ budgetPaise: '100', spentPaise: '90', reservedPaise: '30' })).toEqual({
      spentPct: 90,
      reservedPct: 10,
      leftPaise: '0',
    });
    expect(budgetUse({ budgetPaise: '0', spentPaise: '0', reservedPaise: '0' })).toEqual({
      spentPct: 0,
      reservedPct: 0,
      leftPaise: '0',
    });
  });
});

describe('moves (§3)', () => {
  it('offers what core-api allows from each state', () => {
    expect(movesFrom('draft')).toEqual(['activate', 'end']);
    expect(movesFrom('active')).toEqual(['pause', 'end']);
    expect(movesFrom('paused')).toEqual(['resume', 'end']);
    expect(movesFrom('ended')).toEqual([]);
    expect(isMove('resume')).toBe(true);
    expect(isMove('delete')).toBe(false);
    expect(isRunning('paused')).toBe(true);
    expect(isRunning('draft')).toBe(false);
  });

  it('says what each move did, and words the refusals', () => {
    for (const notice of Object.values(MOVE_NOTICE)) expect(noticeText(notice)).toBeDefined();
    expect(promotionError('INVALID_TRANSITION')).toBe('promotion_state');
    expect(promotionError('STALE')).toBe('STALE');
    for (const code of [
      'promotion_state',
      'PROMOTION_FROZEN',
      'PROMOTION_ENDED',
      'COUPON_CODE_TAKEN',
      'CONTRIBUTION_EXCEEDS_HOLD',
      'REFUND_EXCEEDS_PAID',
    ]) {
      expect(errorText(code)).not.toBe('That did not work; try again.');
    }
  });
});

describe('the benefit', () => {
  it('is a percentage with an optional cap, or a fixed amount, never both', () => {
    expect(benefitOf({ percent: '10', cap: '', amount: '' })).toEqual({
      kind: 'percent',
      bps: 1000,
      capPaise: null,
    });
    expect(benefitOf({ percent: '12.5', cap: '₹500', amount: '' })).toEqual({
      kind: 'percent',
      bps: 1250,
      capPaise: '50000',
    });
    expect(benefitOf({ percent: '', cap: '', amount: '200' })).toEqual({
      kind: 'amount',
      paise: '20000',
    });
    expect(benefitOf({ percent: '10', cap: '', amount: '200' })).toBeNull();
    expect(benefitOf({ percent: '', cap: '', amount: '' })).toBeNull();
    expect(benefitOf({ percent: '', cap: '500', amount: '200' })).toBeNull();
  });

  it('keeps a percentage above 0 and at most 90%, and amounts above zero', () => {
    expect(benefitOf({ percent: '0', cap: '', amount: '' })).toBeNull();
    expect(benefitOf({ percent: '90.01', cap: '', amount: '' })).toBeNull();
    expect(benefitOf({ percent: '90', cap: '', amount: '' })).not.toBeNull();
    expect(benefitOf({ percent: 'ten', cap: '', amount: '' })).toBeNull();
    expect(benefitOf({ percent: '10', cap: '0', amount: '' })).toBeNull();
    expect(benefitOf({ percent: '', cap: '', amount: '0' })).toBeNull();
  });
});

describe('a draft’s terms', () => {
  it('reads the form as core-api takes it: paise, instants, upper-case code', () => {
    expect(parsePromotion(form(draftFields))).toEqual({
      ok: true,
      value: {
        name: 'Diwali tiles',
        kind: 'coupon',
        code: 'DIWALI500',
        benefit: { kind: 'percent', bps: 1000, capPaise: '50000' },
        minGoodsPaise: '200000',
        scope: { brands: ['Kajaria', 'Somany'] },
        startsAt: '2026-10-20T04:30:00.000Z',
        endsAt: '2026-11-05T18:29:00.000Z',
        budgetPaise: '10000000',
        perCustomer: 1,
        totalUses: 500,
        ownerRef: null,
      },
    });
  });

  it('takes categories ticked or typed, no minimum, no limit and one customer', () => {
    const ticked = parsePromotion(
      form({
        ...draftFields,
        kind: 'automatic',
        code: '',
        minimum: '',
        brands: '',
        categories: [CAT, CAT2, CAT],
        totalUses: '',
        ownerRef: USER,
      }),
    );
    expect(ticked.ok && ticked.value).toMatchObject({
      kind: 'automatic',
      code: null,
      minGoodsPaise: '0',
      scope: { categories: [CAT, CAT2] },
      totalUses: null,
      ownerRef: USER,
    });
    const typed = parsePromotion(form({ ...draftFields, categories: `${CAT} ${CAT2}` }));
    expect(typed.ok && typed.value.scope.categories).toEqual([CAT, CAT2]);
  });

  it('names the first thing that is wrong', () => {
    const error = (over: Record<string, string>) => {
      const parsed = parsePromotion(form({ ...draftFields, ...over }));
      return parsed.ok ? null : parsed.error;
    };
    expect(error({ name: 'Hi' })).toBe('promotion_name');
    expect(error({ kind: 'bogo' })).toBe('promotion_kind');
    expect(error({ code: 'AB1' })).toBe('promotion_code');
    expect(error({ code: 'DIWALI-500' })).toBe('promotion_code');
    expect(error({ kind: 'first_order', code: 'FIRST' })).toBe('promotion_code');
    expect(error({ amount: '200' })).toBe('promotion_benefit');
    expect(error({ minimum: '-5' })).toBe('promotion_minimum');
    expect(error({ categories: 'tiles' })).toBe('promotion_scope');
    expect(error({ brands: 'x'.repeat(81) })).toBe('promotion_scope');
    expect(error({ startsAt: '20/10/2026' })).toBe('promotion_dates');
    expect(error({ endsAt: '2026-10-20T10:00' })).toBe('promotion_dates');
    expect(error({ budget: '0' })).toBe('promotion_budget');
    expect(error({ perCustomer: '0' })).toBe('promotion_limits');
    expect(error({ perCustomer: '101' })).toBe('promotion_limits');
    expect(error({ totalUses: '1.5' })).toBe('promotion_limits');
    expect(error({ ownerRef: 'usr_x' })).toBe('promotion_owner');
    for (const code of [
      'promotion_name',
      'promotion_kind',
      'promotion_code',
      'promotion_benefit',
      'promotion_minimum',
      'promotion_scope',
      'promotion_dates',
      'promotion_budget',
      'promotion_limits',
      'promotion_owner',
    ]) {
      expect(errorText(code)).not.toBe('That did not work; try again.');
    }
  });

  it('fills the form from a draft, and round-trips it', () => {
    const p = promotion({ scope: { brands: ['Kajaria'] } });
    const values = formValues(p);
    expect(values).toMatchObject({
      percent: '10',
      cap: '500',
      amount: '',
      minimum: '2000',
      startsAt: '2026-10-20T10:00',
      budget: '100000',
      totalUses: '500',
    });
    const parsed = parsePromotion(form(values));
    expect(parsed.ok && parsed.value.benefit).toEqual(p.benefit);
    expect(formValues(promotion({ benefit: { kind: 'amount', paise: '20000' } }))).toMatchObject({
      percent: '',
      cap: '',
      amount: '200',
    });
    expect(formValues()).toMatchObject({ kind: 'coupon', perCustomer: '1', totalUses: '' });
    expect(formValues(promotion({ minGoodsPaise: '0', totalUses: null, scope: {} }))).toMatchObject(
      { minimum: '', totalUses: '', categories: '', brands: '' },
    );
  });
});

describe('a running promotion’s change (P7)', () => {
  const running = promotion({ status: 'active', version: 4 });
  const change = (over: Record<string, string>) =>
    parseRunningChange(
      form({ name: 'Diwali tiles', endsAt: '2026-11-05T23:59', budget: '100000', ...over }),
      running,
    );

  it('keeps every other term, and an end shown unchanged keeps its instant', () => {
    expect(change({ name: 'Diwali tiles and more' })).toEqual({
      ok: true,
      value: { ...termsOf(running), name: 'Diwali tiles and more' },
    });
    const later = change({ endsAt: '2026-11-10T23:59', budget: '1,50,000' });
    expect(later.ok && later.value).toMatchObject({
      endsAt: '2026-11-10T18:29:00.000Z',
      budgetPaise: '15000000',
      startsAt: running.startsAt,
      benefit: running.benefit,
    });
  });

  it('refuses an earlier end or a lower budget, and bad values', () => {
    const error = (over: Record<string, string>) => {
      const parsed = change(over);
      return parsed.ok ? null : parsed.error;
    };
    expect(error({ endsAt: '2026-11-01T23:59' })).toBe('promotion_frozen');
    expect(error({ budget: '99,999' })).toBe('promotion_frozen');
    expect(error({ endsAt: 'soon' })).toBe('promotion_dates');
    expect(error({ budget: 'lots' })).toBe('promotion_budget');
    expect(error({ name: '' })).toBe('promotion_name');
  });
});

describe('the version the page showed', () => {
  it('is a whole number from 1', () => {
    expect(versionOf(form({ version: '4' }))).toBe(4);
    expect(versionOf(form({ version: '0' }))).toBeNull();
    expect(versionOf(form({ version: 'x' }))).toBeNull();
    expect(versionOf(form({}))).toBeNull();
  });
});

describe('no-cost EMI (financing.md §4, R2-18)', () => {
  const noCost = {
    ...draftFields,
    kind: 'no_cost_emi',
    code: '',
    percent: '',
    cap: '',
    amount: '',
    tenures: '6, 3',
  };

  it('reads its plan lengths as its benefit, and words it', () => {
    const parsed = parsePromotion(form(noCost));
    expect(parsed.ok && parsed.value).toMatchObject({
      kind: 'no_cost_emi',
      code: null,
      benefit: { kind: 'subvention', tenures: [3, 6] },
    });
    expect(benefitText({ kind: 'subvention', tenures: [3, 6] })).toBe(
      'The interest on 3, 6-month EMI plans',
    );
    const shown = formValues(
      promotion({
        kind: 'no_cost_emi',
        code: null,
        benefit: { kind: 'subvention', tenures: [3, 6] },
      }),
    );
    expect(shown).toMatchObject({ tenures: '3, 6', percent: '', amount: '' });
    expect(tenuresOf('12 24')).toEqual([12, 24]);
  });

  it('refuses lengths off the list, repeated or missing, and a discount beside them', () => {
    const error = (over: Record<string, string>) => {
      const parsed = parsePromotion(form({ ...noCost, ...over }));
      return parsed.ok ? null : parsed.error;
    };
    expect(error({ tenures: '5' })).toBe('promotion_tenures');
    expect(error({ tenures: '3, 3' })).toBe('promotion_tenures');
    expect(error({ tenures: '' })).toBe('promotion_tenures');
    expect(error({ percent: '10' })).toBe('promotion_tenures');
    expect(errorText('promotion_tenures')).toContain('3, 6, 9, 12, 18 and 24');
  });
});
