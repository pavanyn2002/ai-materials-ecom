// A supplier's own credit at checkout (docs/design/supplier-credit.md §6, D4, D7, D9, Q7; TD-17):
// the way to pay among the others when the cart's one supplier offers it and the order fits (or
// the supplier approved it above the limit), with what is available, the days to pay and that the
// platform neither collects nor lends the money; otherwise a panel saying why not and what to do:
// place as the business, accept the terms in force, pay what is overdue, or ask the supplier to
// approve this order (and the request waiting). core-api decides it all again at checkout.
import Link from 'next/link';
import {
  acceptCreditTerms,
  askCreditOverLimit,
  placeAsBusiness,
  withdrawCreditOverLimit,
} from '../../app/account/(signed-in)/purchases/credit/actions';
import { CHECK, CHECK_BOX, CONTROL, cta, FIELD, HINT, TEXT_LINK } from '../ds/styles';
import { tradeSupplierCredit } from '../../i18n/messages/trade-supplier-credit';
import { serverT } from '../../i18n/server';
import { moment, rupees } from '../../lib/account/format';
import {
  NOTE_MAX,
  supplierCreditHref,
  SUPPLIER_CREDIT_CHOICE,
  type CreditOffer,
} from '../../lib/account/supplier-credit';
import { FORM, Muted, Notice, Panel } from './ds';

/** Where the checkout delivers, so a form returns to it priced the same way. */
export type CheckoutPlace = { site: string } | { address: string };

/** The hidden fields that bring a credit form back to this checkout. */
function Back({
  place,
  orgId,
  accountId,
}: {
  place: CheckoutPlace;
  orgId: string;
  accountId?: string;
}) {
  return (
    <>
      <input type="hidden" name="from" value="checkout" />
      <input type="hidden" name="orgId" value={orgId} />
      {accountId ? <input type="hidden" name="accountId" value={accountId} /> : null}
      {'site' in place ? (
        <input type="hidden" name="site" value={place.site} />
      ) : (
        <input type="hidden" name="address" value={place.address} />
      )}
    </>
  );
}

/** D4: the way to pay on the supplier's credit, among the checkout's others. */
export function SupplierCreditRadio({
  offer,
  supplier,
  brand,
  inputClass,
  choiceClass,
}: {
  offer: Extract<CreditOffer, { kind: 'offer' }>;
  supplier: string;
  brand: string;
  inputClass: string;
  choiceClass: string;
}) {
  const t = serverT(tradeSupplierCredit);
  return (
    <label className={choiceClass}>
      <input className={inputClass} type="radio" name="emi" value={SUPPLIER_CREDIT_CHOICE} />
      <span className="min-w-0 break-words">
        {offer.overLimitId
          ? t('choiceApproved', { supplier })
          : t('choice', {
              supplier,
              amount: rupees(offer.availablePaise),
              days: offer.termsDays,
            })}
        <br />
        <span className={HINT}>{t('notCollected', { supplier, brand })}</span>
      </span>
    </label>
  );
}

/**
 * Why the supplier's credit is not among the ways to pay, and what to do; nothing when it is
 * offered or there is no account.
 */
export function SupplierCreditPanel({
  offer,
  supplier,
  business,
  orgId,
  place,
  brand,
}: {
  offer: CreditOffer;
  supplier: string;
  /** The business the cart is bought for. */
  business: string;
  orgId: string;
  place: CheckoutPlace;
  brand: string;
}) {
  const t = serverT(tradeSupplierCredit);
  if (offer.kind === 'none' || offer.kind === 'offer') return null;
  const title = t('panelTitle', { supplier });
  if (offer.kind === 'act') {
    return (
      <Panel id="supplier-credit" title={t('panelTitle', { supplier: t('theSupplier') })}>
        <Muted>{t('actText', { business })}</Muted>
        <form action={placeAsBusiness}>
          <Back place={place} orgId={orgId} />
          <button type="submit" className={cta('outline', 'md')}>
            {t('actButton', { business })}
          </button>
        </form>
      </Panel>
    );
  }
  const at = { place, orgId, accountId: offer.accountId };
  return (
    <Panel id="supplier-credit" title={title} data-slot="supplier-credit" data-state={offer.kind}>
      {offer.kind === 'paused' ? <Notice tone="info">{t('paused', { supplier })}</Notice> : null}
      {offer.kind === 'overdue' ? (
        <Notice tone="danger">
          {t.rich('overdue', {
            supplier,
            link: (chunks) => (
              <Link href={supplierCreditHref(orgId)} className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </Notice>
      ) : null}
      {offer.kind === 'terms' ? (
        <form action={acceptCreditTerms} className={FORM}>
          <Back {...at} />
          <Muted>
            {t('termsText', {
              supplier,
              business,
              limit: rupees(offer.limitPaise),
              days: offer.termsDays,
            })}
          </Muted>
          <label className={CHECK}>
            <input className={CHECK_BOX} type="checkbox" name="accept" value="yes" required />
            <span>{t('termsTick', { supplier, business })}</span>
          </label>
          <button type="submit" className={`${cta('outline', 'md')} self-start`}>
            {t('termsAccept')}
          </button>
        </form>
      ) : null}
      {offer.kind === 'over' ? (
        <>
          <Muted>
            {t('overText', {
              supplier,
              amount: rupees(offer.payPaise),
              available: rupees(offer.availablePaise),
            })}
          </Muted>
          {offer.asked ? (
            <form action={withdrawCreditOverLimit} className={FORM}>
              <Back {...at} />
              <input type="hidden" name="overLimitId" value={offer.asked.id} />
              <Muted>
                {t('askedText', {
                  supplier,
                  when: moment(offer.asked.createdAt),
                  amount: rupees(offer.asked.amountPaise),
                })}
              </Muted>
              <button type="submit" className={`${cta('outline', 'sm')} self-start`}>
                {t('withdraw')}
              </button>
            </form>
          ) : offer.mayAsk ? (
            <form action={askCreditOverLimit} className={FORM}>
              <Back {...at} />
              <input type="hidden" name="amountPaise" value={offer.payPaise} />
              <label className={FIELD}>
                <span>{t('askNote', { supplier })}</span>
                <textarea className={CONTROL} name="note" rows={2} maxLength={NOTE_MAX} />
              </label>
              <button type="submit" className={`${cta('outline', 'md')} self-start`}>
                {t('ask', { supplier })}
              </button>
            </form>
          ) : (
            <Muted>{t('noApprover', { supplier })}</Muted>
          )}
        </>
      ) : null}
      <p className={HINT}>{t('notCollected', { supplier, brand })}</p>
    </Panel>
  );
}
