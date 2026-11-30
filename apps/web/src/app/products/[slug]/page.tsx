// The product page (docs/design/storefront.md §4, §9 Q5): the material first (the gallery, LCP),
// then the buy box (the price with GST against the MRP, who sells it, when it reaches the visitor's
// PIN code), the calculator, the specs and the declarations the law asks for (SF3). When it cannot
// be bought there in that quantity, or arrives in more than a week, in-stock alternatives follow
// the buy box (alternatives.md §1, Q2). A seller's sample of the variant can be ordered below it
// (samples.md §4). Below the top, "See it in a room" opens the visualiser, fetched only on the click
// (room-visualiser.md V7). Frequently bought together and complete the look stream in last, below the
// details, so they never hold the page (recommendations.md §1, §7). Under the buy box, the lowest
// EMI and the no-cost lengths open to every plan and the bank offers (financing.md §5). In
// the site's look (TF-UI-40): the gallery beside the title and the buy box from `lg`, the details
// in white panels below; each part is its own `data-ds` root.
import { ogLocale } from '@platform/contracts/locales';
import type { Metadata } from 'next';
import Link from 'next/link';
import { libAccountPriceWatch } from '../../../i18n/messages/lib-account-price-watch';
import { notFound, permanentRedirect } from 'next/navigation';
import { cache, Suspense } from 'react';
import { Alternatives } from '../../../components/storefront/alternatives';
import { BuyBox, placeError as placeErrorText } from '../../../components/storefront/buy-box';
import { AddToCart } from '../../../components/storefront/add-to-cart';
import { Calculator } from '../../../components/storefront/calculator';
import { EmiTeaser } from '../../../components/storefront/emi-options';
import { OrderSample } from '../../../components/storefront/order-sample';
import { siteCities } from '../../../lib/cities';
import { RecommendationRails } from '../../../components/storefront/recommendations';
import { CompareButton } from '../../../components/storefront/compare-button';
import {
  Declarations,
  Gallery,
  SpecList,
  VariantPicker,
} from '../../../components/storefront/product-parts';
import { PANEL, PANEL_TITLE } from '../../../components/storefront/shop-ds';
import { SaveToBoard } from '../../../components/storefront/save-to-board';
import { SHOP_CRUMB, ShopFrame } from '../../../components/storefront/shop-frame';
import { VisualiserLauncher } from '../../../components/storefront/visualiser-launcher';
import { shopProduct } from '../../../i18n/messages/shop-product';
import { getLocale, getT, pageAlternates, serverHref, serverT } from '../../../i18n/server';
import { rupees } from '../../../lib/account/format';
import { siteUrl } from '../../../lib/content';
import { param, type Search } from '../../../lib/site';
import { alternativeCards, wantsAlternatives } from '../../../lib/storefront/alternatives';
import { viewed } from '../../../lib/storefront/analytics';
import { offerViews, quantityFrom } from '../../../lib/storefront/buy-box';
import { calculatorFor, calculatorState, inputsFrom } from '../../../lib/storefront/calculators';
import {
  chosenVariant,
  declarationRows,
  specRows,
  variantLabel,
} from '../../../lib/storefront/catalogue';
import { leafOf } from '../../../lib/storefront/compare';
import {
  alternativesOf,
  emiOptions,
  myBoards,
  myCart,
  offersFor,
  product,
  productRedirect,
  promiseFor,
  samplesOf,
  sessionCookie,
  storefrontSettings,
  visitorPlace,
  visualiserRooms,
  visualiserTextures,
} from '../../../lib/storefront/data';
import { sampleBox } from '../../../lib/storefront/samples';
import { categoryPath, productPath } from '../../../lib/storefront/paths';
import { promiseText } from '../../../lib/storefront/place';
import { report } from '../../../lib/storefront/report';
import { backFromAction, viewSignal } from '../../../lib/storefront/signals';
import { productLd } from '../../../lib/storefront/structured-data';
import { track } from '../../../lib/storefront/track';
import { runtimeBrand } from '../../../lib/brand';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Search> };

const load = cache(async (slug: string) => {
  const found = await product(slug);
  if (!found) {
    // buyer-extras.md DL14 (FG-13): a duplicate merged into another product moves for good.
    const moved = await productRedirect(slug);
    if (moved) permanentRedirect(productPath(moved));
    notFound();
  }
  if (found.variants.length === 0) notFound();
  return found;
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [brand, locale, t] = await Promise.all([runtimeBrand(), getLocale(), getT(shopProduct)]);
  const { slug } = await params;
  const p = await load(slug);
  const image = p.images[0];
  const alternates = await pageAlternates(`/products/${slug}`);
  return {
    title: p.brand ? t('metaTitleBy', { title: p.title, brand: p.brand }) : p.title,
    description: (p.description || t('metaDescription', { title: p.title })).slice(0, 160),
    alternates,
    openGraph: {
      title: p.title,
      url: alternates.canonical,
      siteName: brand.names.product,
      locale: ogLocale(locale),
      type: 'website',
      ...(image ? { images: [image.medium ?? image.url] } : {}),
    },
  };
}

export default async function ProductPage({ params, searchParams }: Props) {
  const [locale, t] = await Promise.all([getLocale(), getT(shopProduct)]);
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const p = await load(slug);
  const variant = chosenVariant(p, param(query, 'sku'), param(query, 'variant'))!;
  const quantity = quantityFrom(param(query, 'quantity'));
  const path = productPath(slug, { sku: variant.sku, quantity });
  const [{ place, cities }, token] = await Promise.all([visitorPlace(), sessionCookie()]);
  const [box, boards, samples, cart, settings, rooms, looks] = await Promise.all([
    offersFor(variant.id, place, quantity),
    token ? myBoards(token).catch(() => null) : Promise.resolve(null),
    samplesOf(variant.id, place),
    token ? myCart(token) : Promise.resolve(null),
    storefrontSettings(),
    // The visualiser's facts only (room-visualiser.md V7): a few hundred bytes, cached a minute.
    visualiserRooms(),
    visualiserTextures([slug]),
  ]);
  const boardChoices = token
    ? (boards ?? []).map((b) => ({ id: b.id, name: b.name, itemCount: b.itemCount }))
    : null;
  // The account's sample box, so a full one disables the button (samples.md S2).
  const samplesHeld = cart ? sampleBox(cart.samples.count, locale, cart.samples.max) : null;
  const sampleInBox = Boolean(cart?.lines.some((l) => l.sample && l.variantId === variant.id));
  const views = box ? offerViews(box, variant.mrpPaise) : null;
  const winner = views?.[0];
  // financing.md §5: EMI on the quantity's price with GST (indicative; the cart decides).
  const emi = await emiOptions(winner?.line?.totalPaise ?? winner?.unitWithGstPaise ?? null);
  const brand = await runtimeBrand();
  const alternatives = wantsAlternatives(views)
    ? alternativeCards(
        await alternativesOf(variant.id, place, quantity),
        quantity,
        place.pincode,
        locale,
      )
    : [];
  const promise =
    place.pincode && winner
      ? promiseText(
          await promiseFor(place.pincode, {
            sellerOrgId: winner.sellerOrgId,
            variantId: variant.id,
            quantity,
          }),
          place.pincode,
          locale,
        )
      : null;
  const kind = calculatorFor(p);
  const calculator = kind
    ? calculatorState(
        kind,
        p,
        variant,
        inputsFrom((name) => param(query, name)),
        locale,
      )
    : null;
  const name = p.variants.length > 1 ? variantLabel(p, variant, locale) : null;
  const leaf = leafOf(p);
  const crumbs = [
    SHOP_CRUMB,
    ...p.path.map((c) => ({ name: c.name, path: categoryPath(c.slug) })),
    { name: p.title, path: `/products/${slug}` },
  ];
  await track(viewed({ productId: p.id, category: leaf, hasOffer: Boolean(winner) }));
  // Sellers' counts: the view, the offer shown first and offers short of stock in the city (A3).
  // Not again when its own form brings the visitor back with a notice (A3).
  if (!backFromAction((name) => param(query, name))) {
    await report(
      viewSignal({
        variantId: variant.id,
        quantity,
        city: place.city,
        shownOfferId: winner?.offerId ?? null,
      }),
    );
  }
  const placeError = placeErrorText(param(query, 'place'), locale);

  return (
    <ShopFrame
      siteUrl={siteUrl()}
      crumbs={crumbs}
      structuredData={[
        productLd(siteUrl(), {
          product: p,
          variant,
          path: `/products/${slug}`,
          variantName: name,
          offers: views ?? [],
        }),
      ]}
    >
      <div className="flex min-w-0 flex-col gap-10 sm:gap-14">
        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-10">
          <Gallery images={p.images} title={p.title} />
          <div className="flex min-w-0 flex-col gap-5">
            <header data-ds className="flex min-w-0 flex-col gap-2">
              <p className="text-sm font-semibold text-signal-ink">
                {[p.brand, p.path.at(-1)?.name].filter(Boolean).join(' · ')}
              </p>
              <h1 className="font-heading text-3xl leading-tight font-bold tracking-tight text-balance [overflow-wrap:anywhere] text-ink sm:text-4xl">
                {p.title}
              </h1>
              <p className="text-sm [overflow-wrap:anywhere] text-ink-muted">
                {name ? `${name} · ` : ''}
                {t('sku', { sku: variant.sku })}
              </p>
            </header>
            <VariantPicker product={p} chosen={variant} />
            <BuyBox
              brand={brand}
              path={path}
              sku={variant.sku}
              place={place}
              cities={cities}
              quantity={quantity}
              views={views}
              promise={promise}
              placeError={placeError}
              buy={
                // An offer without a GST rate has no price (SF1), so it cannot be bought online.
                winner && winner.gstRateBps !== null ? (
                  <AddToCart
                    productSlug={slug}
                    variantId={variant.id}
                    offerId={winner.offerId}
                    quantity={quantity}
                    unit={winner.unit}
                    returnTo={path}
                    notice={param(query, 'cart')}
                  />
                ) : undefined
              }
            />
            <EmiTeaser options={emi} brandName={brand.names.product} />
            <OrderSample
              variantId={variant.id}
              sample={samples.samples[0]}
              city={place.city}
              box={samplesHeld}
              inBox={sampleInBox}
              returnTo={path}
              notice={param(query, 'sample')}
              max={samplesHeld?.max ?? settings.samplesPerOrder}
              nextDayCities={(await siteCities()).nextDaySamples}
            />
            <Alternatives
              cards={alternatives}
              where={place.pincode ? `${place.pincode}, ${place.city}` : place.city}
            />
            <div className="flex min-w-0 flex-col gap-4 border-t border-border pt-5">
              {leaf ? <CompareButton item={{ slug, sku: variant.sku }} category={leaf} /> : null}
              <SaveToBoard
                productId={p.id}
                productSlug={slug}
                sku={p.variants.length > 1 ? variant.sku : null}
                returnTo={path}
                boards={boardChoices}
                notice={param(query, 'board')}
              />
              <p data-ds>
                <Link
                  href={serverHref(`/products/${slug}/spec?sku=${variant.sku}`)}
                  className="inline-flex min-h-10 items-center gap-1 rounded-sm text-sm font-semibold text-brand-ink underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-focus-ring"
                >
                  {t('specSheetLink')}
                </Link>
              </p>
              {/* TP-07 (price-watch.md §7): the weekly price paid here, and a watch on it. */}
              <p data-ds>
                <Link
                  href={serverHref(
                    `/account/price-watch?${new URLSearchParams({ variant: variant.id, city: place.city }).toString()}`,
                  )}
                  className="inline-flex min-h-10 items-center gap-1 rounded-sm text-sm font-semibold text-brand-ink underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-focus-ring"
                >
                  {serverT(libAccountPriceWatch)('watchTitle')}
                </Link>
              </p>
            </div>
          </div>
        </div>

        <VisualiserLauncher
          scenes={rooms}
          products={looks}
          current={slug}
          asked={{ [slug]: variant.sku }}
          boards={boardChoices}
          returnTo={path}
        />
        <div data-ds className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          {kind && calculator ? (
            <Calculator
              kind={kind}
              title={p.title}
              slug={slug}
              sku={variant.sku}
              inputs={inputsFrom((n) => param(query, n))}
              state={calculator}
              offerUnit={winner?.unit ?? null}
            />
          ) : null}
          <section className={PANEL} aria-labelledby="specs-title">
            <h2 id="specs-title" className={PANEL_TITLE}>
              {t('specifications')}
            </h2>
            {p.description ? (
              <p className="text-sm leading-relaxed whitespace-pre-line text-ink">
                {p.description}
              </p>
            ) : null}
            <SpecList rows={specRows(p, variant, locale)} label={t('specifications')} />
          </section>
          <Declarations
            product={p}
            rows={declarationRows(p, variant, (paise) => rupees(paise), locale)}
          />
        </div>
        <Suspense fallback={null}>
          <RecommendationRails productIds={[p.id]} kinds={['together', 'look']} />
        </Suspense>
      </div>
    </ShopFrame>
  );
}
