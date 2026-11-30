// A dealer's upstream catalogue (docs/design/supply-chain.md S9): for a business of theirs that a
// brand authorised as a dealer, the goods of the distributors authorised where it is, at its tier's
// price. Ordering puts the line in the cart bought for the business; the cart and checkout check
// the brand's terms again on the server (S5), and the invoice carries both GSTINs. In the site's
// look (TF-UI-40).
import { Badge, cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  AccountHead,
  AccountPage,
  INLINE_LINK,
  Muted,
  Notice,
  Panel,
  Surface,
} from '../../../../components/account/ds';
import { CONTROL, cta, FIELD } from '../../../../components/ds/styles';
import { identity, coreApi, requireCustomer } from '../../../../lib/account/session';
import {
  chosenOrg,
  dealerOrgs,
  dealerPriceText,
  SUPPLY_PATH,
  tierText,
  type UpstreamBrand,
} from '../../../../lib/account/supply';
import { orderUpstream } from './actions';
import { tradeSupply } from '../../../../i18n/messages/trade-supply';
import { getT, requestLocale, serverT } from '../../../../i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeSupply);
  return { title: t('metaTitle') };
}

type Search = Promise<{ org?: string; error?: string }>;

function Item({ item, orgId }: { item: UpstreamBrand['items'][number]; orgId: string }) {
  const t = serverT(tradeSupply);
  return (
    <li className="grid min-w-0 grid-cols-1 gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,1fr)_auto] md:items-end md:gap-6">
      <div className="flex min-w-0 flex-col gap-1">
        <Link href={`/products/${item.productSlug}`} className={cn(INLINE_LINK, 'self-start')}>
          {item.title}
        </Link>
        <span className="text-sm [overflow-wrap:anywhere] text-ink-muted">
          {t('itemFrom', {
            sku: item.sku,
            distributor: item.distributor.legalName,
            city: item.city,
          })}
        </span>
        {item.restricted ? (
          <Badge tone="highlight" className="self-start">
            {t('restricted')}
          </Badge>
        ) : null}
        <p className="font-semibold text-ink tabular-nums">
          {dealerPriceText(item, requestLocale())}
        </p>
      </div>
      <form action={orderUpstream} className="flex min-w-0 flex-wrap items-end gap-3">
        <input type="hidden" name="orgId" value={orgId} />
        <input type="hidden" name="variantId" value={item.variantId} />
        <input type="hidden" name="offerId" value={item.offerId} />
        <label className={cn(FIELD, 'w-full sm:w-56')}>
          <span>{t('quantityOf', { title: item.title })}</span>
          <input
            className={CONTROL}
            name="quantity"
            type="number"
            inputMode="numeric"
            min={Math.max(1, item.minQuantity)}
            max={100000}
            defaultValue={Math.max(1, item.minQuantity)}
          />
        </label>
        <button type="submit" className={cta('signal', 'md')}>
          {t('order', { title: item.title })}
        </button>
      </form>
    </li>
  );
}

function Brand({ brand, orgId }: { brand: UpstreamBrand; orgId: string }) {
  const t = serverT(tradeSupply);
  const locale = requestLocale();
  return (
    <Panel
      id={`brand-${brand.brandId}`}
      title={brand.brandName}
      lede={t('authorised', {
        tier: tierText(brand.tier, locale),
        from:
          brand.distributors.length === 0
            ? t('noDistributor')
            : t('fromDistributors', {
                names: brand.distributors.map((d) => d.legalName).join(', '),
              }),
      })}
    >
      {brand.items.length === 0 ? (
        <Muted>{t('nothingOnSale', { brand: brand.brandName })}</Muted>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-border">
          {brand.items.map((item) => (
            <Item key={item.offerId} item={item} orgId={orgId} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

export default async function SupplyPage({ searchParams }: { searchParams: Search }) {
  const [{ org, error }, t] = await Promise.all([searchParams, getT(tradeSupply)]);
  const customer = await requireCustomer(SUPPLY_PATH);
  const people = identity(customer.token);
  const me = await people.GET('/v1/me');
  // i18n-ignore: a developer error for the logs, never shown
  if (!me.data) throw new Error(`me failed with HTTP ${me.response.status}`);
  const businesses = dealerOrgs(me.data.organisations);
  const chosen = chosenOrg(me.data.organisations, me.data.activeOrgId, org);
  // core-api's organisation routes act on the session's organisation (identity.md §3).
  if (chosen && chosen.id !== me.data.activeOrgId) {
    await people.POST('/v1/me/active-org', { body: { orgId: chosen.id } });
  }
  const catalogue = chosen
    ? await coreApi(customer.token).GET('/v1/orgs/{orgId}/supply/catalogue', {
        params: { path: { orgId: chosen.id } },
      })
    : null;
  const brands = catalogue?.data?.brands ?? null;
  return (
    <AccountPage>
      <AccountHead eyebrow={t('eyebrow')} title={t('title')} lede={t('lede')} />
      {error ? <Notice tone="danger">{t('failed')}</Notice> : null}
      {businesses.length > 1 ? (
        <Surface>
          <form method="get" className="flex flex-wrap items-end gap-3">
            <label className={cn(FIELD, 'w-full sm:w-auto sm:min-w-64')}>
              <span>{t('business')}</span>
              <select className={CONTROL} name="org" defaultValue={chosen?.id}>
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.displayName}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className={cta('outline', 'md')}>
              {t('show')}
            </button>
          </form>
        </Surface>
      ) : null}
      {!chosen ? (
        <Muted>
          {t.rich('noBusiness', {
            link: (chunks) => (
              <Link href="/account/trade" className={INLINE_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </Muted>
      ) : brands === null ? (
        <Notice tone="danger">{t('unavailable')}</Notice>
      ) : brands.length === 0 ? (
        <Muted>{t('noBrand', { business: chosen.displayName })}</Muted>
      ) : (
        brands.map((brand) => <Brand key={brand.brandId} brand={brand} orgId={chosen.id} />)
      )}
    </AccountPage>
  );
}
