// The cart (docs/design/storefront.md slice F, SF11; marketplace-orders.md §4, M1): the account's,
// priced by core-api, once signed in; before that, this device's, priced from the buy box and
// confirmed at checkout. Grouped by the seller who ships each part. Checkout is in the account:
// a guest signs in by code first, and the cart moves in with them. The account's cart takes a
// coupon and shows each promotion core-api applied with what is left to pay (promotions.md §6).
// A line that cannot be bought for the cart's place offers in-stock alternatives to swap to
// (alternatives.md A4). The account's cart can be shared as a link with whoever pays, and a shared
// cart just taken names what it could not add (shared-carts.md §3). Frequently bought together for
// its goods streams in below (recommendations.md §1). In the site's look (TF-UI-40): the summary's
// hooks are `data-slot="cart-summary-money"`, `cart-summary-pay` and `cart-summary-samples`.
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { moveGuestCart } from '../actions/cart';
import {
  AccountHead,
  AccountPage,
  Breakdown,
  Notice,
  Surface,
  figures,
} from '../../components/account/ds';
import { MyCoupons } from '../../components/account/my-coupons';
import { cta, TEXT_LINK } from '../../components/ds/styles';
import { BuyerChoice } from '../../components/storefront/buyer-choice';
import { CartGroups, type ShownGroup } from '../../components/storefront/cart-groups';
import { CouponBox } from '../../components/storefront/coupon-box';
import { DiscountRows } from '../../components/storefront/discount-rows';
import { EmiPlans } from '../../components/storefront/emi-options';
import { RecommendationRails } from '../../components/storefront/recommendations';
import { ShareCart } from '../../components/storefront/share-cart';
import { SkippedFromShare } from '../../components/storefront/shared-cart';
import {
  BLOCKED,
  CART_LAYOUT,
  NOTE,
  SUMMARY,
  SUMMARY_TITLE,
} from '../../components/storefront/shop-ds';
import { SHOP_CRUMB, ShopFrame } from '../../components/storefront/shop-frame';
import type { Locale, TranslatorOf } from '../../i18n/catalogue';
import { ordersCheckout } from '../../i18n/messages/orders-checkout';
import { shopCart } from '../../i18n/messages/shop-cart';
import { localeHref } from '../../i18n/routing';
import { getLocale, getT } from '../../i18n/server';
import { couponsToOffer } from '../../lib/account/coupons';
import { rupees } from '../../lib/account/format';
import { signInPath } from '../../lib/account/paths';
import { basisText, nextLevelText } from '../../lib/account/price-levels';
import { tradeSaving } from '../../lib/account/trade';
import { runtimeBrand } from '../../lib/brand';
import { siteUrl } from '../../lib/content';
import { param, type Search } from '../../lib/site';
import {
  alternativeCards,
  swapLines,
  swapsOfLine,
  type AlternativeCard,
} from '../../lib/storefront/alternatives';
import { unitPriceText } from '../../lib/storefront/buy-box';
import { cartNotice, MAX_GUEST_LINES, type GuestCart } from '../../lib/storefront/cart';
import { sampleBox, sampleNotice } from '../../lib/storefront/samples';
import { installationNotice } from '../../lib/storefront/installation';
import {
  canCheckOut,
  cartGroups,
  goodsTotal,
  guestLinePrice,
  lineProblemText,
  type CartView,
} from '../../lib/storefront/cart-view';
import { variantLabel, type Product } from '../../lib/storefront/catalogue';
import { productPath } from '../../lib/storefront/paths';
import { couponState, goodsAfterDiscount } from '../../lib/storefront/promotions';
import { boardBuyerNotice, boardSkipped } from '../../lib/storefront/client-boards';
import { placeText, skippedSlugs } from '../../lib/storefront/shared-carts';
import {
  alternativesOf,
  guestCart,
  myCartBuyer,
  myCartEmiOptions,
  myCoupons,
  offersFor,
  products,
  readMyCart,
  sessionCookie,
  storefrontSettings,
  visitorPlace,
} from '../../lib/storefront/data';

type CartT = TranslatorOf<typeof shopCart>;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(shopCart);
  return { title: t('metaTitle'), robots: { index: false } };
}

const CHECKOUT = '/account/checkout';

/** The variant's words on its product page ("Glossy · 800 x 800"), or null. */
function detailOf(p: Product | null | undefined, sku: string | null, locale: Locale) {
  const variant = p && sku ? p.variants.find((v) => v.sku === sku) : undefined;
  if (!p || !variant) return sku ? `SKU ${sku}` : null;
  return p.variants.length > 1 ? `${variantLabel(p, variant, locale)} · SKU ${sku}` : `SKU ${sku}`;
}

/** At most this many unavailable lines ask Commerce for alternatives, so one page stays bounded. */
const MAX_SWAP_LINES = 3;

/**
 * Each listed line's alternatives at its quantity for the cart's place, by variant id, for the
 * first few lines only; one already in the cart is left out, since swapping to it would change
 * that line's quantity.
 */
async function swapsFor(
  unavailable: readonly { variantId: string; quantity: number }[],
  inCart: readonly string[],
  locale: Locale,
): Promise<Map<string, AlternativeCard[]>> {
  const lines = unavailable.slice(0, MAX_SWAP_LINES);
  if (lines.length === 0) return new Map();
  const { place } = await visitorPlace();
  const found = await Promise.all(lines.map((l) => alternativesOf(l.variantId, place, l.quantity)));
  return new Map(
    lines.map((l, i) => [
      l.variantId,
      alternativeCards(found[i] ?? [], l.quantity, place.pincode, locale).filter(
        (card) => !inCart.includes(card.variantId),
      ),
    ]),
  );
}

async function customerGroups(cart: CartView, locale: Locale, t: CartT): Promise<ShownGroup[]> {
  // Swaps are for goods lines only (samples.md): a sample of a variant is not its goods line.
  const inCart = cart.lines.filter((l) => !l.sample).map((l) => l.variantId);
  const [found, swaps] = await Promise.all([
    products(cart.lines.flatMap((l) => (l.productSlug ? [l.productSlug] : []))),
    swapsFor(swapLines(cart.lines), inCart, locale),
  ]);
  return cartGroups(cart).map((group) => ({
    key: group.key,
    sample: group.sample,
    sellerName: group.sellerName,
    seller: cart.sellers.find((s) => s.orgId === group.sellerOrgId) ?? null,
    lines: group.lines.map((l) => {
      const p = l.productSlug ? found.get(l.productSlug) : null;
      return {
        variantId: l.variantId,
        slug: l.productSlug,
        sku: l.sku,
        offerId: l.offerId,
        sample: l.sample,
        title: l.title ?? p?.title ?? t('noLongerOnSale'),
        detail: detailOf(p, l.sku, locale),
        image: p?.images[0] ?? null,
        unit: l.unit,
        quantity: l.quantity,
        unitText:
          // A sample line is one sample: its total, with GST, is Pricing's.
          l.sample && l.totalPaise !== null
            ? t('aSample', { price: rupees(BigInt(l.totalPaise)) })
            : !l.sample && l.unitWithGstPaise !== null && l.unit
              ? unitPriceText(
                  { unitWithGstPaise: BigInt(l.unitWithGstPaise), unit: l.unit },
                  locale,
                )
              : null,
        // price-levels.md L4, L7: the line's one price and the next level by quantity.
        tradeText: basisText(l, locale),
        nextLevelText: nextLevelText(l.nextLevel, locale),
        totalPaise: l.totalPaise === null ? null : BigInt(l.totalPaise),
        problems: l.problems.map((code) => lineProblemText(code, locale)),
        alternatives: swapsOfLine(l, swaps),
        installation: l.installation,
      };
    }),
  }));
}

async function guestGroups(
  cart: GuestCart,
  locale: Locale,
  t: CartT,
): Promise<{ groups: ShownGroup[]; total: bigint | null }> {
  const { place } = await visitorPlace();
  const [found, boxes] = await Promise.all([
    products(cart.lines.map((l) => l.slug)),
    Promise.all(cart.lines.map((l) => offersFor(l.variantId, place, l.quantity))),
  ]);
  const prices = cart.lines.map((l, i) => guestLinePrice(l, boxes[i] ?? null));
  const swaps = await swapsFor(
    cart.lines.filter((_, i) => prices[i] === null),
    cart.lines.map((l) => l.variantId),
    locale,
  );
  const groups = new Map<string, ShownGroup>();
  let total: bigint | null = 0n;
  cart.lines.forEach((l, i) => {
    const p = found.get(l.slug);
    const variant = p?.variants.find((v) => v.id === l.variantId);
    const priced = prices[i] ?? null;
    const key = priced?.offer.sellerOrgId ?? 'none';
    const where = place.pincode ? `${place.pincode}, ${place.city}` : place.city;
    const group = groups.get(key) ?? {
      key,
      sellerName: priced?.seller?.legalName ?? null,
      seller: priced?.seller ?? null,
      lines: [],
    };
    if (total !== null) total = priced?.totalPaise == null ? null : total + priced.totalPaise;
    group.lines.push({
      variantId: l.variantId,
      slug: l.slug,
      sku: variant?.sku ?? null,
      offerId: priced?.offer.offerId ?? l.offerId,
      title: p?.title ?? t('noLongerOnSale'),
      detail: detailOf(p, variant?.sku ?? null, locale),
      image: p?.images[0] ?? null,
      unit: priced?.offer.unit ?? null,
      quantity: l.quantity,
      unitText: priced
        ? unitPriceText(
            {
              unitWithGstPaise:
                priced.offer.unitWithGstPaise === null
                  ? null
                  : BigInt(priced.offer.unitWithGstPaise),
              unit: priced.offer.unit,
            },
            locale,
          )
        : null,
      totalPaise: priced?.totalPaise ?? null,
      problems: priced ? [] : [t('notSoldThere', { where })],
      alternatives: swaps.get(l.variantId),
    });
    groups.set(key, group);
  });
  return { groups: [...groups.values()], total };
}

/**
 * After taking a shared cart (shared-carts.md H3): the products it skipped, named by the
 * catalogue's titles (never text from the URL); one no longer on sale is left out.
 */
async function skippedFromShare(
  code: string | undefined,
  value: string | undefined,
  locale: Locale,
) {
  // A client board's (client-boards.md C5) carries each thing's reason as a code.
  const named =
    code === 'shared_taken_some'
      ? skippedSlugs(value).map((slug) => ({ slug, why: null }))
      : code === 'board_converted_some'
        ? boardSkipped(value, locale)
        : [];
  if (named.length === 0) return [];
  const found = await products([...new Set(named.map((n) => n.slug))]);
  return named.flatMap(({ slug, why }) => {
    const p = found.get(slug);
    return p ? [{ slug, title: p.title, href: productPath(slug), why }] : [];
  });
}

/** What the cart comes to, its coupon and the way to checkout, beside the lines. */
function CartSummary({
  mine,
  total,
  discounted,
  samples,
  coupons,
  emi,
  ready,
  hasSession,
  brand,
  shareDays,
  locale,
  t,
}: {
  /** The account's cart; null for this device's. */
  mine: CartView | null;
  total: bigint | null;
  discounted: bigint | null;
  samples: { text: string } | null;
  coupons: Awaited<ReturnType<typeof myCoupons>>;
  emi: Awaited<ReturnType<typeof myCartEmiOptions>> | null;
  ready: boolean;
  /** A session cookie, even when its cart could not be read. */
  hasSession: boolean;
  brand: Awaited<ReturnType<typeof runtimeBrand>>;
  shareDays: number;
  locale: Locale;
  t: CartT;
}) {
  const saving = mine ? tradeSaving(mine.lines) : null;
  const signedIn = mine !== null;
  return (
    <aside data-ds className={SUMMARY} aria-labelledby="cart-summary-title">
      <h2 id="cart-summary-title" className={SUMMARY_TITLE}>
        {t('summary')}
      </h2>
      <Breakdown slot="cart-summary-money">
        {mine?.buyer ? (
          <div>
            <dt>{t('for')}</dt>
            <dd>{mine.buyer.legalName}</dd>
          </div>
        ) : null}
        {saving ? (
          <div data-slot="discount">
            <dt>{t('tradeDiscount')}</dt>
            <dd>{figures(rupees(saving))}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t('goodsWithGst')}</dt>
          <dd>{total === null ? t('shownOncePriced') : figures(rupees(total))}</dd>
        </div>
        {mine?.sellerPromotions?.map((p) => (
          // A seller's own offer (seller-promotions.md S4): already in the prices above.
          <div key={p.promotionId} data-slot="discount">
            <dt>
              {p.code ? t('sellerCoupon', { code: p.code }) : t('sellerOffer', { name: p.name })}
            </dt>
            <dd>{figures(t('inThePrice', { amount: rupees(-BigInt(p.amountPaise)) }))}</dd>
          </div>
        ))}
        {mine ? (
          <DiscountRows promotions={mine.promotions} discountPaise={mine.discountPaise} />
        ) : null}
        {mine && BigInt(mine.installationPaise) > 0n ? (
          // CP7 (consumer-protection-2026.md): the work and the platform fee, each its own line.
          <>
            <div>
              <dt>{t('installationWithGst')}</dt>
              <dd>{figures(rupees(mine.installationWorkPaise ?? mine.installationPaise))}</dd>
            </div>
            {mine.installationFeePaise && mine.installationFeePaise !== '0' ? (
              <div>
                <dt>{t('installationFee', { brand: brand.names.product })}</dt>
                <dd>{figures(rupees(mine.installationFeePaise))}</dd>
              </div>
            ) : null}
          </>
        ) : null}
        {mine?.payPaise != null ? (
          <div data-slot="cart-summary-pay" data-total="">
            <dt>{t('youPay')}</dt>
            <dd>{figures(rupees(mine.payPaise))}</dd>
          </div>
        ) : discounted !== null ? (
          <div data-slot="cart-summary-pay" data-total="">
            <dt>{t('afterDiscount')}</dt>
            <dd>{figures(rupees(discounted))}</dd>
          </div>
        ) : null}
      </Breakdown>
      {samples ? (
        <p
          data-slot="cart-summary-samples"
          className="rounded-xl bg-info-bg px-3 py-2 text-sm text-info-fg"
          role="note"
        >
          {samples.text} {t('samplesNote')}
        </p>
      ) : null}
      {mine ? <CouponBox state={couponState(mine, locale)} /> : null}
      {mine ? (
        // Growth's rewards and points coupons (growth.md G2, G4), one tap each.
        <MyCoupons coupons={couponsToOffer(coupons, mine.coupon?.code ?? null)} level={3} />
      ) : null}
      {hasSession ? null : <p className={NOTE}>{t('couponSignIn')}</p>}
      <p className={NOTE}>{t('deliveryNote')}</p>
      {ready ? (
        <Link
          href={signedIn ? CHECKOUT : signInPath(CHECKOUT)}
          className={cn(cta('signal', 'lg'), 'w-full')}
        >
          {signedIn ? t('checkOut') : t('signInCheckOut')}
        </Link>
      ) : (
        <p className={BLOCKED} role="note">
          {t('fixItems')}
        </p>
      )}
      {emi ? <EmiPlans options={emi} brandName={brand.names.product} /> : null}
      {/* Shared carts (shared-carts.md §3): a link for whoever pays, from the account's cart. */}
      {signedIn ? <ShareCart days={shareDays} /> : null}
    </aside>
  );
}

export default async function CartPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [locale, t] = await Promise.all([getLocale(), getT(shopCart)]);
  const [query, token, guest, settings, brand] = await Promise.all([
    searchParams,
    sessionCookie(),
    guestCart(),
    storefrontSettings(),
    runtimeBrand(),
  ]);
  const [read, buyer, coupons, emi] = token
    ? await Promise.all([
        readMyCart(token),
        myCartBuyer(token),
        myCoupons(token),
        // EMI, no-cost EMI, pay-later and bank offers for the cart (financing.md §5).
        myCartEmiOptions(token),
      ])
    : [null, null, [], null];
  // Signed in, but the cart could not be read: said so. The visitor's own cart (usually empty
  // since it was merged at sign-in) would read as "your cart is empty".
  if (read?.state === 'unavailable') {
    const tCheckout = await getT(ordersCheckout);
    return (
      <ShopFrame siteUrl={siteUrl()} crumbs={[SHOP_CRUMB, { name: t('crumb'), path: '/cart' }]}>
        <AccountPage>
          <AccountHead eyebrow={t('eyebrow')} title={t('title')} />
          <Notice tone="danger" data-slot="cart-unavailable">
            {tCheckout('cartUnavailable')}
          </Notice>
        </AccountPage>
      </ShopFrame>
    );
  }
  const mine = read?.state === 'ok' ? read.cart : null;
  const notice =
    cartNotice(param(query, 'cart'), locale) ??
    sampleNotice(param(query, 'cart'), locale, mine?.samples.max ?? settings.samplesPerOrder) ??
    installationNotice(param(query, 'cart'), locale);
  // The sample box and its cap (samples.md S2), once there is one.
  const samples =
    mine && mine.samples.count > 0 ? sampleBox(mine.samples.count, locale, mine.samples.max) : null;
  const [skipped, { place }] = await Promise.all([
    skippedFromShare(param(query, 'cart'), param(query, 'skipped'), locale),
    visitorPlace(),
  ]);
  const signedIn = mine !== null;
  const shown = signedIn
    ? {
        groups: await customerGroups(mine, locale, t),
        total: goodsTotal(mine.lines),
      }
    : await guestGroups(guest ?? { ref: '', lines: [] }, locale, t);
  // R2-03: the promotions' discount comes off the goods; delivery is priced at checkout.
  const discounted =
    mine && BigInt(mine.discountPaise) > 0n
      ? goodsAfterDiscount(shown.total, mine.discountPaise)
      : null;
  const lineCount = signedIn ? mine.lines.length : (guest?.lines.length ?? 0);
  const ready = signedIn ? canCheckOut(mine) : lineCount > 0;
  const waiting = signedIn && guest ? guest.lines.length : 0;
  // The goods' products, read once already for the lines (cached per request); not samples.
  const goodsSlugs = signedIn
    ? mine.lines.flatMap((l) => (l.productSlug && !l.sample ? [l.productSlug] : []))
    : (guest?.lines ?? []).map((l) => l.slug);
  const inCart = [...(await products(goodsSlugs)).values()].flatMap((p) => (p ? [p.id] : []));

  return (
    <ShopFrame siteUrl={siteUrl()} crumbs={[SHOP_CRUMB, { name: t('crumb'), path: '/cart' }]}>
      <AccountPage>
        <AccountHead
          eyebrow={signedIn ? t('eyebrow') : t('eyebrowDevice')}
          title={t('title')}
          lede={signedIn ? undefined : t('guestLede', { max: MAX_GUEST_LINES })}
        />
        {notice ? <Notice tone="info">{notice}</Notice> : null}
        <SkippedFromShare
          products={skipped}
          where={placeText(place)}
          fromBoard={param(query, 'cart') === 'board_converted_some'}
        />
        {waiting > 0 ? (
          <form
            action={moveGuestCart}
            data-ds
            className="flex flex-wrap items-center justify-between gap-3 rounded-container border border-info-border bg-info-bg p-4 text-sm text-info-fg"
          >
            <span className="min-w-0">{t('waiting', { n: waiting })}</span>
            <button type="submit" className={cta('outline', 'md')}>
              {t('moveHere', { n: waiting })}
            </button>
          </form>
        ) : null}
        {signedIn && buyer ? (
          <BuyerChoice
            options={buyer.options}
            chosen={buyer.orgId}
            notice={buyer.notice ?? boardBuyerNotice(param(query, 'buyer'))}
          />
        ) : null}
        {lineCount === 0 ? (
          <Surface>
            <p className="text-base text-ink">
              {t.rich('empty', {
                link: (chunks) => (
                  <Link href={localeHref(locale, '/products')} className={TEXT_LINK}>
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          </Surface>
        ) : (
          <div className={CART_LAYOUT}>
            <CartGroups groups={shown.groups} brand={brand} />
            <CartSummary
              mine={mine}
              total={shown.total}
              discounted={discounted}
              samples={samples}
              coupons={coupons}
              emi={emi}
              ready={ready}
              hasSession={Boolean(token)}
              brand={brand}
              shareDays={settings.shareDays}
              locale={locale}
              t={t}
            />
          </div>
        )}
      </AccountPage>
      <Suspense fallback={null}>
        <RecommendationRails productIds={inCart} kinds={['together']} />
      </Suspense>
    </ShopFrame>
  );
}
