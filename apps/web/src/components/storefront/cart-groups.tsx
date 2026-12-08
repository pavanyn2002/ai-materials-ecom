// The cart's lines, grouped by the seller who ships them (docs/design/storefront.md slice F): who
// sells each group (K3), each line with its price, quantity and problems in words, and the forms
// that change it; a line that cannot be bought here now offers its in-stock alternatives, each with
// a swap (alternatives.md A4). The same for a guest's cart (priced from the buy box) and the account's (priced
// by core-api), so the page only shapes the data. Samples sit in their own group, one of each,
// marked not returnable, with a remove only (samples.md §4). In the site's look (TF-UI-40): each
// group a white card, its lines one under the other; the `data-slot` names are the stable hooks
// (`cart-group`, `cart-group-title`, `cart-group-delivery`, `cart-group-commitment`, `cart-line`,
// `cart-line-title`, `cart-line-trade`, `cart-line-sample`, `cart-line-installation`).
import type { BrandConfig } from '@brand/config';
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import {
  addCartInstallation,
  removeCartInstallation,
  removeCartLine,
  removeCartSample,
  setCartLine,
} from '../../app/actions/cart';
import type { Locale } from '../../i18n/catalogue';
import { shopCart } from '../../i18n/messages/shop-cart';
import { requestLocale, serverHref, serverT } from '../../i18n/server';
import { rupees } from '../../lib/account/format';
import { quantityText } from '../../lib/account/materials';
import type { AlternativeCard } from '../../lib/storefront/alternatives';
import type { Image } from '../../lib/storefront/catalogue';
import { installationText, type CartInstallation } from '../../lib/storefront/installation';
import { productPath } from '../../lib/storefront/paths';
import { SellerCard, type SellerFacts } from '../account/seller-card';
import { CONTROL, cta, FIELD } from '../ds/styles';
import { SwapChoices } from './alternatives';
import { ProductImage } from './product-card';

export interface ShownLine {
  variantId: string;
  /** The product's page; null when it is no longer on the storefront. */
  slug: string | null;
  sku: string | null;
  offerId: string | null;
  title: string;
  detail: string | null;
  image: Image | null;
  unit: string | null;
  quantity: number;
  /** "₹1,180 a box", with GST; null without a price. */
  unitText: string | null;
  /**
   * Why the line is discounted (price-levels.md L4): "Trade price, 15% off" when the business
   * bought for has a tier (trade-accounts.md T4), or the seller's price level reached.
   */
  tradeText?: string | null;
  /** The seller's next price level by quantity and what it saves (price-levels.md L7). */
  nextLevelText?: string | null;
  totalPaise: bigint | null;
  problems: string[];
  /** For a line that cannot be bought here now: what can stand in for it, at its quantity. */
  alternatives?: readonly AlternativeCard[];
  /** A sample from the sample box (samples.md S2): one, never returnable. */
  sample?: boolean;
  /** Installation for the line, ticked or offered (installation.md §4); none when not offered. */
  installation?: CartInstallation | null;
}

export interface ShownGroup {
  key: string;
  /** A seller's samples, delivered free (samples.md S3). */
  sample?: boolean;
  sellerName: string | null;
  seller: SellerFacts | null;
  lines: ShownLine[];
  /** With an address: how and when it arrives, and its freight. */
  delivery?: string | null;
  /**
   * A business's purchase (purchasing.md P14): where this supplier's part ships from and what
   * the business commits to it, the goods, their GST and the delivery, before it is confirmed.
   */
  commitment?: string | null;
}

const unitWords = (unit: string | null, locale: Locale) =>
  unit ? quantityText(2, unit, locale).replace(/^2 /, '') : serverT(shopCart)('units');

/**
 * The line's installation: its work and platform fee, each with GST (consumer-protection-2026.md
 * CP7), and a tick, or why a ticked one cannot be had now.
 */
function Installation({
  line,
  installation,
  brandName,
}: {
  line: ShownLine;
  installation: CartInstallation;
  brandName: string;
}) {
  const t = serverT(shopCart);
  const chosen = installation.selected;
  return (
    <form
      action={chosen ? removeCartInstallation : addCartInstallation}
      data-slot="cart-line-installation"
      data-selected={chosen ? '' : undefined}
      data-problem={installation.unavailable ? '' : undefined}
      className={cn(
        'flex flex-col gap-3 rounded-xl border p-3 text-sm sm:flex-row sm:items-center sm:justify-between',
        installation.unavailable
          ? 'border-warning-border bg-warning-bg text-warning-fg'
          : chosen
            ? 'border-brand bg-brand-soft text-brand-ink'
            : 'border-border bg-surface-sunken text-ink',
      )}
    >
      <input type="hidden" name="variantId" value={line.variantId} />
      <p className="min-w-0 leading-relaxed">
        {installationText(installation, requestLocale(), brandName)}
      </p>
      <button
        type="submit"
        className={cn(cta('outline', 'md'), 'shrink-0')}
        aria-label={t(chosen ? 'removeInstallationFrom' : 'addInstallationTo', {
          title: line.title,
        })}
      >
        {chosen ? t('removeInstallation') : t('addInstallation')}
      </button>
    </form>
  );
}

/** The product's picture, name and variant: a link to its page while it is on sale. */
function Product({ line, index }: { line: ShownLine; index: number }) {
  const inner = (
    <>
      <span className="size-20 shrink-0 overflow-hidden rounded-xl border border-border bg-surface-sunken [&_img]:size-full [&_img]:object-cover">
        <ProductImage
          image={line.image}
          alt=""
          sizes="5rem"
          fallbackIndex={index}
          locale={requestLocale()}
        />
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span data-slot="cart-line-title" className="font-semibold break-words text-ink">
          {line.title}
        </span>
        {line.detail ? (
          <span className="text-sm break-words text-ink-muted">{line.detail}</span>
        ) : null}
      </span>
    </>
  );
  if (!line.slug) return <div className="flex min-w-0 flex-1 items-start gap-4">{inner}</div>;
  return (
    <Link
      href={serverHref(productPath(line.slug, { sku: line.sku }))}
      className="flex min-w-0 flex-1 items-start gap-4 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-focus-ring [&:hover_[data-slot=cart-line-title]]:text-brand-ink [&:hover_[data-slot=cart-line-title]]:underline"
    >
      {inner}
    </Link>
  );
}

/** The line's quantity and its update; a sample has none. */
function Quantity({ line, slug }: { line: ShownLine; slug: string }) {
  const t = serverT(shopCart);
  return (
    <form action={setCartLine} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="productSlug" value={slug} />
      <input type="hidden" name="variantId" value={line.variantId} />
      {line.offerId ? <input type="hidden" name="offerId" value={line.offerId} /> : null}
      <label className={cn(FIELD, 'w-40')}>
        <span>
          {t.rich('quantityOf', {
            unit: unitWords(line.unit, requestLocale()),
            title: line.title,
            hidden: (chunks) => <span className="sr-only">{chunks}</span>,
          })}
        </span>
        <input
          className={CONTROL}
          name="quantity"
          type="number"
          inputMode="numeric"
          min={1}
          max={100_000}
          defaultValue={line.quantity}
        />
      </label>
      <button type="submit" className={cta('outline', 'md')}>
        {t('update')}
      </button>
    </form>
  );
}

function Line({ line, index, brandName }: { line: ShownLine; index: number; brandName: string }) {
  const t = serverT(shopCart);
  return (
    <li
      data-slot="cart-line"
      data-problem={line.problems.length > 0 ? '' : undefined}
      className="flex min-w-0 flex-col gap-4 py-5 first:pt-0 last:pb-0"
    >
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <Product line={line} index={index} />
        {/* The prices may hold whole sentences (the next level, the trade price): they wrap in at
            most 45% of the row, so the product keeps the rest and its name stays readable. */}
        <div className="flex min-w-0 flex-col gap-0.5 text-sm sm:max-w-[45%] sm:items-end sm:text-right">
          {line.unitText ? <p className="text-ink-muted">{line.unitText}</p> : null}
          {line.tradeText ? (
            <p data-slot="cart-line-trade" className="font-medium text-success-fg">
              {line.tradeText}
            </p>
          ) : null}
          {line.nextLevelText ? (
            <p data-slot="cart-line-next-level" className="text-ink-muted">
              {line.nextLevelText}
            </p>
          ) : null}
          <p className="text-base font-semibold whitespace-nowrap text-ink tabular-nums">
            {line.totalPaise === null ? t('noPrice') : rupees(line.totalPaise)}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {line.sample ? (
          <p data-slot="cart-line-sample" className="self-center text-sm text-ink-muted">
            {t('oneSample')}
          </p>
        ) : null}
        {line.slug && !line.sample ? <Quantity line={line} slug={line.slug} /> : null}
        <form action={line.sample ? removeCartSample : removeCartLine}>
          <input type="hidden" name="variantId" value={line.variantId} />
          <button
            type="submit"
            className={cta('ghost', 'md')}
            aria-label={t('removeTitle', { title: line.title })}
          >
            {t('remove')}
          </button>
        </form>
      </div>
      {line.problems.map((p) => (
        <p
          key={p}
          className="rounded-xl border border-danger-border bg-danger-bg px-3 py-2 text-sm text-danger-fg"
        >
          {p}
        </p>
      ))}
      {line.installation ? (
        <Installation line={line} installation={line.installation} brandName={brandName} />
      ) : null}
      {line.alternatives ? <SwapChoices line={line} cards={line.alternatives} /> : null}
    </li>
  );
}

export function CartGroups({
  groups,
  brand,
}: {
  groups: readonly ShownGroup[];
  /** The brand in force (R2-75), for each seller's customer-care line. */
  brand: BrandConfig;
}) {
  const t = serverT(shopCart);
  let index = 0;
  return (
    <div data-ds className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      {groups.map((group) => (
        <section
          key={group.key}
          data-slot="cart-group"
          aria-labelledby={`seller-${group.key}`}
          className="flex min-w-0 flex-col gap-4 rounded-container border border-border bg-surface p-5 sm:p-6"
        >
          <h2
            id={`seller-${group.key}`}
            data-slot="cart-group-title"
            className="font-heading text-lg leading-snug font-semibold break-words text-ink sm:text-xl"
          >
            {group.sellerName
              ? t(group.sample ? 'samplesFrom' : 'from', { seller: group.sellerName })
              : t('notSoldHere')}
          </h2>
          {group.seller ? <SellerCard seller={group.seller} brand={brand} /> : null}
          {group.delivery ? (
            <p
              data-slot="cart-group-delivery"
              className="rounded-xl bg-surface-sunken px-3 py-2 text-sm text-ink"
            >
              {group.delivery}
            </p>
          ) : null}
          {group.commitment ? (
            <p data-slot="cart-group-commitment" className="text-sm break-words text-ink-muted">
              {group.commitment}
            </p>
          ) : null}
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {group.lines.map((line) => (
              <Line
                key={`${line.sample ? 'sample' : 'line'}-${line.variantId}`}
                line={line}
                index={index++}
                brandName={brand.names.product}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
