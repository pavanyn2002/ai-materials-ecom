// The shop's checkout (docs/design/storefront.md slice F; marketplace-orders.md §4, M1, M2): the
// cart, then where to deliver, then each seller's part with its freight and promise for that
// address, who takes the goods, and one payment into a hold for all of them. A payment already
// open is offered first, so a second checkout does not hold the same stock again. The promotions
// applied show under the total with what the customer pays (promotions.md §6); placing the order
// prices them again, and one that ran out meanwhile comes back here with the new amount. A trade
// buyer may collect a seller's part at its store instead (trade-extras.md E4: priced again without
// freight) and label the order with its client and project (E1). A cart bought for a business may
// be delivered to one of its sites instead (purchasing.md P6, TD-04): the site travels in the link
// (`site`) as an address does, its name and the business's address are shown in place of the
// address book, and the cart is priced and ordered for it. Suppliers that share vehicles may send
// their parts in one vehicle (shared-transport.md S3, S10, TD-24): the trip on offer shows each
// supplier's share against its own freight before a tick (`shared=1`) prices the order with it.
// A seller with a transport card offers ways to bring its goods (buyer-transport.md T10, TD-30):
// each with its price with GST and earliest day; a choice (`transport=`) prices the order with it.
// In the site's look (TF-UI-40); `data-slot="checkout-money"` is the payment's breakdown.
import type { BrandConfig } from '@brand/config';
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { randomUUID } from 'node:crypto';
import { chooseCheckoutSite, placeOrder } from './actions';
import { businessSites, type ChosenSite } from './sites';
import { AddressFields } from '../../../../components/account/address-fields';
import { BookingRail } from '../../../../components/account/booking-steps';
import {
  AccountHead,
  AccountPage,
  Breakdown,
  Muted,
  NEXT_TEXT,
  NEXT_TITLE,
  NextStep,
  Notice,
  Panel,
} from '../../../../components/account/ds';
import { SubmitOnChange } from '../../../../components/account/submit-on-change';
import {
  CHECK_BOX,
  CONTROL,
  cta,
  FIELD,
  FIELDSET,
  HINT,
  LEGEND,
  TEXT_LINK,
} from '../../../../components/ds/styles';
import { CartGroups, type ShownGroup } from '../../../../components/storefront/cart-groups';
import { DiscountRows } from '../../../../components/storefront/discount-rows';
import { translator, type Locale } from '../../../../i18n/catalogue';
import { ordersCheckout } from '../../../../i18n/messages/orders-checkout';
import { accountFulfilment } from '../../../../i18n/messages/account-fulfilment';
import { freightNote } from '../../../../lib/account/fulfilment';
import { getLocale, getT, serverT } from '../../../../i18n/server';
import { calendarDay, moment, nationalMobile, rupees } from '../../../../lib/account/format';
import { priceChangedText } from '../../../../lib/account/checkout';
import {
  checkoutSiteHref,
  siteParam,
  type DeliverableSite,
} from '../../../../lib/account/checkout-site';
import { errorText } from '../../../../lib/account/messages';
import { CHECKOUT_ID } from '../../../../lib/account/orders';
import { commitmentOf, type Commitment } from '../../../../lib/account/purchase-orders';
import { coreApi, identity, requireCustomer } from '../../../../lib/account/session';
import { basisText, nextLevelText } from '../../../../lib/account/price-levels';
import { buyerNoticeText } from '../../../../lib/account/trade';
import { LABEL_MAX, pickupIds } from '../../../../lib/account/trade-extras';
import { offerWords, sharedChosen } from '../../../../lib/account/shared-transport';
import { accountTransport } from '../../../../i18n/messages/account-transport';
import {
  choiceToken,
  choosable,
  chosenToken,
  optionWords,
  pickToken,
  transportChoices,
} from '../../../../lib/account/transport';
import { unitPriceText } from '../../../../lib/storefront/buy-box';
import { cartNotice } from '../../../../lib/storefront/cart';
import { installationBlocks } from '../../../../lib/storefront/installation';
import {
  canPay,
  cartGroups,
  deliveryText,
  lineProblemText,
  type CartView,
} from '../../../../lib/storefront/cart-view';
import { myCart, myCartEmiOptions } from '../../../../lib/storefront/data';
import {
  NO_EMI,
  noCostChoice,
  planText,
  type EmiOptions,
  type EmiPlan,
} from '../../../../lib/storefront/emi';
import { creditChoice, TRADE_CREDIT_CHOICE } from '../../../../lib/account/trade-credit';
import { offerTransfer, TRANSFER_CHOICE } from '../../../../lib/account/checkout-transfer';
import { ordersCheckoutTransfer } from '../../../../i18n/messages/orders-checkout-transfer';
import {
  DEPOSIT_CHOICE,
  DUE_RULE_KEYS,
  offerDeposit,
  payNow,
  percentOf,
  type CartDepositView,
} from '../../../../lib/account/deposit';
import { couponState, type CouponState } from '../../../../lib/storefront/promotions';
import { runtimeBrand } from '../../../../lib/brand';
import { creditNoticeOf, type CreditOffer } from '../../../../lib/account/supplier-credit';
import { supplierCreditOf } from './supplier-credit';
import {
  SupplierCreditPanel,
  SupplierCreditRadio,
} from '../../../../components/account/supplier-credit-choice';

/** The supplier's credit offered as a way to pay, with its supplier's name (TD-17). */
interface OfferedCredit {
  offer: Extract<CreditOffer, { kind: 'offer' }>;
  supplier: string;
}

/** A bank transfer offered at checkout, with how many hours its account stays open (TD-13). */
interface TransferOffer {
  hours: number;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(ordersCheckout);
  return { title: t('metaTitle') };
}

const ADR = /^adr_[0-9A-HJKMNP-TV-Z]{26}$/;

type Search = Promise<{
  address?: string;
  /** P6: a site of the business the cart is bought for, instead of an address. */
  site?: string;
  step?: string;
  error?: string;
  cart?: string;
  pickup?: string | string[];
  /** shared-transport.md S3: priced with one shared vehicle. */
  shared?: string | string[];
  /** supplier-credit.md §6: what a credit form just did (accepted, asked, withdrawn). */
  credit?: string;
  /** buyer-transport.md T10: the way chosen per part, `<seller>~<location>~<way>[~<truck>]`. */
  transport?: string | string[];
}>;

/** A saved address as this page shows and sends it. */
interface SavedAddress {
  id: string;
  label?: string | null;
  line1?: string | null;
  city?: string | null;
  pincode?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  floorNote?: string | null;
}

/** A choice in a list: the radio or check box and its words, the chosen one in the brand's tint. */
// i18n-ignore: class names
const CHOICE =
  'flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface p-3 text-sm text-ink hover:border-border-strong has-checked:border-brand has-checked:bg-brand-soft has-focus-visible:ring-3 has-focus-visible:ring-focus-ring';

/** P14: one supplier's commitment in words: where it ships from and what it comes to. */
function commitmentText(commitment: Commitment | null, locale: Locale): string | null {
  if (!commitment) return null;
  const t = translator(locale, ordersCheckout);
  const { origin, money } = commitment;
  const parts = [
    origin ? t('commitmentOrigin', origin) : null,
    money
      ? t('commitmentTotals', {
          goods: rupees(money.goodsPaise),
          gst: rupees(money.gstPaise),
          freight: rupees(money.freightPaise),
          total: rupees(money.totalPaise),
        })
      : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(' ') : null;
}

function groupsOf(cart: CartView, locale: Locale): ShownGroup[] {
  const t = translator(locale, ordersCheckout);
  return cartGroups(cart).map((group) => {
    const c = group.consignment;
    const freight = c ? BigInt(c.freightPaise) + BigInt(c.freightGstPaise) : 0n;
    const delivery = c ? deliveryText(c, calendarDay, locale) : null;
    const priced =
      delivery !== null && freight > 0n
        ? t('deliveryFreight', { delivery, amount: rupees(freight) })
        : delivery;
    // supplier-fulfilment.md F2: what the site's details add to the freight, or why not.
    const note = c && !group.sample ? freightNote(c.freight, rupees, locale) : null;
    return {
      key: group.key,
      sample: group.sample,
      sellerName: group.sellerName,
      seller: cart.sellers.find((s) => s.orgId === group.sellerOrgId) ?? null,
      delivery: priced !== null && note ? [priced, note].join(' ') : priced,
      // P14: a business reviews each supplier's and origin's commitment before it confirms.
      commitment: cart.buyer && c ? commitmentText(commitmentOf(c), locale) : null,
      lines: group.lines.map((l) => ({
        variantId: l.variantId,
        slug: null,
        sku: l.sku,
        offerId: l.offerId,
        sample: l.sample,
        title: l.title ?? t('noLongerOnSale'),
        detail: l.sku ? t('skuOrdered', { sku: l.sku, n: l.quantity }) : null,
        image: null,
        unit: l.unit,
        quantity: l.quantity,
        unitText:
          l.unitWithGstPaise !== null && l.unit
            ? unitPriceText({ unitWithGstPaise: BigInt(l.unitWithGstPaise), unit: l.unit }, locale)
            : null,
        // price-levels.md L4, L7: the line's one price and the next level by quantity.
        tradeText: basisText(l, locale),
        nextLevelText: nextLevelText(l.nextLevel, locale),
        totalPaise: l.totalPaise === null ? null : BigInt(l.totalPaise),
        problems: l.problems.map((code) => lineProblemText(code, locale)),
        installation: l.installation,
      })),
    };
  });
}

/** E4: the cart's parts that may be collected at their seller's store. */
const pickupGroups = (cart: CartView) =>
  cartGroups(cart).filter(
    (g): g is typeof g & { consignment: { locationId: string } } =>
      g.consignment?.pickupOffered === true && g.consignment.locationId !== null,
  );

/**
 * E4, Q4: each seller's part from one of its stores may be collected there instead; choosing
 * prices the cart again without its freight, so the amount to pay is always the one shown. A tick
 * applies at once; the button is for browsers without scripts.
 */
function PickupChoice({
  cart,
  addressId,
  site,
  chosen,
  shared,
  ways,
}: {
  cart: CartView;
  addressId: string;
  site: ChosenSite | null;
  chosen: readonly string[];
  /** The shared vehicle stays chosen while the pickups change. */
  shared: boolean;
  /** buyer-transport.md T10: the ways chosen stay while the pickups change. */
  ways: readonly string[];
}) {
  const offered = pickupGroups(cart);
  if (offered.length === 0) return null;
  const t = serverT(ordersCheckout);
  return (
    <Panel id="pickup" title={t('collectTitle')}>
      <SubmitOnChange
        method="get"
        action="/account/checkout"
        className="flex flex-col items-start gap-4"
      >
        <input type="hidden" name={site ? 'site' : 'address'} value={site ? site.id : addressId} />
        {shared ? <input type="hidden" name="shared" value="1" /> : null}
        {ways.map((way) => (
          <input key={way} type="hidden" name="transport" value={way} />
        ))}
        <fieldset className={cn(FIELDSET, 'w-full')}>
          <legend className={LEGEND}>{t('collectLegend')}</legend>
          {offered.map((g) => (
            <label key={g.key} className={CHOICE}>
              <input
                className={CHECK_BOX}
                type="checkbox"
                name="pickup"
                value={g.consignment.locationId}
                defaultChecked={chosen.includes(g.consignment.locationId)}
              />
              <span className="min-w-0 break-words">
                {g.sellerName ? t('sellerGoods', { seller: g.sellerName }) : t('thisSellerGoods')}
              </span>
            </label>
          ))}
        </fieldset>
        <p className={HINT}>{t('codeHint')}</p>
        <button type="submit" className={cta('outline', 'md')}>
          {t('updateHow')}
        </button>
      </SubmitOnChange>
    </Panel>
  );
}

/**
 * shared-transport.md S3, S10: one vehicle for the suppliers that share it, each one's window and
 * share against its own freight, before the buyer ticks it (or why it is not on offer). A tick
 * prices the cart again with the shares, so the amount to pay is always the one shown.
 */
function SharedTripChoice({
  cart,
  addressId,
  site,
  pickup,
  chosen,
  ways,
  locale,
}: {
  cart: CartView;
  addressId: string;
  site: ChosenSite | null;
  pickup: readonly string[];
  chosen: boolean;
  /** buyer-transport.md T10: the ways chosen stay while the shared vehicle is ticked. */
  ways: readonly string[];
  locale: Locale;
}) {
  const words = offerWords(cart.sharedTrip, rupees, calendarDay, locale);
  if (words.lines.length === 0) return null;
  const t = serverT(accountFulfilment);
  return (
    <Panel id="shared-trip" title={t('shareTitle')}>
      {words.lines.map((line) => (
        <Muted key={line}>{line}</Muted>
      ))}
      {words.choosable ? (
        <SubmitOnChange
          method="get"
          action="/account/checkout"
          className="flex flex-col items-start gap-4"
        >
          <input
            type="hidden"
            name={site ? 'site' : 'address'}
            value={site ? site.id : addressId}
          />
          {pickup.map((id) => (
            <input key={id} type="hidden" name="pickup" value={id} />
          ))}
          {ways.map((way) => (
            <input key={way} type="hidden" name="transport" value={way} />
          ))}
          <label className={CHOICE}>
            <input
              className={CHECK_BOX}
              type="checkbox"
              name="shared"
              value="1"
              defaultChecked={chosen}
            />
            <span className="min-w-0 break-words">{t('shareTick')}</span>
          </label>
          <p className={HINT}>{t('shareHint')}</p>
          <button type="submit" className={cta('outline', 'md')}>
            {t('shareUpdate')}
          </button>
        </SubmitOnChange>
      ) : null}
    </Panel>
  );
}

/**
 * buyer-transport.md T10: each part of a seller with a transport card, its ways with the price
 * with GST and earliest day, or why one is not on offer; choosing one prices the cart again with
 * it (the other parts' ways, the pickups and the shared vehicle stay as chosen). A choice applies
 * at once; the button is for browsers without scripts.
 */
function TransportChoice({
  cart,
  addressId,
  site,
  pickup,
  shared,
  ways,
  locale,
}: {
  cart: CartView;
  addressId: string;
  site: ChosenSite | null;
  pickup: readonly string[];
  shared: boolean;
  ways: readonly string[];
  locale: Locale;
}) {
  const parts = cartGroups(cart).filter(
    (g): g is typeof g & { consignment: NonNullable<typeof g.consignment> } =>
      Boolean(g.consignment?.transport),
  );
  if (parts.length === 0) return null;
  const t = serverT(accountTransport);
  return (
    <Panel id="transport" title={t('title')}>
      <Muted>{t('lede')}</Muted>
      {parts.map((g) => {
        const transport = g.consignment.transport!;
        const own = chosenToken(g.consignment);
        return (
          <SubmitOnChange
            key={g.key}
            method="get"
            action="/account/checkout"
            className="flex flex-col items-start gap-4"
          >
            <input
              type="hidden"
              name={site ? 'site' : 'address'}
              value={site ? site.id : addressId}
            />
            {pickup.map((id) => (
              <input key={id} type="hidden" name="pickup" value={id} />
            ))}
            {shared ? <input type="hidden" name="shared" value="1" /> : null}
            {ways
              .filter((way) => way !== own)
              .map((way) => (
                <input key={way} type="hidden" name="transport" value={way} />
              ))}
            <fieldset className={cn(FIELDSET, 'w-full')}>
              <legend className={LEGEND}>
                {g.sellerName ? t('legend', { seller: g.sellerName }) : t('legendThis')}
              </legend>
              {choosable(transport).map((option) => {
                const words = optionWords(option, rupees, calendarDay, locale);
                const token = choiceToken(g.consignment, option);
                return (
                  <label key={token} className={CHOICE}>
                    <input
                      className={CHECK_BOX}
                      type="radio"
                      name="transport"
                      value={token}
                      disabled={!option.available}
                      defaultChecked={token === own}
                    />
                    <span className="min-w-0 break-words">
                      {words.label}: {words.detail}
                    </span>
                  </label>
                );
              })}
            </fieldset>
            {transport.asked ? <Notice tone="info">{t('asked')}</Notice> : null}
            {transport.chosen ? null : <Notice tone="danger">{t('nothing')}</Notice>}
            <p className={HINT}>{t('band', { band: transport.band })}</p>
            <button type="submit" className={cta('outline', 'md')}>
              {t('update')}
            </button>
          </SubmitOnChange>
        );
      })}
    </Panel>
  );
}

/** A payment already open for an earlier checkout: pay that one first. */
function WaitingPayment({
  waiting,
}: {
  waiting: {
    id: string;
    expiresAt: string;
    totals: { payPaise: string };
    /** TD-16: placed with a deposit, which is what is paid now. */
    deposit?: { payNowPaise: string } | null;
  };
}) {
  const t = serverT(ordersCheckout);
  const amount = rupees(payNow(waiting));
  return (
    <NextStep tone="waiting" labelledBy="waiting-title" label={t('waitingYou')}>
      <h2 id="waiting-title" className={NEXT_TITLE}>
        {t('waitingTitle', { amount })}
      </h2>
      <p className={NEXT_TEXT}>{t('waitingBody', { when: moment(waiting.expiresAt) })}</p>
      <Link href={`/account/orders/${waiting.id}`} className={cta('signal', 'lg')}>
        {t('pay', { amount })}
      </Link>
    </NextStep>
  );
}

/** Where to deliver: a site of the business bought for (P6), a saved address, or a new one. */
function SiteStep({
  saved,
  preferred,
  wantsNew,
  business,
  sites,
}: {
  saved: readonly SavedAddress[];
  preferred: string | undefined;
  wantsNew: boolean;
  /** The business the cart is bought for, when the customer places its purchases. */
  business: string | null;
  sites: readonly DeliverableSite<SavedAddress>[];
}) {
  const t = serverT(ordersCheckout);
  return (
    <Panel id="site" title={t('whereTitle')}>
      {business && sites.length > 0 ? (
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-sm font-semibold text-ink">{t('businessSites', { business })}</p>
          <ul className="flex min-w-0 flex-col gap-2 text-sm">
            {sites.map((s) => (
              <li key={s.id} className="break-words">
                <Link href={checkoutSiteHref(s.id)} className={TEXT_LINK}>
                  {s.name}: {s.address.line1}, {s.address.city} {s.address.pincode}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <form action={chooseCheckoutSite} className="flex flex-col items-start gap-6">
        {saved.length > 0 ? (
          <fieldset className={cn(FIELDSET, 'w-full')}>
            <legend className={LEGEND}>{t('yourAddresses')}</legend>
            {saved.map((a) => (
              <label key={a.id} className={CHOICE}>
                <input
                  className={CHECK_BOX}
                  type="radio"
                  name="addressId"
                  value={a.id}
                  defaultChecked={!wantsNew && a.id === preferred}
                />
                <span className="min-w-0 break-words">
                  {a.label}: {a.line1}, {a.city} {a.pincode}
                </span>
              </label>
            ))}
            <label className={CHOICE}>
              <input
                className={CHECK_BOX}
                type="radio"
                name="addressId"
                value="new"
                defaultChecked={wantsNew}
              />
              <span>{t('newAddressBelow')}</span>
            </label>
          </fieldset>
        ) : (
          <input type="hidden" name="addressId" value="new" />
        )}
        <fieldset className={cn(FIELDSET, 'w-full gap-4')}>
          <legend className={LEGEND}>
            {saved.length > 0 ? t('orNewAddress') : t('theAddress')}
          </legend>
          <AddressFields required={saved.length === 0} />
        </fieldset>
        <button type="submit" className={cta('signal', 'lg')}>
          {t('deliverHere')}
        </button>
      </form>
      <p className="text-sm">
        <Link href="/account/addresses" className={TEXT_LINK}>
          {t('manageAddresses')}
        </Link>
      </p>
    </Panel>
  );
}

/** The address chosen, with a way to change it, and whom the order is bought for. */
function DeliveringTo({
  address,
  site,
  cart,
  locale,
}: {
  address: SavedAddress;
  /** P6: the business's site delivered to; `address` is then the business's, shown read-only. */
  site: ChosenSite | null;
  cart: CartView;
  locale: Locale;
}) {
  const t = serverT(ordersCheckout);
  return (
    <Panel id="deliver" title={t('deliveringTo')}>
      <p className="text-sm break-words text-ink">
        {site ? <strong>{site.name}: </strong> : null}
        {address.line1}, {address.city} {address.pincode}{' '}
        <Link href="/account/checkout" className={TEXT_LINK}>
          {t('change')}
        </Link>
      </p>
      {site ? <Muted>{t('siteNote')}</Muted> : null}
      {cart.buyer ? (
        <p className="text-sm break-words text-ink">
          {t.rich(cart.buyer.gstin ? 'buyingForGstin' : 'buyingFor', {
            name: cart.buyer.legalName,
            gstin: cart.buyer.gstin,
            b: (chunks) => <strong>{chunks}</strong>,
            link: (chunks) => (
              <Link href="/cart" className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </p>
      ) : null}
      {cart.buyerNotice ? (
        <Notice tone="danger">
          {buyerNoticeText(cart.buyerNotice, locale)}{' '}
          <Link href="/cart" className={TEXT_LINK}>
            {t('chooseInCart')}
          </Link>
        </Notice>
      ) : null}
    </Panel>
  );
}

/** What the payment holds, line by line (CP7), then what the customer pays. */
function PayLines({
  totals,
  cart,
  brand,
  discounted,
}: {
  totals: NonNullable<CartView['totals']>;
  cart: CartView;
  brand: BrandConfig;
  discounted: boolean;
}) {
  const t = serverT(ordersCheckout);
  return (
    <Breakdown slot="checkout-money" className="max-w-md">
      <div>
        <dt>{t('goodsBeforeGst')}</dt>
        <dd>{rupees(totals.taxablePaise)}</dd>
      </div>
      <div>
        <dt>{t('gstOnGoods')}</dt>
        <dd>{rupees(totals.gstPaise)}</dd>
      </div>
      {totals.levyPaise && totals.levyPaise !== '0' ? (
        // CP7 (consumer-protection-2026.md): a levy besides GST is its own line.
        <div>
          <dt>{t('leviesOnGoods')}</dt>
          <dd>{rupees(totals.levyPaise)}</dd>
        </div>
      ) : null}
      <div>
        <dt>{t('deliveryWithGst')}</dt>
        <dd>{rupees(BigInt(totals.freightPaise) + BigInt(totals.freightGstPaise))}</dd>
      </div>
      {discounted ? (
        <div>
          <dt>{t('total')}</dt>
          <dd>{rupees(totals.totalPaise)}</dd>
        </div>
      ) : null}
      <DiscountRows promotions={cart.promotions} discountPaise={cart.discountPaise} />
      {BigInt(cart.installationPaise) > 0n ? (
        // CP7: the installation's work and its platform fee, each its own line.
        <>
          <div>
            <dt>{t('installationWithGst')}</dt>
            <dd>{rupees(cart.installationWorkPaise ?? cart.installationPaise)}</dd>
          </div>
          {cart.installationFeePaise && cart.installationFeePaise !== '0' ? (
            <div>
              <dt>{t('installationFee', { brand: brand.names.product })}</dt>
              <dd>{rupees(cart.installationFeePaise)}</dd>
            </div>
          ) : null}
        </>
      ) : null}
      <div data-total="">
        <dt>{discounted ? t('youPay') : t('toPay')}</dt>
        <dd>{rupees(cart.payPaise ?? totals.totalPaise)}</dd>
      </div>
    </Breakdown>
  );
}

/**
 * How to pay: now, a no-cost EMI, the business's trade credit line (financing.md §4), a bank
 * transfer into an account for this order alone (material-bank-transfer.md T2, TD-13), or a
 * deposit now and each seller's balance later (partial-payments.md D1, TD-16): one of them.
 */
function PayChoices({
  amount,
  noCost,
  credit,
  transfer,
  deposit,
  supplierCredit,
  brand,
  locale,
}: {
  amount: string;
  noCost: readonly EmiPlan[];
  credit: ReturnType<typeof creditChoice>;
  transfer: TransferOffer | null;
  deposit: CartDepositView | null;
  supplierCredit: OfferedCredit | null;
  brand: BrandConfig;
  locale: Locale;
}) {
  const t = serverT(ordersCheckout);
  const tt = serverT(ordersCheckoutTransfer);
  return (
    <fieldset className={cn(FIELDSET, 'w-full')}>
      <legend className={LEGEND}>{t('howYouPay')}</legend>
      <label className={CHOICE}>
        <input className={CHECK_BOX} type="radio" name="emi" value="" defaultChecked />
        <span>{t('payNow', { amount: rupees(amount) })}</span>
      </label>
      {noCost.map((p) => (
        <label key={`${p.issuer}|${p.tenureMonths}`} className={CHOICE}>
          <input className={CHECK_BOX} type="radio" name="emi" value={noCostChoice(p) ?? ''} />
          <span className="min-w-0 break-words">
            {t('noCostEmi', {
              issuer: p.issuerName,
              plan: planText(p, brand.names.product, locale),
            })}
          </span>
        </label>
      ))}
      {credit?.kind === 'offer' ? (
        <label className={CHOICE}>
          <input className={CHECK_BOX} type="radio" name="emi" value={TRADE_CREDIT_CHOICE} />
          <span className="min-w-0 break-words">
            {t('tradeCredit', {
              lender: credit.lender,
              amount: rupees(credit.availablePaise),
            })}
          </span>
        </label>
      ) : null}
      {transfer ? (
        <label className={CHOICE}>
          <input className={CHECK_BOX} type="radio" name="emi" value={TRANSFER_CHOICE} />
          <span className="min-w-0 break-words">
            {tt('choice', { amount: rupees(amount), hours: transfer.hours })}
            <br />
            <span className={HINT}>{tt('choiceHint')}</span>
          </span>
        </label>
      ) : null}
      {supplierCredit ? (
        // supplier-credit.md D4 (TD-17): the cart's one supplier's own credit.
        <SupplierCreditRadio
          offer={supplierCredit.offer}
          supplier={supplierCredit.supplier}
          brand={brand.names.product}
          inputClass={CHECK_BOX}
          choiceClass={CHOICE}
        />
      ) : null}
      {deposit ? (
        <label className={CHOICE}>
          <input className={CHECK_BOX} type="radio" name="emi" value={DEPOSIT_CHOICE} />
          <span className="min-w-0 break-words">
            {t('depositChoice', { percent: percentOf(deposit.percentBps) })}
            <br />
            <span className={HINT}>
              {t('depositHint', { min: rupees(deposit.minOrderPaise) })}{' '}
              {t(DUE_RULE_KEYS[deposit.balanceDue], { days: deposit.balanceDays })}
            </span>
          </span>
        </label>
      ) : null}
    </fieldset>
  );
}

/** Who takes the goods, a note, the client and project labels, how to pay, and Pay. */
function PlaceOrderForm({
  address,
  site,
  amount,
  pickup,
  sharedTrip,
  picks,
  noCost,
  credit,
  transfer,
  deposit,
  supplierCredit,
  offers,
  brand,
  locale,
}: {
  address: SavedAddress;
  site: ChosenSite | null;
  /** What the customer pays, as the button and the hold say it. */
  amount: string;
  pickup: readonly string[];
  /** buyer-transport.md T11: each part's way with the total the page showed for it. */
  picks: readonly string[];
  /** shared-transport.md S3: the shared trip's freight the cart was priced with, if chosen. */
  sharedTrip: string | null;
  noCost: readonly EmiPlan[];
  credit: ReturnType<typeof creditChoice>;
  transfer: TransferOffer | null;
  /** TD-16: the deposit on offer for this cart, with its terms. */
  deposit: CartDepositView | null;
  /** TD-17: the supplier's own credit, when it pays for this cart. */
  supplierCredit: OfferedCredit | null;
  /** The banks' offers on the order, by title. */
  offers: readonly string[];
  brand: BrandConfig;
  locale: Locale;
}) {
  const t = serverT(ordersCheckout);
  const choices =
    noCost.length > 0 ||
    credit?.kind === 'offer' ||
    transfer !== null ||
    deposit !== null ||
    supplierCredit !== null;
  return (
    <form action={placeOrder} className="flex flex-col items-start gap-5">
      {site ? (
        // P6: the order names the site and its business; core-api reads the address itself.
        <>
          <input type="hidden" name="site" value={site.id} />
          <input type="hidden" name="org" value={site.orgId} />
        </>
      ) : (
        <input type="hidden" name="address" value={address.id} />
      )}
      <input type="hidden" name="attempt" value={randomUUID()} />
      <input type="hidden" name="expectedPay" value={amount} />
      {pickup.map((id) => (
        <input key={id} type="hidden" name="pickup" value={id} />
      ))}
      {sharedTrip ? <input type="hidden" name="sharedTrip" value={sharedTrip} /> : null}
      {supplierCredit?.offer.overLimitId ? (
        // D7: the supplier's approval of this order above the limit, used only on credit.
        <input type="hidden" name="overLimitId" value={supplierCredit.offer.overLimitId} />
      ) : null}
      {picks.map((pick) => (
        <input key={pick} type="hidden" name="transportPick" value={pick} />
      ))}
      <div className="grid w-full grid-cols-1 gap-4 sm:grid-cols-3">
        <label className={FIELD}>
          <span>{t('whoTakes')}</span>
          <input
            className={CONTROL}
            name="contactName"
            autoComplete="name"
            maxLength={100}
            defaultValue={address.contactName ?? ''}
            required
          />
        </label>
        <label className={FIELD}>
          <span>{t('theirMobile')}</span>
          <input
            className={CONTROL}
            name="contactPhone"
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            maxLength={14}
            defaultValue={nationalMobile(address.contactPhone)}
            required
          />
        </label>
        <label className={FIELD}>
          <span>{t('floorLift')}</span>
          <input
            className={CONTROL}
            name="floor"
            maxLength={100}
            defaultValue={address.floorNote ?? ''}
          />
        </label>
      </div>
      <label className={cn(FIELD, 'w-full')}>
        <span>{t('noteLabel')}</span>
        <textarea
          className={CONTROL}
          name="note"
          rows={2}
          maxLength={500}
          placeholder={t('notePlaceholder')}
        />
      </label>
      <div className="grid w-full grid-cols-1 gap-4 sm:grid-cols-2">
        <label className={FIELD}>
          <span>{t('forClient')}</span>
          <input className={CONTROL} name="clientLabel" maxLength={LABEL_MAX} autoComplete="off" />
        </label>
        <label className={FIELD}>
          <span>{t('forProject')}</span>
          <input className={CONTROL} name="projectLabel" maxLength={LABEL_MAX} autoComplete="off" />
        </label>
      </div>
      {choices ? (
        <PayChoices
          amount={amount}
          noCost={noCost}
          credit={credit}
          transfer={transfer}
          deposit={deposit}
          supplierCredit={supplierCredit}
          brand={brand}
          locale={locale}
        />
      ) : null}
      {credit?.kind === 'short' ? (
        <p className={HINT}>{t('creditShort', { amount: rupees(credit.availablePaise) })}</p>
      ) : null}
      {offers.length > 0 ? (
        <p className={HINT}>{t('bankOffers', { offers: offers.join('; ') })}</p>
      ) : null}
      <p className={HINT}>{t('holdHint')}</p>
      <button type="submit" className={cta('signal', 'lg')}>
        {choices ? t('placeAndPay') : t('pay', { amount: rupees(amount) })}
      </button>
    </form>
  );
}

/** The cart's parts for this address, the pickup choice, then the payment and its form. */
function PayStep({
  cart,
  address,
  site,
  pickup,
  shared,
  emi,
  credit,
  transfer,
  deposit,
  supplierCredit,
  brand,
  locale,
}: {
  cart: CartView;
  address: SavedAddress;
  site: ChosenSite | null;
  pickup: readonly string[];
  /** shared-transport.md S3: the shared vehicle was ticked. */
  shared: boolean;
  emi: EmiOptions;
  credit: ReturnType<typeof creditChoice>;
  transfer: TransferOffer | null;
  deposit: CartDepositView | null;
  /** TD-17: the cart's one supplier's credit, as the page offers it. */
  supplierCredit: { offer: CreditOffer; supplier: string } | null;
  brand: BrandConfig;
  locale: Locale;
}) {
  const t = serverT(ordersCheckout);
  const offered: OfferedCredit | null =
    supplierCredit?.offer.kind === 'offer'
      ? { offer: supplierCredit.offer, supplier: supplierCredit.supplier }
      : null;
  // R2-03: what the cart's promotions take off, and the coupon if it takes nothing off.
  const discounted = BigInt(cart.discountPaise) > 0n;
  const coupon: CouponState = couponState(cart, locale);
  // buyer-transport.md T10, T11: the way each carded part is priced with, and what it costs.
  const ways = cart.consignments.flatMap((c) => {
    const token = chosenToken(c);
    return token ? [token] : [];
  });
  const picks = cart.consignments.flatMap((c) => {
    const pick = c.transport ? pickToken(c, c.transport) : null;
    return pick ? [pick] : [];
  });
  const toCart = (chunks: ReactNode) => (
    <Link href="/cart" className={TEXT_LINK}>
      {chunks}
    </Link>
  );
  return (
    <>
      <DeliveringTo address={address} site={site} cart={cart} locale={locale} />
      <CartGroups groups={groupsOf(cart, locale)} brand={brand} />
      <TransportChoice
        cart={cart}
        addressId={address.id}
        site={site}
        pickup={pickup}
        shared={shared}
        ways={ways}
        locale={locale}
      />
      <PickupChoice
        cart={cart}
        addressId={address.id}
        site={site}
        chosen={pickup}
        shared={shared}
        ways={ways}
      />
      <SharedTripChoice
        cart={cart}
        addressId={address.id}
        site={site}
        pickup={pickup}
        chosen={shared}
        ways={ways}
        locale={locale}
      />
      {supplierCredit && cart.buyer ? (
        <SupplierCreditPanel
          offer={supplierCredit.offer}
          supplier={supplierCredit.supplier}
          business={cart.buyer.legalName}
          orgId={cart.buyer.orgId}
          place={site ? { site: site.id } : { address: address.id }}
          brand={brand.names.product}
        />
      ) : null}
      <Panel id="pay" title={t('contactPayTitle')} tone="raised">
        {cart.totals ? (
          <PayLines totals={cart.totals} cart={cart} brand={brand} discounted={discounted} />
        ) : null}
        {discounted ? <Muted>{t('discountNote', { brand: brand.names.product })}</Muted> : null}
        {coupon.kind === 'refused' || coupon.kind === 'waiting' ? (
          <Muted>
            {t.rich('couponNothing', { code: coupon.code, reason: coupon.reason, link: toCart })}
          </Muted>
        ) : null}
        {canPay(cart) && cart.totals && !cart.buyerNotice ? (
          <PlaceOrderForm
            address={address}
            site={site}
            amount={cart.payPaise ?? cart.totals.totalPaise}
            pickup={pickup}
            sharedTrip={
              cart.sharedTrip?.status === 'applied' ? cart.sharedTrip.tripFreightPaise : null
            }
            picks={picks}
            noCost={emi.plans.filter((p) => p.noCost)}
            credit={credit}
            transfer={transfer}
            deposit={deposit}
            supplierCredit={offered}
            offers={emi.offers.map((o) => o.title)}
            brand={brand}
            locale={locale}
          />
        ) : (
          <Notice tone="danger">
            {t.rich(
              cart.lines.some(installationBlocks) ? 'blockedInstallation' : 'blockedDelivery',
              { link: toCart },
            )}
          </Notice>
        )}
      </Panel>
    </>
  );
}

export default async function CheckoutPage({ searchParams }: { searchParams: Search }) {
  const [locale, t] = await Promise.all([getLocale(), getT(ordersCheckout)]);
  const brand = await runtimeBrand();
  const query = await searchParams;
  const addressId = query.address && ADR.test(query.address) ? query.address : null;
  // P6: a site of the business the cart is bought for, never with an address.
  const siteId = addressId ? null : siteParam(query.site);
  const self = addressId
    ? `/account/checkout?address=${addressId}`
    : siteId
      ? checkoutSiteHref(siteId)
      : '/account/checkout';
  const customer = await requireCustomer(self);
  const priced = addressId !== null || siteId !== null;
  const asked = priced ? pickupIds(query.pickup) : [];
  // shared-transport.md S3: core-api prices with the shared trip only while it is on offer.
  const shared = priced && sharedChosen(query.shared);
  // buyer-transport.md T10: core-api prices each carded part with the way chosen while on offer.
  const ways = priced ? transportChoices(query.transport) : [];
  const [cart, addresses, open, emi, cartCredit, cartTransfer, cartDeposit] = await Promise.all([
    // core-api prices only the locations its cart offers; any other asked is ignored there.
    myCart(customer.token, addressId ?? undefined, asked, siteId ?? undefined, shared, ways),
    // A failed read is told apart below: never shown as "no saved addresses".
    identity(customer.token)
      .GET('/v1/me/addresses')
      .catch(() => null),
    coreApi(customer.token).GET('/v1/checkouts'),
    // financing.md §4: the no-cost EMI plans for this order, priced for this address.
    priced
      ? myCartEmiOptions(
          customer.token,
          addressId ?? undefined,
          asked,
          siteId ?? undefined,
          shared,
          ways,
        )
      : Promise.resolve(NO_EMI),
    // trade-credit.md §5: whether the business's lender can pay this order from its line.
    priced
      ? coreApi(customer.token)
          .GET('/v1/cart/trade-credit')
          .then((res) => res.data ?? null)
          .catch(() => null)
      : Promise.resolve(null),
    // material-bank-transfer.md T2 (TD-13): whether this cart may be paid by bank transfer.
    priced
      ? coreApi(customer.token)
          .GET('/v1/cart/bank-transfer')
          .then((res) => res.data ?? null)
          .catch(() => null)
      : Promise.resolve(null),
    // partial-payments.md D1 (TD-16): whether this cart may be placed with a deposit.
    priced
      ? coreApi(customer.token)
          .GET('/v1/cart/deposit')
          .then((res) => res.data ?? null)
          .catch(() => null)
      : Promise.resolve(null),
  ]);
  const credit = cart ? creditChoice(cartCredit, cart.payPaise ?? cart.totals?.totalPaise) : null;
  const supplierCredit =
    priced && cart?.buyer
      ? await supplierCreditOf(customer.token, cart, cart.buyer.orgId, locale)
      : null;
  const transfer: TransferOffer | null =
    cart && cartTransfer && offerTransfer(cartTransfer, cart.payPaise ?? cart.totals?.totalPaise)
      ? { hours: cartTransfer.windowHours }
      : null;
  const deposit = offerDeposit(cartDeposit) ? cartDeposit : null;
  // Only the locations the cart offers go on to the order: a stale one would be refused there.
  const offered = new Set(cart ? pickupGroups(cart).map((g) => g.consignment.locationId) : []);
  const pickup = asked.filter((id) => offered.has(id));
  const now = Date.now();
  const waiting = (open.data?.checkouts ?? []).find(
    (c) =>
      c.status === 'pending_payment' && Date.parse(c.expiresAt) > now && CHECKOUT_ID.test(c.id),
  );
  if (cart && cart.lines.length === 0 && !waiting) redirect('/cart');
  const saved = addresses?.data?.addresses ?? [];
  // The saved addresses could not be read: said so where the address is chosen, since the list
  // would look empty and an address chosen before would silently be gone.
  const addressesUnavailable = !addresses?.data;
  // P6: the business's sites, for a member who places its purchases. A site core-api would not
  // price the cart for (not the business's, closed, without an address) is never shown as chosen.
  const business = cart?.buyer
    ? await businessSites(customer.token, cart.buyer.orgId, siteId !== null)
    : null;
  const found = siteId ? business?.sites.find((s) => s.id === siteId) : undefined;
  if (siteId && !found) redirect('/account/checkout?error=CONTEXT_INVALID');
  const site: ChosenSite | null =
    found && business ? { id: found.id, name: found.name, orgId: business.orgId } : null;
  const address: SavedAddress | undefined = found
    ? found.address
    : addressId
      ? saved.find((a) => a.id === addressId)
      : undefined;
  // A price that changed since the page was shown says the new amount, read from the cart below.
  const error =
    query.error === 'PRICE_CHANGED' && cart
      ? priceChangedText(cart.payPaise ?? cart.totals?.totalPaise ?? null, locale)
      : query.error
        ? errorText(query.error, locale)
        : undefined;
  const notice = cartNotice(query.cart, locale) ?? creditNoticeOf(query.credit, locale);
  const steps = [t('stepCart'), t('stepWhere'), t('stepPay')];
  /** The address chosen first: the default, else the first saved. */
  const preferred = (saved.find((a) => a.isDefault) ?? saved[0])?.id;

  return (
    <AccountPage>
      <AccountHead back={{ href: '/cart', label: t('cart') }} title={t('title')}>
        <BookingRail current={address ? 2 : 1} steps={steps} label={t('stepsLabel')} />
      </AccountHead>
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {waiting ? <WaitingPayment waiting={waiting} /> : null}
      {waiting ? null : !cart ? (
        <Notice tone="danger">{t('cartUnavailable')}</Notice>
      ) : !address ? (
        <>
          {addressesUnavailable ? (
            <Notice tone="danger" data-slot="addresses-unavailable">
              {t('addressesUnavailable')}
            </Notice>
          ) : null}
          <SiteStep
            saved={saved}
            preferred={preferred}
            wantsNew={query.step === 'new'}
            business={business?.name ?? null}
            sites={business?.sites ?? []}
          />
        </>
      ) : (
        <PayStep
          cart={cart}
          address={address}
          site={site}
          pickup={pickup}
          shared={shared}
          emi={emi}
          credit={credit}
          transfer={transfer}
          deposit={deposit}
          supplierCredit={supplierCredit}
          brand={brand}
          locale={locale}
        />
      )}
    </AccountPage>
  );
}
