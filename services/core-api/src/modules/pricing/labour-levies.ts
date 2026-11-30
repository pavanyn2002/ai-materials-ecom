// Labour levies on the register (plan TC-07; docs/design/adaptability.md §4.3.1;
// docs/compliance-checklist.md §14.5). Which levies are defined is one dated list,
// `tax.labour_levy.heads`; each levy's switch, rate, base, bearer, scope, remittance period and
// citation are statutory keys at scope `head:<code>`, dated and two-person like every tax key, so
// switching one on, changing who bears it or switching it back is a dated row with an audit trail.
// Migration 0160 ships the three levies defined and OFF, every value "lawyer to confirm".
//
// A levy is switched on only with a rate above zero (the s.114 slot has none until the Centre
// notifies it), with at least one payout kind, and never borne by the customer (collecting from
// customers is not built): the group below refuses such a value wherever it is drafted or
// activated, at its start and at every later change.
import {
  boolean,
  bps,
  defineGroup,
  defineSetting,
  enumOf,
  listOf,
  text,
  type SettingDefinition,
  type SettingRef,
  type SettingsReader,
} from '../settings';
import {
  LABOUR_LEVY_BASES,
  LABOUR_LEVY_BEARERS,
  LABOUR_LEVY_CODES,
  LABOUR_LEVY_PERIODS,
  LABOUR_LEVY_PURPOSES,
  type LabourLevy,
  type LabourLevyBase,
  type LabourLevyBearer,
  type LabourLevyPurpose,
} from './labour-levy-rules';

const statutory = {
  kind: 'statutory',
  timing: 'dated',
  approval: 'two',
  edit: 'config:tax:manage',
  public: false,
  group: 'Tax and invoices › Labour levies',
} as const;
const perLevy = { ...statutory, scopes: ['head'] } as const;
const CODE = '^[A-Z][A-Z0-9_]{1,39}$';
const LAWYER = 'Lawyer to confirm.';

export const LABOUR_LEVY_HEADS = defineSetting({
  ...statutory,
  key: 'tax.labour_levy.heads',
  type: listOf(text(40, CODE), 20),
  unit: 'text',
  default: [...LABOUR_LEVY_CODES],
  scopes: ['default'],
  label: 'Labour levies defined',
  help: `The labour levies the platform knows from this date, each with its own rows at scope head:<code>. Defined is not on: each is switched on by its own row (tax.labour_levy.enabled). ${LAWYER}`,
});

export const LABOUR_LEVY_ENABLED = defineSetting({
  ...perLevy,
  key: 'tax.labour_levy.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  label: 'On',
  help: `Off: the levy is computed nowhere and no money moves. On (from this date): every payout it falls on carries it and posts it to the labour levy payable account. Only with a rate above zero and never borne by the customer. ${LAWYER}`,
});

export const LABOUR_LEVY_LABEL = defineSetting({
  ...perLevy,
  key: 'tax.labour_levy.label',
  type: text(80),
  unit: 'text',
  default: 'Labour levy',
  label: 'Name',
  help: 'What statements and reports call the levy.',
});

export const LABOUR_LEVY_ACT = defineSetting({
  ...perLevy,
  key: 'tax.labour_levy.act',
  type: text(120),
  unit: 'text',
  default: 'Code on Social Security, 2020',
  label: 'Act',
  help: `The law the levy is due under, from this date. ${LAWYER}`,
});

export const LABOUR_LEVY_SECTION = defineSetting({
  ...perLevy,
  key: 'tax.labour_levy.section',
  type: text(80),
  unit: 'text',
  default: 'To be confirmed',
  label: 'Section',
  help: `The section and notification the levy cites, from this date. ${LAWYER}`,
});

export const LABOUR_LEVY_RATE = defineSetting({
  ...perLevy,
  key: 'tax.labour_levy.rate_bps',
  type: bps({ min: 0, max: 2_000 }),
  unit: 'bps',
  default: 0,
  label: 'Rate',
  help: `The rate on the base (100 = 1%). 0 is no rate in force: such a levy cannot be switched on. ${LAWYER}`,
});

export const LABOUR_LEVY_BASE = defineSetting({
  ...perLevy,
  key: 'tax.labour_levy.base',
  type: enumOf(LABOUR_LEVY_BASES),
  unit: 'choice',
  default: 'taxable_value',
  label: 'Base',
  help: `taxable_value: the payout's taxable value, excluding GST (the work's price). supply: the whole supply, with the vendor's GST. ${LAWYER}`,
});

export const LABOUR_LEVY_BEARER = defineSetting({
  ...perLevy,
  key: 'tax.labour_levy.bearer',
  type: enumOf(LABOUR_LEVY_BEARERS),
  unit: 'choice',
  default: 'platform',
  label: 'Borne by',
  help: `platform: the platform's own expense; the vendor's payout is unchanged. vendor: deducted from the vendor's payout, as a withholding. customer: not built yet (a levy on with it is refused). ${LAWYER}`,
});

export const LABOUR_LEVY_PURPOSES_KEY = defineSetting({
  ...perLevy,
  key: 'tax.labour_levy.payout_kinds',
  type: listOf(enumOf(LABOUR_LEVY_PURPOSES), LABOUR_LEVY_PURPOSES.length),
  unit: 'choice',
  default: [],
  label: 'Payouts it falls on',
  help: `milestone: a project's milestone payouts. quick_job: quick jobs. enquiry_booking: bookings. Sellers' goods and payment links carry no labour levy. ${LAWYER}`,
});

export const LABOUR_LEVY_SERVICES = defineSetting({
  ...perLevy,
  key: 'tax.labour_levy.service_codes',
  type: listOf(text(40, '^[a-z][a-z0-9_-]{1,39}$'), 50),
  unit: 'text',
  default: [],
  label: 'Service lines',
  help: `The catalogue services (service lines) it falls on; none listed: every service of those payouts. ${LAWYER}`,
});

export const LABOUR_LEVY_STATES = defineSetting({
  ...perLevy,
  key: 'tax.labour_levy.states',
  type: listOf(text(2, '^\\d{2}$'), 40),
  unit: 'text',
  default: [],
  label: 'States',
  help: `The places of supply (two-digit GST state codes, 29 is Karnataka) it falls on; none listed: every state. A state's law covers work in that state. ${LAWYER}`,
});

export const LABOUR_LEVY_INDIVIDUALS_ONLY = defineSetting({
  ...perLevy,
  key: 'tax.labour_levy.individuals_only',
  type: boolean(),
  unit: 'flag',
  default: false,
  label: 'Individual payees only',
  help: `On: only payouts to individuals (a gig worker is a person, not a firm or company). ${LAWYER}`,
});

export const LABOUR_LEVY_PERIOD = defineSetting({
  ...perLevy,
  key: 'tax.labour_levy.period',
  type: enumOf(LABOUR_LEVY_PERIODS),
  unit: 'choice',
  default: 'quarterly',
  label: 'Remitted',
  help: `How often what it accumulated is remitted. Finance's labour levy report reads a quarter at a time, each levy's payees and totals within it; a monthly remittance is taken from the quarter's postings. ${LAWYER}`,
});

export const labourLevySettings = [
  LABOUR_LEVY_HEADS,
  LABOUR_LEVY_ENABLED,
  LABOUR_LEVY_LABEL,
  LABOUR_LEVY_ACT,
  LABOUR_LEVY_SECTION,
  LABOUR_LEVY_RATE,
  LABOUR_LEVY_BASE,
  LABOUR_LEVY_BEARER,
  LABOUR_LEVY_PURPOSES_KEY,
  LABOUR_LEVY_SERVICES,
  LABOUR_LEVY_STATES,
  LABOUR_LEVY_INDIVIDUALS_ONLY,
  LABOUR_LEVY_PERIOD,
] as const;

/** Why a levy's values, at one head's scope, cannot stand together; empty when they can. */
export function labourLevyProblems(values: Readonly<Record<string, unknown>>): string[] {
  if (values[LABOUR_LEVY_ENABLED.key] !== true) return [];
  const problems: string[] = [];
  if (values[LABOUR_LEVY_RATE.key] === 0) {
    problems.push(
      'a labour levy is switched on only with a rate above zero in force (one not yet notified has none)',
    );
  }
  if (values[LABOUR_LEVY_BEARER.key] === 'customer') {
    problems.push(
      'a labour levy borne by the customer cannot be switched on: collecting it from customers is not built; choose platform or vendor',
    );
  }
  const kinds = values[LABOUR_LEVY_PURPOSES_KEY.key];
  if (!Array.isArray(kinds) || kinds.length === 0) {
    problems.push('a labour levy switched on must fall on at least one kind of payout');
  }
  return problems;
}

/** §2: a levy's switch, rate, bearer and payout kinds fit together, at its head's scope. */
export const labourLevySettingGroups = [
  defineGroup({
    keys: [LABOUR_LEVY_ENABLED, LABOUR_LEVY_RATE, LABOUR_LEVY_BEARER, LABOUR_LEVY_PURPOSES_KEY],
    check: labourLevyProblems,
  }),
];

const scopeOf = (code: string) => `head:${code}`;

/** A value read at a levy's scope, kept with the breakdown with that scope (C3). */
const scopedRef = (
  settings: SettingsReader,
  definition: SettingDefinition,
  code: string,
  at: Date,
): SettingRef => ({ ...settings.ref(definition, at, scopeOf(code)), scope: scopeOf(code) });

/**
 * The levies that are on at `at`, in the register's order, and the refs a breakdown keeps of
 * them. With every levy off this is nothing at all, no refs either: the breakdown, its wire and
 * every posting stay exactly what they were (TC-07's "no money moves while off").
 */
export function labourLeviesAt(
  settings: SettingsReader,
  at: Date,
): { levies: LabourLevy[]; refs: SettingRef[] } {
  const codes = settings.at(LABOUR_LEVY_HEADS, at);
  const levies: LabourLevy[] = [];
  const refs: SettingRef[] = [];
  for (const code of new Set(codes)) {
    if (settings.at(LABOUR_LEVY_ENABLED, at, scopeOf(code)) !== true) continue;
    const read = [
      LABOUR_LEVY_ENABLED,
      LABOUR_LEVY_RATE,
      LABOUR_LEVY_BASE,
      LABOUR_LEVY_BEARER,
      LABOUR_LEVY_PURPOSES_KEY,
      LABOUR_LEVY_SERVICES,
      LABOUR_LEVY_STATES,
      LABOUR_LEVY_INDIVIDUALS_ONLY,
    ].map((d) => scopedRef(settings, d as SettingDefinition, code, at));
    const [, rate, base, bearer, purposes, services, states, individuals] = read.map(
      (r) => r.value,
    );
    levies.push({
      code,
      rateBps: BigInt(rate as number),
      base: base as LabourLevyBase,
      bearer: bearer as LabourLevyBearer,
      purposes: purposes as LabourLevyPurpose[],
      serviceCodes: services as string[],
      states: states as string[],
      individualsOnly: individuals === true,
    });
    refs.push(...read);
  }
  return { levies, refs };
}

/** What reports print for a levy at `at`: its name, Act, section and remittance period. */
export function labourLevyCitationAt(settings: SettingsReader, code: string, at: Date) {
  const scope = scopeOf(code);
  return {
    label: settings.at(LABOUR_LEVY_LABEL, at, scope),
    act: settings.at(LABOUR_LEVY_ACT, at, scope),
    section: settings.at(LABOUR_LEVY_SECTION, at, scope),
    period: settings.at(LABOUR_LEVY_PERIOD, at, scope),
  };
}
