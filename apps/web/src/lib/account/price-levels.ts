// Sellers' price levels in the cart and at checkout (docs/design/price-levels.md L4, L7,
// TD-28): a line's one price in words (the seller's level, the trade tier or the dealer's B2B
// price), and the next level by quantity with what it saves. core-api decides the price; these
// only say it. Pure: unit-tested.
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountPriceLevels } from '../../i18n/messages/lib-account-price-levels';
import { rupees } from './format';

const t = (locale: Locale) => translator(locale, libAccountPriceLevels);

export interface LineBasis {
  kind: 'list' | 'trade_tier' | 'b2b_list' | 'price_level' | 'agreed' | 'sample';
  name: string | null;
  discountBps: number;
  spend: { spendPaise: string; days: number } | null;
}

export interface LineNextLevel {
  moreQuantity: number;
  name: string;
  discountBps: number;
  savingPaise: string;
}

const percentOf = (bps: number) =>
  (bps / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** L4: why the line costs what it does; null at list price, an agreed price or a sample. */
export function basisText(
  line: { tierDiscountBps: number; priceBasis?: LineBasis | undefined },
  locale: Locale,
): string | null {
  const say = t(locale);
  // An older answer without a basis: a discount is the trade tier's, as before.
  const basis = line.priceBasis ?? {
    kind: line.tierDiscountBps > 0 ? 'trade_tier' : 'list',
    name: null,
    discountBps: line.tierDiscountBps,
    spend: null,
  };
  if (basis.discountBps <= 0) return null;
  const percent = percentOf(basis.discountBps);
  switch (basis.kind) {
    case 'price_level':
      return basis.spend
        ? say('levelSpend', {
            name: basis.name ?? '',
            spend: rupees(basis.spend.spendPaise),
            days: basis.spend.days,
            percent,
          })
        : say('level', { name: basis.name ?? '', percent });
    case 'trade_tier':
      return say('tradeTier', { percent });
    case 'b2b_list':
      return say('b2bList', { percent });
    default:
      return null;
  }
}

/** L7: "Buy 20 more for Bulk 100+ (5% off): save ₹1,180"; null without a next level. */
export function nextLevelText(
  next: LineNextLevel | null | undefined,
  locale: Locale,
): string | null {
  if (!next || BigInt(next.savingPaise) <= 0n) return null;
  return t(locale)('next', {
    more: next.moreQuantity.toLocaleString('en-IN'),
    name: next.name,
    percent: percentOf(next.discountBps),
    saving: rupees(next.savingPaise),
  });
}
