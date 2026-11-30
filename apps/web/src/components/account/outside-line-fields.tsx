// One line of an outside order's form (docs/design/off-platform-purchases.md O-P1; FG-23), as
// `line.<n>.<field>`: empty, or as a draft has it (its variant and BOQ row kept hidden). Rates are
// typed in rupees and GST in percent; core-api checks and prices every line again.
import { FIELD_ROW, FIELD_ROW_3, GROUP, GROUP_LEGEND } from './ds';
import { CONTROL, FIELD } from '../ds/styles';
import { tradeOutsidePurchases } from '../../i18n/messages/trade-outside-purchases';
import { serverT } from '../../i18n/server';
import { UNITS } from '../../lib/account/outside-purchases';

/** One line of an order's form (`line.<n>.<field>`), empty or as a draft has it. */
export function OutsideLineFields({
  n,
  line,
}: {
  n: number;
  line?: {
    variantId: string | null;
    description: string;
    hsn: string | null;
    unit: string;
    quantity: number;
    ratePaise: string;
    gstRateBps: number;
    boqRowNo: number | null;
  };
}) {
  const t = serverT(tradeOutsidePurchases);
  const rate = line ? (Number(line.ratePaise) / 100).toString() : '';
  const gst = line ? (line.gstRateBps / 100).toString() : '';
  return (
    <fieldset className={GROUP}>
      <legend className={GROUP_LEGEND}>{t('lineN', { n: n + 1 })}</legend>
      {line?.variantId ? (
        <input type="hidden" name={`line.${n}.variantId`} value={line.variantId} />
      ) : null}
      {line?.boqRowNo ? (
        <input type="hidden" name={`line.${n}.boqRowNo`} value={line.boqRowNo} />
      ) : null}
      <label className={FIELD}>
        <span>{t('descriptionLabel')}</span>
        <input
          className={CONTROL}
          name={`line.${n}.description`}
          maxLength={300}
          defaultValue={line?.description ?? ''}
        />
      </label>
      <div className={FIELD_ROW_3}>
        <label className={FIELD}>
          <span>{t('unitLabel')}</span>
          <select className={CONTROL} name={`line.${n}.unit`} defaultValue={line?.unit ?? 'NOS'}>
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </label>
        <label className={FIELD}>
          <span>{t('quantityLabel')}</span>
          <input
            className={CONTROL}
            name={`line.${n}.quantity`}
            inputMode="numeric"
            defaultValue={line?.quantity ?? ''}
          />
        </label>
        <label className={FIELD}>
          <span>{t('rateLabel')}</span>
          <input
            className={CONTROL}
            name={`line.${n}.rate`}
            inputMode="decimal"
            defaultValue={rate}
          />
        </label>
      </div>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>{t('gstLabel')}</span>
          <input
            className={CONTROL}
            name={`line.${n}.gst`}
            inputMode="decimal"
            defaultValue={gst}
          />
        </label>
        <label className={FIELD}>
          <span>{t('hsnLabel')}</span>
          <input
            className={CONTROL}
            name={`line.${n}.hsn`}
            inputMode="numeric"
            maxLength={8}
            defaultValue={line?.hsn ?? ''}
          />
        </label>
      </div>
    </fieldset>
  );
}
