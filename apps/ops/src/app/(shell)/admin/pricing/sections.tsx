// The pricing page's sections (pricing.md §2, §5): each configuration list with where every
// version stands, and the form that adds a new effective version. Server components. In the
// admin's list-and-modal look (TF-UI-31): each list is a plain table the page puts in a list card,
// and each form is a dialog's body, its Cancel and submit in the dialog's footer.
import type { ReactNode } from 'react';
import { CODE, HINT } from '../../../../components/ds';
import { Badge, Button, Input, Select, TableScroll } from '../../../../components/kit';
import { NameOrId } from '../../../../components/person';
import { DIALOG_FORM, DialogActions } from '../../../../components/route-dialog';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import type { Names } from '../../../../lib/people';
import {
  effectiveStates,
  percent,
  ruleCharge,
  STATE_LABEL,
  type EffectiveState,
} from '../../../../lib/pricing';
import { previewRule } from '../../../(settings)/settings/previews/actions';
import { addTaxRate, addTradeTier, addVolumeRule } from './actions';

export interface Rule {
  id: string;
  kind: 'commission' | 'platform_fee';
  scope: string;
  rateBps: number | null;
  amountPaise: string | null;
  effectiveFrom: string;
}
export interface TaxRate {
  code: string;
  rateBps: number;
  effectiveFrom: string;
}
export interface TradeTier {
  tier: string;
  scope: string;
  discountBps: number;
  effectiveFrom: string;
}
export interface VolumeRule {
  tier: string;
  minSpendPaise: string;
  effectiveFrom: string;
  createdBy: string;
}

const TONE = { scheduled: 'info', in_force: 'success', superseded: 'neutral' } as const;
export const State = ({ state }: { state: EffectiveState }) => (
  <Badge tone={TONE[state]}>{STATE_LABEL[state]}</Badge>
);

const KIND = { commission: 'Commission', platform_fee: 'Platform fee' } as const;

const SCOPE_HINT =
  'Most specific wins: party:<org id>, service:<code>, category:<id or service group>, default';
const EFFECTIVE_HINT = 'India time. Leave empty for now; past dates are refused.';

function EffectiveInput() {
  return (
    <Input
      label="Takes effect from"
      name="effectiveFrom"
      type="datetime-local"
      hint={EFFECTIVE_HINT}
    />
  );
}

/** A column's heading; `end` right-aligns a column of figures. */
export type Header = string | { label: string; end: true };

/** A list of versions: a plain table in the admin's look, its caption for screen readers. */
export function VersionTable({
  caption,
  headers,
  children,
}: {
  caption: string;
  headers: readonly Header[];
  children: ReactNode;
}) {
  return (
    <TableScroll label={caption}>
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {headers.map((h) =>
              typeof h === 'string' ? (
                <th key={h} scope="col">
                  {h}
                </th>
              ) : (
                <th key={h.label} scope="col" data-align="end">
                  {h.label}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </TableScroll>
  );
}

export function RulesTable({ rules, now }: { rules: Rule[]; now: Date }) {
  const states = effectiveStates(rules, (r) => `${r.kind} ${r.scope}`, now);
  return (
    <VersionTable
      caption={`Commission and platform-fee versions: ${rules.length}`}
      headers={['Kind', 'Scope', { label: 'Charge', end: true }, 'Effective from', 'Standing']}
    >
      {rules.map((rule, i) => (
        <tr key={rule.id}>
          <td>{KIND[rule.kind]}</td>
          <td>
            <code className={CODE}>{rule.scope}</code>
          </td>
          <td data-align="end">{ruleCharge(rule)}</td>
          <td>{moment(rule.effectiveFrom)}</td>
          <td>
            <State state={states[i]!} />
          </td>
        </tr>
      ))}
    </VersionTable>
  );
}

/**
 * `feeGstBps`: GST on the platform's fees now (a public setting); null when it did not load. A
 * rule is previewed first (adaptability.md §10.2, A6): the preview's page says what it changes in
 * open checkouts, quotes and releases, and adds it from there.
 */
export function RuleForm({
  feeGstBps,
  closeHref,
}: {
  feeGstBps: number | null;
  closeHref: string;
}) {
  const gst = feeGstBps === null ? 'GST on fees' : `GST at ${percent(feeGstBps)}`;
  return (
    <form action={previewRule} className={DIALOG_FORM}>
      <Select
        label="Kind"
        name="kind"
        defaultValue="commission"
        options={[
          { value: 'commission', label: 'Commission (a percentage)' },
          { value: 'platform_fee', label: 'Platform fee (a percentage or a fixed amount)' },
        ]}
      />
      <Input label="Scope" name="scope" required defaultValue="default" hint={SCOPE_HINT} />
      <Input
        label="Percentage"
        name="percent"
        inputMode="decimal"
        placeholder="10"
        hint="0 to 100, at most two decimals. Leave empty for a fixed platform fee."
      />
      <Input
        label="Fixed platform fee, rupees"
        name="amount"
        inputMode="decimal"
        placeholder="49.00"
        hint={`Platform fees only, instead of a percentage. ${gst} is added on top.`}
      />
      <EffectiveInput />
      <p className={HINT}>
        You see what it would change in open checkouts, quotes and releases first, then add it. A
        version from now starts when you add it, within a day of its preview.
      </p>
      <DialogActions closeHref={closeHref}>
        <Button type="submit">Preview this version</Button>
      </DialogActions>
    </form>
  );
}

export function TaxRatesTable({ rates, now }: { rates: TaxRate[]; now: Date }) {
  const states = effectiveStates(rates, (r) => r.code, now);
  return (
    <VersionTable
      caption={`GST rate versions: ${rates.length}`}
      headers={['HSN or SAC', { label: 'GST', end: true }, 'Effective from', 'Standing']}
    >
      {rates.map((rate, i) => (
        <tr key={`${rate.code}-${rate.effectiveFrom}`}>
          <td>
            <code className={CODE}>{rate.code}</code>
          </td>
          <td data-align="end">{percent(rate.rateBps)}</td>
          <td>{moment(rate.effectiveFrom)}</td>
          <td>
            <State state={states[i]!} />
          </td>
        </tr>
      ))}
    </VersionTable>
  );
}

/** `rates`: the GST rates in force now (tax.gst.allowed_rates_bps); null when they did not load. */
export function TaxRateForm({ rates, closeHref }: { rates: number[] | null; closeHref: string }) {
  if (!rates || rates.length === 0) {
    return (
      <p className={HINT}>
        The GST rates in force did not load, so a rate cannot be added just now. Refresh the page.
      </p>
    );
  }
  return (
    <form action={addTaxRate} className={DIALOG_FORM}>
      <Input
        label="HSN or SAC code"
        name="code"
        required
        inputMode="numeric"
        pattern="\d{2,8}"
        placeholder="995411"
        hint="2 to 8 digits. Goods resolve on the full code, then its first 6, then 4 digits."
      />
      <Select
        label="GST rate"
        name="rateBps"
        defaultValue={String(rates.includes(1800) ? 1800 : rates[0])}
        options={rates.map((bps) => ({ value: String(bps), label: percent(bps) }))}
        hint="The rates in force now, from Settings. A later date is checked against its own."
      />
      <EffectiveInput />
      <DialogActions closeHref={closeHref}>
        <Button type="submit">Add this rate</Button>
      </DialogActions>
    </form>
  );
}

export function TradeTiersTable({ tiers, now }: { tiers: TradeTier[]; now: Date }) {
  const states = effectiveStates(tiers, (t) => `${t.tier} ${t.scope}`, now);
  return (
    <VersionTable
      caption={`Trade-tier discount versions: ${tiers.length}`}
      headers={['Tier', 'Scope', { label: 'Discount', end: true }, 'Effective from', 'Standing']}
    >
      {tiers.map((tier, i) => (
        <tr key={`${tier.tier}-${tier.scope}-${tier.effectiveFrom}`}>
          <td>{tier.tier}</td>
          <td>
            <code className={CODE}>{tier.scope}</code>
          </td>
          <td data-align="end">{percent(tier.discountBps)}</td>
          <td>{moment(tier.effectiveFrom)}</td>
          <td>
            <State state={states[i]!} />
          </td>
        </tr>
      ))}
    </VersionTable>
  );
}

export function TradeTierForm({ closeHref }: { closeHref: string }) {
  return (
    <form action={addTradeTier} className={DIALOG_FORM}>
      <Input
        label="Tier"
        name="tier"
        required
        placeholder="gold"
        hint="Lowercase letters, digits and underscores, like gold or trade_plus"
      />
      <Input
        label="Scope"
        name="scope"
        required
        defaultValue="default"
        hint="default or category:<id>"
      />
      <Input
        label="Discount, percent"
        name="percent"
        required
        inputMode="decimal"
        placeholder="5"
        hint="0 to 100, at most two decimals. The seller funds it."
      />
      <EffectiveInput />
      <DialogActions closeHref={closeHref}>
        <Button type="submit">Add this discount</Button>
      </DialogActions>
    </form>
  );
}

export function VolumeRulesTable({
  rules,
  now,
  names,
}: {
  rules: VolumeRule[];
  now: Date;
  /** Staff by user id, where the viewer may read names; else the ids show. */
  names?: Names;
}) {
  const states = effectiveStates(rules, (r) => r.tier, now);
  return (
    <VersionTable
      caption={`Trade tiers by volume: ${rules.length} rules`}
      headers={[
        'Tier',
        { label: '90-day spend at least', end: true },
        'Effective from',
        'Added by',
        'Standing',
      ]}
    >
      {rules.map((rule, i) => (
        // core-api gives a rule no id; a tier may have two rules from the same moment.
        <tr key={`${rule.tier}-${rule.effectiveFrom}-${rule.minSpendPaise}-${i}`}>
          <td>{rule.tier}</td>
          <td data-align="end">{rupees(rule.minSpendPaise)}</td>
          <td>{moment(rule.effectiveFrom)}</td>
          <td>
            <NameOrId id={rule.createdBy} name={names?.get(rule.createdBy)} />
          </td>
          <td>
            <State state={states[i]!} />
          </td>
        </tr>
      ))}
    </VersionTable>
  );
}

/** E5: a rule names a tier that already has a discount; core-api refuses any other. */
export function VolumeRuleForm({ tiers, closeHref }: { tiers: string[]; closeHref: string }) {
  if (tiers.length === 0) {
    return <p className={HINT}>Add a trade-tier discount first; a rule moves businesses to it.</p>;
  }
  return (
    <form action={addVolumeRule} className={DIALOG_FORM}>
      <Select
        label="Tier"
        name="tier"
        defaultValue={tiers[0]}
        options={tiers.map((tier) => ({ value: tier, label: tier }))}
      />
      <Input
        label="90-day spend at least, rupees"
        name="minSpend"
        required
        inputMode="decimal"
        placeholder="500000"
        hint="Paid goods spend over the last 90 days. Above zero, at most two decimals."
      />
      <EffectiveInput />
      <DialogActions closeHref={closeHref}>
        <Button type="submit">Add this rule</Button>
      </DialogActions>
    </form>
  );
}
