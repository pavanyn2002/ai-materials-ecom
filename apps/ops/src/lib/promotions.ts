// Promotions as Ops run them (docs/design/promotions.md §2, §3, §6): kinds and states in words,
// what a promotion gives, its budget as spent and reserved, the moves each state allows, and its
// form read as core-api takes it (rupees typed, paise sent; India time typed, instants sent). A
// running promotion keeps its terms (P7): only its name, a later end and a higher budget change.
// core-api checks everything again and stays the authority on every move. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { z } from 'zod';
import { USER_ID } from './crm';
import { istLocal, listOf } from './crm-forms';
import { istToIso } from './dispatch';
import type { NoticeCode } from './messages';
import { paiseFromRupees, rupees, rupeesInput } from './money';
import { moment } from './orders';
import { bpsFromPercent, paiseOrZero, percent } from './pricing';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;
type Body<P extends keyof CoreApiPaths, M extends 'post' | 'put'> = CoreApiPaths[P][M] extends {
  requestBody: { content: { 'application/json': infer T } };
}
  ? T
  : never;

export type Promotion = Json<'/admin/pricing/promotions/{id}'>;
export type PromotionKind = Promotion['kind'];
export type PromotionStatus = Promotion['status'];
export type Benefit = Promotion['benefit'];
export type PromotionBody = Body<'/admin/pricing/promotions', 'post'>;
export type PromotionMove = Body<'/admin/pricing/promotions/{id}/status', 'post'>['move'];

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const PROMOTION_ID = new RegExp(`^prm_${ULID}$`);
const CATEGORY_ID = new RegExp(`^cat_${ULID}$`);
/** core-api's coupon code: upper case, 4 to 20 letters and digits. */
export const COUPON_CODE = /^[A-Z0-9]{4,20}$/;
/** core-api's ceiling for a percentage off (promotion-rules.ts MAX_BENEFIT_BPS): 90%. */
export const MAX_BENEFIT_BPS = 9_000;
/** core-api's limits on a scope's lists and a promotion's uses. */
const MAX_SCOPE = 50;
const MAX_BRAND_LENGTH = 80;
const MAX_PER_CUSTOMER = 100;
const MAX_TOTAL_USES = 10_000_000;

export const KINDS: Record<PromotionKind, string> = {
  coupon: 'Coupon code',
  automatic: 'Automatic discount',
  first_order: 'First-order offer',
  no_cost_emi: 'No-cost EMI',
};

/** What each kind does, for the form's choice. */
export const KIND_OPTIONS: { value: PromotionKind; label: string }[] = [
  { value: 'coupon', label: 'Coupon code: the customer types it in the cart' },
  { value: 'automatic', label: 'Automatic discount: carts that qualify get it' },
  { value: 'first_order', label: 'First-order offer: a customer’s first marketplace order' },
  {
    value: 'no_cost_emi',
    label: 'No-cost EMI: we pay the bank’s interest on the plans chosen',
  },
];

/** The EMI plan lengths a no-cost promotion may cover (core-api's EMI_TENURES). */
export const EMI_TENURES = [3, 6, 9, 12, 18, 24] as const;

export const STATUSES: Record<PromotionStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'info' },
  active: { label: 'Active', tone: 'success' },
  paused: { label: 'Paused', tone: 'warning' },
  ended: { label: 'Ended', tone: 'neutral' },
};

/** §3 as core-api's STATUS_MOVES has them: activate a draft, pause and resume, end any not ended. */
const MOVES: Record<PromotionStatus, readonly PromotionMove[]> = {
  draft: ['activate', 'end'],
  active: ['pause', 'end'],
  paused: ['resume', 'end'],
  ended: [],
};
export const movesFrom = (status: PromotionStatus) => MOVES[status];
export const isMove = (value: string): value is PromotionMove =>
  value === 'activate' || value === 'pause' || value === 'resume' || value === 'end';

export const MOVE_LABEL: Record<PromotionMove, string> = {
  activate: 'Activate',
  pause: 'Pause',
  resume: 'Resume',
  end: 'End it',
};

export const MOVE_HINT: Record<PromotionMove, string> = {
  activate:
    'Customers get it from its start to its end, within its budget and limits. Its terms are then frozen.',
  pause: 'New carts and checkouts stop getting it until you resume it.',
  resume: 'Customers get it again until its end.',
  end: 'Final: it is no longer given and cannot start again. A coupon’s code is free for another coupon.',
};

export const MOVE_NOTICE: Record<PromotionMove, NoticeCode> = {
  activate: 'promotion_activated',
  pause: 'promotion_paused',
  resume: 'promotion_resumed',
  end: 'promotion_ended',
};

/** Active or paused: customers were promised its terms, so only P7's changes are open. */
export const isRunning = (status: PromotionStatus) => status === 'active' || status === 'paused';

/** core-api's refusals in Ops' words: a move from a state that does not allow it. */
export const promotionError = (code: string) =>
  code === 'INVALID_TRANSITION' ? 'promotion_state' : code;

/** "₹500" for whole rupees, "₹99.50" otherwise: a discount reads shorter without ".00". */
const offRupees = (paise: string) => rupees(paise).replace(/\.00$/, '');

/** "10% up to ₹500", "10% off", "₹200 off". */
export function benefitText(benefit: Benefit): string {
  if (benefit.kind === 'amount') return `${offRupees(benefit.paise)} off`;
  if (benefit.kind === 'subvention') {
    return `The interest on ${benefit.tenures.join(', ')}-month EMI plans`;
  }
  const share = percent(benefit.bps);
  return benefit.capPaise === null
    ? `${share} off`
    : `${share} up to ${offRupees(benefit.capPaise)}`;
}

/** What it applies to: categories and brands, or every product. */
export function scopeText(scope: Promotion['scope']): string {
  const parts: string[] = [];
  const categories = scope.categories?.length ?? 0;
  if (categories > 0) parts.push(categories === 1 ? '1 category' : `${categories} categories`);
  if (scope.brands?.length) parts.push(scope.brands.join(', '));
  return parts.length > 0 ? parts.join(' · ') : 'Every product';
}

/** "3", or "3 of 500" when the uses in all are limited. */
export const usesText = (p: Pick<Promotion, 'uses' | 'totalUses'>) =>
  p.totalUses === null ? String(p.uses) : `${p.uses} of ${p.totalUses}`;

export interface BudgetUse {
  /** Shares of the budget, in percent to a tenth, for the bar. */
  spentPct: number;
  reservedPct: number;
  /** What is neither spent nor reserved by open checkouts. */
  leftPaise: string;
}

/** The budget as spent (paid checkouts, less what refunds returned) and reserved (open ones). */
export function budgetUse(
  p: Pick<Promotion, 'budgetPaise' | 'spentPaise' | 'reservedPaise'>,
): BudgetUse {
  const budget = BigInt(p.budgetPaise);
  const spent = BigInt(p.spentPaise);
  const reserved = BigInt(p.reservedPaise);
  const share = (part: bigint) => (budget > 0n ? Number((part * 1000n) / budget) / 10 : 0);
  const spentPct = Math.min(100, share(spent));
  const left = budget - spent - reserved;
  return {
    spentPct,
    reservedPct: Math.min(100 - spentPct, share(reserved)),
    leftPaise: (left > 0n ? left : 0n).toString(),
  };
}

/**
 * Why a promotion that is not ended is not given just now (§3): before its start, or past its end
 * (it then evaluates as ended). Null while it is within its dates.
 */
export function timing(
  p: Pick<Promotion, 'status' | 'startsAt' | 'endsAt'>,
  now: Date,
): string | null {
  if (p.status === 'ended') return null;
  if (now.getTime() >= Date.parse(p.endsAt)) return 'Past its end: no longer given';
  if (now.getTime() < Date.parse(p.startsAt)) return `Starts ${moment(p.startsAt)}`;
  return null;
}

/** The terms as core-api takes them back: the promotion without what the server keeps. */
export const termsOf = (p: Promotion): PromotionBody => ({
  name: p.name,
  kind: p.kind,
  code: p.code,
  benefit: p.benefit,
  minGoodsPaise: p.minGoodsPaise,
  scope: p.scope,
  startsAt: p.startsAt,
  endsAt: p.endsAt,
  budgetPaise: p.budgetPaise,
  perCustomer: p.perCustomer,
  totalUses: p.totalUses,
  ownerRef: p.ownerRef,
});

/** The form's fields filled from a promotion, or the defaults for a new one. */
export function formValues(p?: Promotion): Record<FieldName, string> {
  const benefit = p?.benefit;
  return {
    name: p?.name ?? '',
    kind: p?.kind ?? 'coupon',
    code: p?.code ?? '',
    percent: benefit?.kind === 'percent' ? percent(benefit.bps).replace('%', '') : '',
    cap: benefit?.kind === 'percent' && benefit.capPaise ? rupeesInput(benefit.capPaise) : '',
    amount: benefit?.kind === 'amount' ? rupeesInput(benefit.paise) : '',
    tenures: benefit?.kind === 'subvention' ? benefit.tenures.join(', ') : '',
    minimum: p && p.minGoodsPaise !== '0' ? rupeesInput(p.minGoodsPaise) : '',
    categories: p?.scope.categories?.join(', ') ?? '',
    brands: p?.scope.brands?.join(', ') ?? '',
    startsAt: p ? istLocal(p.startsAt) : '',
    endsAt: p ? istLocal(p.endsAt) : '',
    budget: p ? rupeesInput(p.budgetPaise) : '',
    perCustomer: String(p?.perCustomer ?? 1),
    totalUses: p?.totalUses === null || p?.totalUses === undefined ? '' : String(p.totalUses),
    ownerRef: p?.ownerRef ?? '',
  };
}

// The form, read with Zod: each field's text in, the value core-api takes out, and on the first
// field that is wrong (in the form's order) the code messages.ts words.
const FIELD_NAMES = [
  'name',
  'kind',
  'code',
  'percent',
  'cap',
  'amount',
  'tenures',
  'minimum',
  'categories',
  'brands',
  'startsAt',
  'endsAt',
  'budget',
  'perCustomer',
  'totalUses',
  'ownerRef',
] as const;
type FieldName = (typeof FIELD_NAMES)[number];

/** A field read by `read`, refused with `code` where it gives undefined. */
const readAs = <T>(read: (value: string) => T | undefined, code: string) =>
  z.string().transform((value, ctx): T => {
    const out = read(value);
    if (out === undefined) {
      ctx.addIssue({ code: 'custom', message: code });
      return z.NEVER;
    }
    return out;
  });

/** A whole number from `min` to `max`. */
const wholeIn =
  (min: number, max: number) =>
  (value: string): number | undefined => {
    if (!/^\d{1,9}$/.test(value)) return undefined;
    const n = Number(value);
    return n >= min && n <= max ? n : undefined;
  };

/** Category ids separated by commas or spaces, each once, at most 50. */
function categoriesOf(value: string): string[] | undefined {
  const ids = [...new Set(value.split(/[,\s]+/).filter(Boolean))];
  return ids.length <= MAX_SCOPE && ids.every((id) => CATEGORY_ID.test(id)) ? ids : undefined;
}

/** Brands separated by commas, each once, at most 50 of up to 80 characters. */
function brandsOf(value: string): string[] | undefined {
  const brands = listOf(value);
  return brands.length <= MAX_SCOPE && brands.every((b) => b.length <= MAX_BRAND_LENGTH)
    ? brands
    : undefined;
}

const Name = z.string().min(3, 'promotion_name').max(80, 'promotion_name');
const Budget = readAs((v) => paiseFromRupees(v) ?? undefined, 'promotion_budget');
const When = readAs((v) => istToIso(v) ?? undefined, 'promotion_dates');

const Fields = z.object({
  name: Name,
  kind: z.enum(['coupon', 'automatic', 'first_order', 'no_cost_emi'], 'promotion_kind'),
  code: z.string().transform((v) => v.toUpperCase()),
  percent: z.string(),
  cap: z.string(),
  amount: z.string(),
  tenures: z.string(),
  minimum: readAs((v) => paiseOrZero(v || '0') ?? undefined, 'promotion_minimum'),
  categories: readAs(categoriesOf, 'promotion_scope'),
  brands: readAs(brandsOf, 'promotion_scope'),
  startsAt: When,
  endsAt: When,
  budget: Budget,
  perCustomer: readAs(wholeIn(1, MAX_PER_CUSTOMER), 'promotion_limits'),
  // Empty: no limit on the uses in all.
  totalUses: readAs((v) => (v === '' ? null : wholeIn(1, MAX_TOTAL_USES)(v)), 'promotion_limits'),
  ownerRef: readAs((v) => (v === '' ? null : USER_ID.test(v) ? v : undefined), 'promotion_owner'),
});

/**
 * A percentage (above 0, at most 90%, with an optional cap in rupees) or a fixed amount in
 * rupees: one of the two, not both. Null when it is neither.
 */
export function benefitOf(fields: {
  percent: string;
  cap: string;
  amount: string;
}): Benefit | null {
  const hasPercent = fields.percent !== '';
  if (hasPercent === (fields.amount !== '')) return null;
  if (!hasPercent) {
    const paise = paiseFromRupees(fields.amount);
    return paise && fields.cap === '' ? { kind: 'amount', paise } : null;
  }
  const bps = bpsFromPercent(fields.percent);
  if (bps === null || bps < 1 || bps > MAX_BENEFIT_BPS) return null;
  if (fields.cap === '') return { kind: 'percent', bps, capPaise: null };
  const capPaise = paiseFromRupees(fields.cap);
  return capPaise ? { kind: 'percent', bps, capPaise } : null;
}

/**
 * No-cost EMI's plan lengths, typed "3, 6": each from the list once, in order. Null when one is
 * not on the list or none is given.
 */
export function tenuresOf(value: string): number[] | null {
  const parts = value.split(/[,\s]+/).filter(Boolean);
  if (parts.length === 0 || parts.length > EMI_TENURES.length) return null;
  const months = parts.map(Number);
  if (months.some((m) => !(EMI_TENURES as readonly number[]).includes(m))) return null;
  if (new Set(months).size !== months.length) return null;
  return [...months].sort((a, b) => a - b);
}

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

/** Categories come ticked (one value each) or typed (one value, separated by commas). */
const fieldText = (form: FormData, name: FieldName) =>
  name === 'categories'
    ? form
        .getAll(name)
        .filter((v): v is string => typeof v === 'string')
        .join(',')
        .trim()
    : text(form, name);

/** A draft's terms, as typed: everything checked as core-api checks it. */
export function parsePromotion(form: FormData): Parsed<PromotionBody> {
  const parsed = Fields.safeParse(
    Object.fromEntries(FIELD_NAMES.map((n) => [n, fieldText(form, n)])),
  );
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'form');
  const f = parsed.data;
  const isCoupon = f.kind === 'coupon';
  if (isCoupon ? !COUPON_CODE.test(f.code) : f.code !== '') return fail('promotion_code');
  // No-cost EMI pays a plan's interest, so it has plan lengths instead of a discount.
  const noCost = f.kind === 'no_cost_emi';
  const tenures = noCost ? tenuresOf(f.tenures) : null;
  if (noCost && (!tenures || f.percent !== '' || f.cap !== '' || f.amount !== '')) {
    return fail('promotion_tenures');
  }
  const benefit: Benefit | null = tenures ? { kind: 'subvention', tenures } : benefitOf(f);
  if (!benefit) return fail('promotion_benefit');
  if (Date.parse(f.endsAt) <= Date.parse(f.startsAt)) return fail('promotion_dates');
  return {
    ok: true,
    value: {
      name: f.name,
      kind: f.kind,
      code: isCoupon ? f.code : null,
      benefit,
      minGoodsPaise: f.minimum,
      scope: {
        ...(f.categories.length > 0 ? { categories: f.categories } : {}),
        ...(f.brands.length > 0 ? { brands: f.brands } : {}),
      },
      startsAt: f.startsAt,
      endsAt: f.endsAt,
      budgetPaise: f.budget,
      perCustomer: f.perCustomer,
      totalUses: f.totalUses,
      ownerRef: f.ownerRef,
    },
  };
}

const RunningFields = z.object({ name: Name, budget: Budget, endsAt: z.string() });

/**
 * P7: a running promotion's change, on its terms as they stand: its name, its end only later and
 * its budget only higher. An end shown unchanged keeps the instant it had (the form shows
 * minutes), so an untouched end is never read as an earlier one.
 */
export function parseRunningChange(form: FormData, current: Promotion): Parsed<PromotionBody> {
  const parsed = RunningFields.safeParse({
    name: text(form, 'name'),
    budget: text(form, 'budget'),
    endsAt: text(form, 'endsAt'),
  });
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'form');
  const { name, budget, endsAt: typed } = parsed.data;
  const endsAt = typed === istLocal(current.endsAt) ? current.endsAt : istToIso(typed);
  if (!endsAt) return fail('promotion_dates');
  if (Date.parse(endsAt) < Date.parse(current.endsAt)) return fail('promotion_frozen');
  if (BigInt(budget) < BigInt(current.budgetPaise)) return fail('promotion_frozen');
  return { ok: true, value: { ...termsOf(current), name, endsAt, budgetPaise: budget } };
}

/** The version the page showed, which core-api compares (STALE when it moved on). */
export function versionOf(form: FormData): number | null {
  const value = text(form, 'version');
  if (!/^\d{1,9}$/.test(value)) return null;
  const version = Number(value);
  return version >= 1 ? version : null;
}
