// A delivery site's facts as form fields (docs/design/supplier-fulfilment.md F1, TD-09): who
// unloads, the floor and lift, the largest vehicle that reaches it, when it takes deliveries and
// how to reach it, with the version read. One set of fields for a person's own address and for a
// business's site (ops-order-operations.md, FS-01); each page wraps them in its own form. Server
// component, rendered by a page that awaited `getLocale()`.
import { accountFulfilment } from '../../i18n/messages/account-fulfilment';
import { serverT } from '../../i18n/server';
import type { SiteFactsView } from '../../lib/account/fulfilment';
import { CONTROL, FIELD } from '../ds/styles';
import { FIELD_ROW, FIELD_ROW_3 } from './ds';

export function SiteFactsFields({ facts }: { facts: SiteFactsView | null }) {
  const t = serverT(accountFulfilment);
  return (
    <>
      <input type="hidden" name="version" value={facts?.version ?? 0} />
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>{t('unloadingBy')}</span>
          <select
            className={CONTROL}
            name="unloadingBy"
            defaultValue={facts?.unloadingBy ?? 'buyer'}
          >
            <option value="buyer">{t('unloadingBuyer')}</option>
            <option value="supplier">{t('unloadingSupplier')}</option>
          </select>
        </label>
        <label className={FIELD}>
          <span>{t('largestVehicle')}</span>
          <select
            className={CONTROL}
            name="largestVehicle"
            defaultValue={facts?.largestVehicle ?? 'mini_truck'}
          >
            <option value="two_wheeler">{t('vehicleTwo')}</option>
            <option value="three_wheeler">{t('vehicleThree')}</option>
            <option value="mini_truck">{t('vehicleMini')}</option>
            <option value="pickup_truck">{t('vehiclePickup')}</option>
            <option value="truck">{t('vehicleTruck')}</option>
          </select>
        </label>
      </div>
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>{t('floor')}</span>
          <input
            className={CONTROL}
            name="floor"
            type="number"
            step={1}
            min={-5}
            max={100}
            defaultValue={facts?.floor ?? 0}
            required
            aria-describedby="floor-hint"
          />
          <small id="floor-hint">{t('floorHint')}</small>
        </label>
        <label className={FIELD}>
          <span>{t('lift')}</span>
          <select className={CONTROL} name="lift" defaultValue={facts?.lift ?? 'none'}>
            <option value="none">{t('liftNone')}</option>
            <option value="passenger">{t('liftPassenger')}</option>
            <option value="goods">{t('liftGoods')}</option>
          </select>
        </label>
      </div>
      <div className={FIELD_ROW_3}>
        <label className={FIELD}>
          <span>{t('hoursFrom')}</span>
          <input
            className={CONTROL}
            name="hoursFrom"
            type="time"
            defaultValue={facts?.hoursFrom ?? ''}
            aria-describedby="hours-hint"
          />
        </label>
        <label className={FIELD}>
          <span>{t('hoursTo')}</span>
          <input
            className={CONTROL}
            name="hoursTo"
            type="time"
            defaultValue={facts?.hoursTo ?? ''}
            aria-describedby="hours-hint"
          />
        </label>
        <small id="hours-hint" className="self-end text-sm text-ink-muted">
          {t('hoursHint')}
        </small>
      </div>
      <label className={FIELD}>
        <span>{t('instructions')}</span>
        <textarea
          className={CONTROL}
          name="instructions"
          rows={3}
          maxLength={500}
          defaultValue={facts?.instructions ?? ''}
          aria-describedby="instructions-hint"
        />
        <small id="instructions-hint">{t('instructionsHint')}</small>
      </label>
    </>
  );
}
