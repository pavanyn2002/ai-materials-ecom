// Withholding heads as data (docs/design/adaptability.md §4.3, A8, D-ADAPT-4; R3-17): which heads
// are in force is one dated list, `tax.withholding.heads`, and each head's citation, label,
// return, computation and exemption kinds, applicability, ledger accounts and rates are statutory
// keys at scope `head:<code>`, dated and two-person like every tax key. A renumbered section is one
// dated row; a new head is the list's next row and its own rows (a rule pack, R3-19).
//
// For one release today's two heads keep their old keys: ECOM_TDS's rates, ceiling and section
// are `tax.tds.ecommerce.*`, GST_TCS's rate `tax.gst_tcs.rate_bps`, and how they are computed and
// posted is the code it always was. Those scopes are `held` (refused here, pointing at the old key)
// so a value is never in two places. The next release moves them onto the heads and makes the old
// keys read-only wrappers (the plan's R3-17 row; flagged for the owner).
import { AppError } from '@platform/kernel';
import {
  bps,
  defineSetting,
  enumOf,
  listOf,
  paise,
  text,
  type SettingDefinition,
  type SettingRef,
  type SettingsReader,
} from '../settings';
import {
  COMPUTATIONS,
  ECOM_TDS,
  EXEMPTIONS,
  GST_TCS,
  isLegacyHead,
  RELEASE_CLASSES,
  type Computation,
  type Exemption,
  type ReleaseClass,
  type WithholdingHead,
} from './withholding-rules';

const statutory = {
  kind: 'statutory',
  timing: 'dated',
  approval: 'two',
  edit: 'config:tax:manage',
  public: false,
  group: 'Tax and invoices › Withholding heads',
} as const;
const perHead = { ...statutory, scopes: ['head'] } as const;
const CODE = '^[A-Z][A-Z0-9_]{1,39}$';

const inCode = (head: string) =>
  `${head} is still computed and posted as before heads (the code) until the next release.`;
const oldKey = (key: string) => `${key} holds it until the next release.`;
/** Today's two heads' structure stays code for one release. */
const LEGACY_STRUCTURE = {
  [`head:${ECOM_TDS}`]: inCode(ECOM_TDS),
  [`head:${GST_TCS}`]: inCode(GST_TCS),
};

export const WITHHOLDING_HEADS = defineSetting({
  ...statutory,
  key: 'tax.withholding.heads',
  type: listOf(text(40, CODE), 20),
  unit: 'text',
  default: [ECOM_TDS, GST_TCS],
  scopes: ['default'],
  label: 'Withholding heads in force',
  help: 'The heads deducted or collected from payees’ money from this date, in the order statements show them. A head added here needs its own rows (scope head:<code>) from the same date.',
});

export const HEAD_REGIME = defineSetting({
  ...perHead,
  key: 'tax.withholding.regime',
  type: enumOf(['INCOME_TAX', 'GST'] as const),
  unit: 'choice',
  default: 'INCOME_TAX',
  label: 'Regime',
  help: 'Whether the head is income tax (TDS) or GST (TCS).',
});

export const HEAD_ACT = defineSetting({
  ...perHead,
  key: 'tax.withholding.act',
  type: text(80),
  unit: 'text',
  default: 'Income-tax Act, 2025',
  label: 'Act',
  help: 'The Act the head is levied under, from this date: the Income-tax Act 2025 from 1 April 2026 (the 1961 Act before, and again if a dated row names it). CA to confirm.',
});

export const HEAD_SECTION = defineSetting({
  ...perHead,
  key: 'tax.withholding.section',
  type: text(60),
  unit: 'text',
  default: 's.393(1) Table Sl. 8(v) (ex 194-O)',
  held: { [`head:${ECOM_TDS}`]: oldKey('tax.tds.ecommerce.section_label') },
  label: 'Section',
  help: 'The section statements and returns cite, from this date: a renumbering is one dated row.',
});

export const HEAD_LABEL = defineSetting({
  ...perHead,
  key: 'tax.withholding.label',
  type: text(80),
  unit: 'text',
  default: 'TDS on e-commerce payouts',
  label: 'Name',
  help: 'What statements call the head.',
});

export const HEAD_RETURN = defineSetting({
  ...perHead,
  key: 'tax.withholding.return_form',
  type: text(40, '^[A-Z0-9_]{1,40}$'),
  unit: 'text',
  default: 'TDS_140',
  label: 'Return',
  help: 'The return the head is filed in (TDS_140, the Income-tax Act 2025’s Form 140, was TDS_26Q; GSTR_8, …): reports group it under this. CA to confirm.',
});

export const HEAD_COMPUTATION = defineSetting({
  ...perHead,
  key: 'tax.withholding.computation',
  type: enumOf(COMPUTATIONS),
  unit: 'choice',
  default: 'rate_on_gross_with_pan',
  held: LEGACY_STRUCTURE,
  label: 'Computed as',
  help: 'rate_on_gross_with_pan: the rate on the taxable value, the no-PAN rate without PAN (as 194-O). rate_on_net_taxable_gst_split: the rate on the net taxable value, halves CGST and SGST within a state or IGST across (as s.52). Another way is a release.',
});

export const HEAD_EXEMPTION = defineSetting({
  ...perHead,
  key: 'tax.withholding.exemption',
  type: enumOf(EXEMPTIONS),
  unit: 'choice',
  default: 'none',
  held: LEGACY_STRUCTURE,
  label: 'Exemption',
  help: 'fy_aggregate_individual_huf_with_pan: nothing for an individual or HUF with PAN whose year stays within the ceiling (as 194-O(4)).',
});

export const HEAD_APPLIES_TO = defineSetting({
  ...perHead,
  key: 'tax.withholding.applies_to',
  type: listOf(enumOf(RELEASE_CLASSES), 3),
  unit: 'choice',
  default: ['goods', 'services', 'nine_five'],
  held: LEGACY_STRUCTURE,
  label: 'Applies to',
  help: 'goods: registered sellers; services: registered vendors; nine_five: unregistered payees, whose supply the platform makes under s.9(5).',
});

export const HEAD_LEDGER_ACCOUNTS = defineSetting({
  ...perHead,
  key: 'tax.withholding.ledger_accounts',
  type: listOf(text(60, '^[a-z][a-z0-9_]{1,59}$'), 3),
  unit: 'text',
  default: ['withholding_payable'],
  held: LEGACY_STRUCTURE,
  label: 'Posted to',
  help: 'The ledger account (three, CGST, SGST and IGST, for a GST split). Payments posts a head only to an account its chart allows for heads (withholding_payable); anything else holds the release for Finance.',
});

export const HEAD_RATE = defineSetting({
  ...perHead,
  key: 'tax.withholding.rate_bps',
  type: bps({ min: 0, max: 2_000 }),
  unit: 'bps',
  default: 0,
  held: {
    [`head:${ECOM_TDS}`]: oldKey('tax.tds.ecommerce.rate_bps'),
    [`head:${GST_TCS}`]: oldKey('tax.gst_tcs.rate_bps'),
  },
  label: 'Rate',
  help: 'The rate, with PAN for an income-tax head.',
});

export const HEAD_NO_PAN_RATE = defineSetting({
  ...perHead,
  key: 'tax.withholding.no_pan_rate_bps',
  type: bps({ min: 0, max: 2_000 }),
  unit: 'bps',
  default: 0,
  held: { [`head:${ECOM_TDS}`]: oldKey('tax.tds.ecommerce.no_pan_rate_bps') },
  label: 'Rate without PAN',
  help: 'The rate on a payee without PAN (s.206AA): rate_on_gross_with_pan only.',
});

export const HEAD_EXEMPTION_CEILING = defineSetting({
  ...perHead,
  key: 'tax.withholding.exemption_ceiling_paise',
  type: paise({ min: 0, max: 1_000_000_000_000 }),
  unit: 'paise',
  default: 0,
  held: { [`head:${ECOM_TDS}`]: oldKey('tax.tds.ecommerce.exemption_ceiling_paise') },
  label: 'Exemption ceiling',
  help: 'The year’s gross within which the exemption holds: fy_aggregate_individual_huf_with_pan only.',
});

export const withholdingSettings = [
  WITHHOLDING_HEADS,
  HEAD_REGIME,
  HEAD_ACT,
  HEAD_SECTION,
  HEAD_LABEL,
  HEAD_RETURN,
  HEAD_COMPUTATION,
  HEAD_EXEMPTION,
  HEAD_APPLIES_TO,
  HEAD_LEDGER_ACCOUNTS,
  HEAD_RATE,
  HEAD_NO_PAN_RATE,
  HEAD_EXEMPTION_CEILING,
] as const;

const scopeOf = (code: string) => `head:${code}`;

/** A value read at a head's scope, kept with the document with that scope (C3). */
const scopedRef = (
  settings: SettingsReader,
  definition: SettingDefinition,
  code: string,
  at: Date,
): SettingRef => ({
  ...settings.ref(definition, at, scopeOf(code)),
  scope: scopeOf(code),
});

/**
 * A head besides today's two at `at`: its kinds from the register, and its rates with the refs a
 * breakdown keeps. A head in force without a row a computation needs is SETTING_MISSING, so no
 * release is priced without it (adaptability.md §13).
 */
function registeredHead(
  settings: SettingsReader,
  code: string,
  at: Date,
): { head: WithholdingHead; refs: SettingRef[] } {
  const scope = scopeOf(code);
  const computation = settings.at(HEAD_COMPUTATION, at, scope) as Computation;
  const exemption = settings.at(HEAD_EXEMPTION, at, scope) as Exemption;
  const appliesTo = settings.at(HEAD_APPLIES_TO, at, scope) as ReleaseClass[];
  const rate = scopedRef(settings, HEAD_RATE, code, at);
  const noPan =
    computation === 'rate_on_gross_with_pan'
      ? scopedRef(settings, HEAD_NO_PAN_RATE, code, at)
      : undefined;
  const ceiling =
    exemption === 'none' ? undefined : scopedRef(settings, HEAD_EXEMPTION_CEILING, code, at);
  return {
    head: {
      code,
      computation,
      exemption,
      appliesTo,
      rateBps: BigInt(rate.value as number),
      ...(noPan ? { noPanRateBps: BigInt(noPan.value as number) } : {}),
      ...(ceiling ? { exemptionCeilingPaise: BigInt(ceiling.value as number) } : {}),
    },
    refs: [rate, ...(noPan ? [noPan] : []), ...(ceiling ? [ceiling] : [])],
  };
}

/**
 * The heads in force at `at`, in the register's order, and the refs a breakdown keeps of them:
 * the list's row and each other head's rates. Today's two take `legacy` (built from the old keys,
 * which `taxParamsAt` already keeps).
 */
export function withholdingHeadsAt(
  settings: SettingsReader,
  at: Date,
  legacy: readonly WithholdingHead[],
): { heads: WithholdingHead[]; refs: SettingRef[] } {
  const list = settings.ref(WITHHOLDING_HEADS, at);
  const codes = list.value as string[];
  if (new Set(codes).size !== codes.length) {
    throw new AppError('SETTING_INVALID', 422, 'A withholding head is listed twice.', {
      key: WITHHOLDING_HEADS.key,
    });
  }
  const heads: WithholdingHead[] = [];
  const refs: SettingRef[] = [list];
  for (const code of codes) {
    if (isLegacyHead(code)) {
      const head = legacy.find((h) => h.code === code);
      if (head) heads.push(head);
      continue;
    }
    const registered = registeredHead(settings, code, at);
    heads.push(registered.head);
    refs.push(...registered.refs);
  }
  return { heads, refs };
}

/** What statements and returns print for a head at `at`: its name, Act and section. */
export function headCitationAt(
  settings: SettingsReader,
  code: string,
  at: Date,
  oldSectionLabel: () => string,
): { label: string; act: string; section: string } {
  const scope = scopeOf(code);
  return {
    label: settings.at(HEAD_LABEL, at, scope),
    act: settings.at(HEAD_ACT, at, scope),
    section: code === ECOM_TDS ? oldSectionLabel() : settings.at(HEAD_SECTION, at, scope),
  };
}
