// A BOQ's sellers compared line by line without an RFQ (docs/design/boq-ranking.md §6; TD-29):
// the address to compare for; the sellers across the BOQ, each with a button that carts
// every line it can supply; then each line's sellers in order (price and why, landed cost with
// freight, arrival against need-by, stock, rating, score) with the best chosen and a choice per
// line, and those left out with why. The choice goes to the cart, which prices it for real.
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  Disclosure,
  Muted,
  Notice,
  Panel,
  TABLE,
  TableBox,
} from '../../../../../../components/account/ds';
import { CHECK_BOX, CONTROL, cta, FIELD } from '../../../../../../components/ds/styles';
import { BOQ_ID } from '../../../../../../lib/account/boqs';
import {
  addressFrom,
  rankingErrorKey,
  reasonKey,
  stars,
  stateKey,
  type RankedSeller,
  type RankingLine,
  type RankingView,
  weightShares,
} from '../../../../../../lib/account/boq-ranking';
import { basisText } from '../../../../../../lib/account/price-levels';
import { day, rupees } from '../../../../../../lib/account/format';
import { coreApi, identity, requireCustomer } from '../../../../../../lib/account/session';
import { tradeBoqRanking } from '../../../../../../i18n/messages/trade-boq-ranking';
import type { Locale, TranslatorOf } from '../../../../../../i18n/catalogue';
import { getLocale, getT } from '../../../../../../i18n/server';
import { boqOrgsOf } from '../../org';
import { sendRankingChoice } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeBoqRanking);
  return { title: t('metaTitle') };
}

type Params = Promise<{ id: string }>;
type Search = Promise<{ addressId?: string; error?: string; for?: string }>;
type Say = TranslatorOf<typeof tradeBoqRanking>;

// i18n-ignore: class names
const DETAIL = 'text-ink-muted mt-0.5 block text-xs';

function arrival(c: RankedSeller, say: Say): string {
  const when = day(c.promisedDate);
  return c.onTime === null ? when : `${when}, ${say(c.onTime ? 'onTime' : 'late')}`;
}

function SellerRow({
  line,
  c,
  best,
  say,
  locale,
}: {
  line: RankingLine;
  c: RankedSeller;
  best: boolean;
  say: Say;
  locale: Locale;
}) {
  const name = c.sellerName ?? c.sellerOrgId;
  const basis = basisText(
    { tierDiscountBps: c.priceBasis.discountBps, priceBasis: c.priceBasis },
    locale,
  );
  return (
    <tr data-best={best ? 'true' : undefined}>
      <th scope="row" className={cn(TABLE.rowHead, 'min-w-40')}>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            className={CHECK_BOX}
            name={`choice:${line.variantId}`}
            value={c.offerId}
            defaultChecked={best}
            aria-label={say('choose', { name })}
          />
          <span>
            {name}
            <span className={DETAIL}>
              {c.rating.average !== null && c.rating.count > 0
                ? say('rating', { rating: stars(c.rating.average), n: c.rating.count })
                : say('noRating')}
              {c.available !== null ? ` · ${say('stockLeft', { n: c.available })}` : ''}
            </span>
          </span>
        </label>
      </th>
      <td className={TABLE.td}>
        {rupees(c.listUnitPaise)}
        {basis ? <span className={DETAIL}>{basis}</span> : null}
      </td>
      <td className={cn(TABLE.td, 'whitespace-nowrap')}>
        {rupees(c.landedPaise)}
        <span className={DETAIL}>
          {say(c.freightEstimated ? 'freightEstimated' : 'freight', {
            goods: rupees(c.goodsPaise),
            freight: rupees(c.freightPaise),
          })}
        </span>
      </td>
      <td className={TABLE.td}>{arrival(c, say)}</td>
      <td className={cn(TABLE.td, 'tabular-nums')}>{Math.round(c.score / 100)}</td>
    </tr>
  );
}

function LineBlock({ line, say, locale }: { line: RankingLine; say: Say; locale: Locale }) {
  const head = say('lineHead', {
    rows: line.rowNos.join(', '),
    title: line.title ?? '',
    n: line.quantity,
  });
  const state = stateKey(line.state);
  return (
    <section className="flex min-w-0 flex-col gap-2" data-state={line.state}>
      <h3 className="font-heading text-base font-semibold text-ink">
        {head}
        {line.needBy ? (
          <span className={DETAIL}>{say('needBy', { date: day(line.needBy) })}</span>
        ) : null}
      </h3>
      {state ? <Muted>{say(state)}</Muted> : null}
      {line.ranked.length > 0 ? (
        <TableBox label={head}>
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>{head}</caption>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  {say('colSeller')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {say('colPrice')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {say('colLanded')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {say('colArrives')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {say('colScore')}
                </th>
              </tr>
            </thead>
            <tbody>
              {line.ranked.map((c, i) => (
                <SellerRow
                  key={c.offerId}
                  line={line}
                  c={c}
                  best={i === 0}
                  say={say}
                  locale={locale}
                />
              ))}
            </tbody>
          </table>
        </TableBox>
      ) : null}
      {line.excluded.length > 0 ? (
        <Disclosure summary={say('leftOut', { n: line.excluded.length })}>
          <ul className="flex flex-col gap-1 text-sm">
            {line.excluded.map((e) => (
              <li key={e.offerId}>
                {e.sellerName ?? e.sellerOrgId}:{' '}
                {e.reasons.map((r) => say(reasonKey(r))).join(', ')}
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </section>
  );
}

function Sellers({
  view,
  hidden,
  say,
}: {
  view: RankingView;
  hidden: Record<string, string>;
  say: Say;
}) {
  const total = view.lines.filter((l) => l.state === 'ranked').length;
  if (view.sellers.length === 0) return null;
  return (
    <Panel id="ranking-sellers" title={say('sellersTitle')} lede={say('sellersLede')}>
      <ul className="flex min-w-0 flex-col gap-3">
        {view.sellers.map((s) => (
          <li key={s.sellerOrgId} className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-ink">
              {s.sellerName ?? s.sellerOrgId}
              <span className={DETAIL}>
                {say('sellerLines', { n: s.lines, total, amount: rupees(s.landedPaise) })}
              </span>
            </span>
            <form action={sendRankingChoice}>
              {Object.entries(hidden).map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
              <input type="hidden" name="sellerOrgId" value={s.sellerOrgId} />
              <button type="submit" className={cta('outline', 'sm')}>
                {say('sellerAll', { name: s.sellerName ?? s.sellerOrgId })}
              </button>
            </form>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export default async function SuppliersPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, search, say, locale] = await Promise.all([
    params,
    searchParams,
    getT(tradeBoqRanking),
    getLocale(),
  ]);
  if (!BOQ_ID.test(id)) notFound();
  const customer = await requireCustomer(`/account/boqs/${id}/suppliers`);
  const { acting } = await boqOrgsOf(customer.token, search.for);
  const addresses = (await identity(customer.token).GET('/v1/me/addresses')).data?.addresses ?? [];
  const chosen =
    addressFrom(search.addressId) ??
    addresses.find((a) => a.isDefault)?.id ??
    addresses[0]?.id ??
    null;
  const ranking = chosen
    ? await coreApi(customer.token).GET('/v1/boqs/{id}/ranking', {
        params: { path: { id }, query: { addressId: chosen } },
      })
    : null;
  if (ranking?.response.status === 404) notFound();
  const view = ranking?.data ?? null;
  const problem = rankingErrorKey(
    search.error ??
      (ranking && !view
        ? (ranking.error as { error?: { code?: string } })?.error?.code
        : undefined),
  );
  const boqHref = `/account/boqs/${id}${acting ? `?for=${acting.id}` : ''}`;
  const hidden: Record<string, string> = {
    boqId: id,
    ...(chosen ? { addressId: chosen } : {}),
    ...(acting ? { orgId: acting.id } : {}),
  };
  return (
    <AccountPage>
      <AccountHead
        back={{ href: boqHref, label: say('backToBoq') }}
        title={say('title')}
        lede={say('lede')}
      />
      {problem ? <Notice tone="danger">{say(problem)}</Notice> : null}
      <Panel id="ranking-site" title={say('siteTitle')}>
        {addresses.length === 0 ? (
          <Muted>{say('noAddress')}</Muted>
        ) : (
          <form method="get" className="flex flex-wrap items-end gap-3">
            {acting ? <input type="hidden" name="for" value={acting.id} /> : null}
            <label className={FIELD}>
              <span>{say('siteLabel')}</span>
              <select name="addressId" defaultValue={chosen ?? undefined} className={CONTROL}>
                {addresses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}: {a.line1}, {a.city} {a.pincode}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className={cta('outline', 'md')}>
              {say('siteChoose')}
            </button>
          </form>
        )}
      </Panel>
      {view ? (
        <>
          <Sellers view={view} hidden={hidden} say={say} />
          <Panel id="ranking-lines" title={say('linesTitle')} lede={say('linesLede')}>
            <form action={sendRankingChoice} className="flex min-w-0 flex-col gap-6">
              {Object.entries(hidden).map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
              {view.lines.map((line) => (
                <LineBlock key={line.rowNos.join('-')} line={line} say={say} locale={locale} />
              ))}
              <Muted>{say('weights', weightShares(view.weights))}</Muted>
              {view.lines.some((l) => l.ranked.length > 0) ? (
                <div>
                  <button type="submit" className={cta('brand', 'md')}>
                    {say('send')}
                  </button>
                </div>
              ) : null}
            </form>
          </Panel>
        </>
      ) : null}
    </AccountPage>
  );
}
