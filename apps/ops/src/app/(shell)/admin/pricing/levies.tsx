// The pricing page's levies (docs/design/adaptability.md §4.2; R3-15): the levies in force on
// supplies (GST, and any cess or levy Finance has put in force with a second person) and each
// levy's rates per HSN or SAC, with where every version stands. Read only here: the list changes
// on Settings (tax.levies.list); Finance adds rates in the dialog here (FS-04). Server components;
// plain tables in the admin's look (TF-UI-31) that the page puts in its list cards.
import { CODE, HINT } from '../../../../components/ds';
import { Button, Input, Select, TextArea } from '../../../../components/kit';
import { DIALOG_FORM, DialogActions } from '../../../../components/route-dialog';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import { effectiveStates, percent } from '../../../../lib/pricing';
import { addLevyRate } from './actions';
import { State, VersionTable } from './sections';

export interface Levy {
  code: string;
  name: string;
  invoiceLabel: string;
  computation:
    'ad_valorem' | 'specific' | 'ad_valorem_plus_specific' | 'ad_valorem_or_specific_higher';
  base: string;
  appliesTo: 'goods' | 'services' | 'both';
  ledgerKey: string;
  returnColumn: string;
}

export interface LevyRate {
  id: string;
  levyCode: string;
  code: string;
  rateBps: number;
  specificPaise: string | null;
  uqc: string | null;
  effectiveFrom: string;
}

const COMPUTATION: Record<Levy['computation'], string> = {
  ad_valorem: 'A percentage',
  specific: 'An amount per unit',
  ad_valorem_plus_specific: 'A percentage plus an amount per unit',
  ad_valorem_or_specific_higher: 'A percentage or an amount per unit, whichever is higher',
};
const APPLIES: Record<Levy['appliesTo'], string> = {
  goods: 'Goods',
  services: 'Services',
  both: 'Goods and services',
};

const baseText = (base: string) =>
  base.startsWith('taxable_value_plus:')
    ? `Taxable value plus ${base.slice('taxable_value_plus:'.length)}`
    : 'Taxable value';

export function LeviesTable({ levies }: { levies: Levy[] }) {
  return (
    <VersionTable
      caption={`Levies in force: ${levies.length}`}
      headers={['Levy', 'Printed as', 'Computed as', 'On', 'Falls on', 'Ledger', 'Return column']}
    >
      {levies.map((levy) => (
        <tr key={levy.code}>
          <td>
            <span className="font-semibold">{levy.name}</span>{' '}
            <code className={CODE}>{levy.code}</code>
          </td>
          <td>{levy.invoiceLabel}</td>
          <td>
            {levy.code === 'GST'
              ? 'The GST rate of each HSN or SAC'
              : COMPUTATION[levy.computation]}
          </td>
          <td>{baseText(levy.base)}</td>
          <td>{APPLIES[levy.appliesTo]}</td>
          <td>
            <code className={CODE}>{levy.ledgerKey}</code>
          </td>
          <td>
            <code className={CODE}>{levy.returnColumn}</code>
          </td>
        </tr>
      ))}
    </VersionTable>
  );
}

const charge = (rate: LevyRate) =>
  [
    rate.rateBps > 0 || rate.specificPaise === null ? percent(rate.rateBps) : null,
    rate.specificPaise === null ? null : `${rupees(rate.specificPaise)} per ${rate.uqc}`,
  ]
    .filter(Boolean)
    .join(' + ');

export function LevyRatesTable({ rates, now }: { rates: LevyRate[]; now: Date }) {
  const states = effectiveStates(rates, (r) => `${r.levyCode} ${r.code} ${r.uqc ?? ''}`, now);
  return (
    <VersionTable
      caption={`Levy rate versions: ${rates.length}`}
      headers={['Levy', 'HSN or SAC', { label: 'Rate', end: true }, 'Effective from', 'Standing']}
    >
      {rates.map((rate, i) => (
        <tr key={rate.id}>
          <td>
            <code className={CODE}>{rate.levyCode}</code>
          </td>
          <td>
            <code className={CODE}>{rate.code}</code>
          </td>
          <td data-align="end">{charge(rate)}</td>
          <td>{moment(rate.effectiveFrom)}</td>
          <td>
            <State state={states[i]!} />
          </td>
        </tr>
      ))}
    </VersionTable>
  );
}

/**
 * FS-04: Finance adds a levy's rate for a code from a later day. A levy charged per unit takes an
 * amount and its UQC (with or without a percentage, as its computation says); core-api refuses a
 * shape the levy does not take, or a rate above the ceiling two people set on it.
 */
export function LevyRateForm({
  levies,
  soonest,
  closeHref,
}: {
  levies: Levy[];
  soonest: string;
  closeHref: string;
}) {
  const options = levies
    .filter((l) => l.code !== 'GST')
    .map((l) => ({ value: l.code, label: `${l.name} (${COMPUTATION[l.computation]})` }));
  if (options.length === 0) {
    return (
      <p className={HINT}>
        No levy besides GST is in force, so no rate can be added. Finance puts a levy in force on
        Settings first, with a second person.
      </p>
    );
  }
  return (
    <form action={addLevyRate} className={DIALOG_FORM}>
      <Select label="Levy" name="levyCode" options={options} required />
      <Input
        label="HSN or SAC code"
        name="code"
        required
        inputMode="numeric"
        pattern="\d{4,8}"
        hint="4 to 8 digits. A line looks up its full code, then 6, then 4 digits."
      />
      <Input
        label="Rate (%)"
        name="percent"
        inputMode="decimal"
        hint="To two places. Leave empty for a levy charged per unit only."
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input label="Amount per unit (₹)" name="specificRupees" inputMode="decimal" />
        <Input
          label="Unit (UQC)"
          name="uqc"
          pattern="[A-Za-z]{3}"
          maxLength={3}
          hint="As KGS or NOS, for a levy charged per unit."
        />
      </div>
      <Input
        label="Effective from (IST)"
        name="effectiveDay"
        type="date"
        required
        min={soonest}
        defaultValue={soonest}
        hint="From 00:00 that day. A rate added by one person never starts today."
      />
      <TextArea
        label="Citation"
        name="citation"
        required
        maxLength={500}
        hint="The notification or the CA’s advice the rate comes from."
      />
      <DialogActions closeHref={closeHref}>
        <Button type="submit">Add this rate</Button>
      </DialogActions>
    </form>
  );
}
