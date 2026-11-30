// A BOQ row's substitutes (docs/design/grounded-assistance.md §3.1; plan TD-20), in the
// the site's look: the row's product, each interchangeable product offered now with its differences
// as core-api worked them out, and the form by which the buyer accepts each material difference
// and approves the substitute. Nothing here decides: a difference is shown, a missing value is
// said to be missing. Server-rendered; the AI note beside it is `NotePanel`.
import Link from 'next/link';
import { approveSubstitution } from '../../app/account/(signed-in)/boqs/substitutes-actions';
import { tradeAssist } from '../../i18n/messages/trade-assist';
import { serverT } from '../../i18n/server';
import {
  KIND_KEYS,
  type DifferenceView,
  type SubstitutesView,
  type SubstituteView,
} from '../../lib/account/assist';
import { day, rupees } from '../../lib/account/format';
import { productPath } from '../../lib/storefront/paths';
import { cta, HINT } from '../ds/styles';
import { Choice, FORM, INLINE_LINK, Muted, Panel, SUBHEAD, TABLE, TableBox } from './ds';

type Product = SubstitutesView['current']['product'];
type Offer = SubstituteView['offer'];

/** The form's id for a substitute: the note's call joins it when one is shown (A9). */
export const approvalFormId = (variantId: string) => `approve-${variantId}`;

function ProductLine({ product }: { product: Product }) {
  const t = serverT(tradeAssist);
  return (
    <Link
      href={productPath(product.productSlug, { sku: product.sku })}
      className={`${INLINE_LINK} [overflow-wrap:anywhere]`}
    >
      {t('productLine', { title: product.title, brand: product.brand, sku: product.sku })}
    </Link>
  );
}

function OfferLine({ offer }: { offer: Offer | null }) {
  const t = serverT(tradeAssist);
  return (
    <Muted>
      {offer
        ? t('offerLine', {
            price: rupees(offer.pricePaise),
            unit: offer.unit,
            days: offer.deliveryDays,
          })
        : t('notOffered')}
    </Muted>
  );
}

function Differences({ differences }: { differences: readonly DifferenceView[] }) {
  const t = serverT(tradeAssist);
  if (differences.length === 0) return <Muted>{t('sameAll')}</Muted>;
  /** A difference's name: the kind's words, or the catalogue's own label for an attribute. */
  const labelOf = (d: DifferenceView) => {
    const key = KIND_KEYS[d.kind];
    return key ? t(key) : d.label;
  };
  const side = (d: DifferenceView, value: string | null, own: 'specCurrent' | 'specSubstitute') =>
    d.kind === 'spec_approval' ? t(own) : (value ?? t('notStated'));
  return (
    <TableBox label={t('colWhat')}>
      <table className={TABLE.table}>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              {t('colWhat')}
            </th>
            <th scope="col" className={TABLE.th}>
              {t('colCurrent')}
            </th>
            <th scope="col" className={TABLE.th}>
              {t('colSubstitute')}
            </th>
          </tr>
        </thead>
        <tbody>
          {differences.map((d) => (
            <tr key={d.key}>
              <th scope="row" className={`${TABLE.rowHead} break-words`}>
                {labelOf(d)}
              </th>
              <td className={TABLE.td}>{side(d, d.from, 'specCurrent')}</td>
              <td className={TABLE.td}>{side(d, d.to, 'specSubstitute')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

function Substitute({
  view,
  substitute,
  orgId,
}: {
  view: SubstitutesView;
  substitute: SubstituteView;
  orgId: string | null;
}) {
  const t = serverT(tradeAssist);
  const material = substitute.differences.filter((d) => d.material);
  const blocked = view.specApproval?.policy === 'block';
  return (
    <article className="flex flex-col gap-3" data-slot="substitute">
      <h3 className={SUBHEAD}>
        <ProductLine product={substitute.product} />
      </h3>
      <OfferLine offer={substitute.offer} />
      <Differences differences={substitute.differences} />
      {blocked ? null : (
        <form
          id={approvalFormId(substitute.product.variantId)}
          action={approveSubstitution}
          className={FORM}
        >
          <input type="hidden" name="boqId" value={view.boqId} />
          <input type="hidden" name="rowNo" value={view.rowNo} />
          <input type="hidden" name="variantId" value={substitute.product.variantId} />
          {orgId ? <input type="hidden" name="orgId" value={orgId} /> : null}
          {material.length > 0 ? (
            <fieldset className="flex flex-col gap-1">
              <legend className="text-sm font-semibold text-ink">{t('ackLegend')}</legend>
              {material.map((d) => (
                <Choice key={d.key} type="checkbox" name="acknowledged" value={d.key} required>
                  {t('ackLabel', { label: KIND_KEYS[d.kind] ? t(KIND_KEYS[d.kind]!) : d.label })}
                </Choice>
              ))}
            </fieldset>
          ) : null}
          <p className={HINT}>{t('approveHint')}</p>
          <button type="submit" className={`${cta('brand', 'md')} self-start`}>
            {t('approve')}
          </button>
        </form>
      )}
    </article>
  );
}

export function SubstitutesReview({
  view,
  city,
  orgId,
}: {
  view: SubstitutesView;
  city: string;
  orgId: string | null;
}) {
  const t = serverT(tradeAssist);
  return (
    <>
      <Panel id="substitutes-current" title={t('currentTitle')}>
        <ProductLine product={view.current.product} />
        <OfferLine offer={view.current.offer} />
        <Muted>{t('quantityLine', { n: view.quantity.toLocaleString('en-IN'), city })}</Muted>
        {view.specApproval ? (
          <p className="text-sm text-ink" data-slot="spec-approval">
            {t(view.specApproval.policy === 'block' ? 'specBlock' : 'specWarn')}
          </p>
        ) : null}
      </Panel>
      <Panel id="substitutes-offered" title={t('substitutesTitle')}>
        {view.substitutes.length === 0 ? (
          <Muted>{t('none')}</Muted>
        ) : (
          view.substitutes.map((s) => (
            <Substitute key={s.product.variantId} view={view} substitute={s} orgId={orgId} />
          ))
        )}
      </Panel>
      {view.history.length > 0 ? (
        <Panel id="substitutes-history" title={t('historyTitle')}>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-ink">
            {view.history.map((h) => (
              <li key={h.id}>
                {t('historyLine', { date: day(h.approvedAt), n: h.acknowledged.length })}
                {h.aiNote ? ` ${t('historyAi')}` : ''}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </>
  );
}
