// A rate agreement's terms as a form's fields (docs/design/rate-agreements.md A3, §6; TD-27): its
// first and last day, the offer lines (offer code, price per unit before GST, least and most
// units), the value agreed, the least order and the payment terms. Empty for a new agreement; a
// version's terms for its next one (procurement-screens.md, FS-02). parseTerms reads them.
import { tradeSuppliers } from '../../i18n/messages/trade-suppliers';
import { serverT } from '../../i18n/server';
import {
  AGREEMENT_FORM_ROWS,
  MAX_TERMS_TEXT,
  type TermsDefaults,
} from '../../lib/account/rate-agreements';
import { CONTROL, FIELD } from '../ds/styles';
import { FIELD_ROW } from './ds';

export function AgreementTermsFields({
  defaults = null,
  rows = AGREEMENT_FORM_ROWS,
}: {
  defaults?: TermsDefaults | null;
  rows?: number;
}) {
  const t = serverT(tradeSuppliers);
  const row = (n: number) => defaults?.rows[n - 1];
  return (
    <>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>{t('fromLabel')}</span>
          <input
            className={CONTROL}
            name="validFrom"
            type="date"
            required
            defaultValue={defaults?.validFrom}
          />
        </label>
        <label className={FIELD}>
          <span>{t('untilLabel')}</span>
          <input
            className={CONTROL}
            name="validUntil"
            type="date"
            required
            defaultValue={defaults?.validUntil}
          />
        </label>
      </div>
      {Array.from({ length: rows }, (_, i) => i + 1).map((n) => (
        <fieldset key={n} className="flex flex-col gap-2">
          <legend className="text-sm font-medium text-ink">{t('rowTitle', { n })}</legend>
          <div className={FIELD_ROW}>
            <label className={FIELD}>
              <span>{t('offerLabel')}</span>
              <input
                className={CONTROL}
                name={`offer_${n}`}
                required={n === 1}
                defaultValue={row(n)?.offerId}
              />
            </label>
            <label className={FIELD}>
              <span>{t('priceLabel')}</span>
              <input
                className={CONTROL}
                name={`price_${n}`}
                inputMode="decimal"
                required={n === 1}
                defaultValue={row(n)?.price}
              />
            </label>
            <label className={FIELD}>
              <span>{t('minLabel')}</span>
              <input
                className={CONTROL}
                name={`min_${n}`}
                type="number"
                min={1}
                defaultValue={row(n)?.min}
              />
            </label>
            <label className={FIELD}>
              <span>{t('maxLabel')}</span>
              <input
                className={CONTROL}
                name={`max_${n}`}
                type="number"
                min={1}
                defaultValue={row(n)?.max}
              />
            </label>
          </div>
        </fieldset>
      ))}
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>{t('ceilingLabel')}</span>
          <input
            className={CONTROL}
            name="valueCeiling"
            inputMode="decimal"
            defaultValue={defaults?.valueCeiling}
          />
        </label>
        <label className={FIELD}>
          <span>{t('minOrderLabel')}</span>
          <input
            className={CONTROL}
            name="minOrder"
            inputMode="decimal"
            defaultValue={defaults?.minOrder}
          />
        </label>
      </div>
      <label className={FIELD}>
        <span>{t('termsLabel')}</span>
        <textarea
          className={CONTROL}
          name="paymentTerms"
          rows={2}
          maxLength={MAX_TERMS_TEXT}
          defaultValue={defaults?.paymentTerms}
        />
      </label>
    </>
  );
}
