// A delivery address's fields (Identity's addresses; marketplace-orders.md §4): the street, city,
// state and PIN code, and who takes the goods, their mobile and the floor, which checkout passes to
// the carrier. Shared by checkout's new address and the account's addresses page, in the site's
// look (TF-UI-12; checkout too since TF-UI-40): native controls for a form inside a `data-ds` root.
import { accountAddresses } from '../../i18n/messages/account-addresses';
import { requestLocale, serverT } from '../../i18n/server';
import { commonStates } from '../../lib/account/forms';
import { CONTROL, FIELD } from '../ds/styles';

/** The fields' class names: the native controls in the site's look, three to a row when wide. */
// i18n-ignore: class names
const LOOKS = {
  ds: { field: FIELD, row: 'grid grid-cols-1 gap-4 sm:grid-cols-3', control: CONTROL },
} as const;

export interface AddressValues {
  label?: string;
  line1?: string;
  city?: string;
  stateCode?: string;
  pincode?: string;
  contactName?: string | null;
  contactPhone?: string | null;
  floorNote?: string | null;
}

export function AddressFields({
  values = {},
  withLabel = false,
  required = false,
  look = 'ds',
}: {
  values?: AddressValues;
  /** The address's own name ("Home", "Site"), on the addresses page. */
  withLabel?: boolean;
  /** Required in the browser too when the form has no saved address to choose instead. */
  required?: boolean;
  /** The one look since TF-UI-40; kept so the pages that name it still do. */
  look?: keyof typeof LOOKS;
}) {
  const t = serverT(accountAddresses);
  const c = LOOKS[look];
  return (
    <>
      {withLabel ? (
        <label className={c.field}>
          <span>{t('labelField')}</span>
          <input
            className={c.control}
            name="label"
            maxLength={40}
            defaultValue={values.label ?? t('labelDefault')}
            required
          />
        </label>
      ) : null}
      <label className={c.field}>
        <span>{t('line1')}</span>
        <input
          className={c.control}
          name="line1"
          autoComplete="address-line1"
          maxLength={200}
          defaultValue={values.line1}
          required={required}
        />
      </label>
      <div className={c.row}>
        <label className={c.field}>
          <span>{t('city')}</span>
          <input
            className={c.control}
            name="city"
            autoComplete="address-level2"
            maxLength={80}
            defaultValue={values.city}
            required={required}
          />
        </label>
        <label className={c.field}>
          <span>{t('state')}</span>
          <select className={c.control} name="stateCode" defaultValue={values.stateCode ?? 'KA'}>
            {commonStates(requestLocale()).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className={c.field}>
          <span>{t('pincode')}</span>
          <input
            className={c.control}
            name="pincode"
            inputMode="numeric"
            autoComplete="postal-code"
            pattern="[1-9][0-9]{5}"
            defaultValue={values.pincode}
            required={required}
          />
        </label>
      </div>
      <div className={c.row}>
        <label className={c.field}>
          <span>{t('contactName')}</span>
          <input
            className={c.control}
            name="contactName"
            autoComplete="name"
            maxLength={80}
            defaultValue={values.contactName ?? undefined}
            required={required}
          />
        </label>
        <label className={c.field}>
          <span>{t('contactPhone')}</span>
          <input
            className={c.control}
            name="contactPhone"
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            maxLength={14}
            defaultValue={values.contactPhone ?? undefined}
          />
        </label>
        <label className={c.field}>
          <span>{t('floorNote')}</span>
          <input
            className={c.control}
            name="floorNote"
            maxLength={100}
            placeholder={t('floorPlaceholder')}
            defaultValue={values.floorNote ?? undefined}
          />
        </label>
      </div>
    </>
  );
}
