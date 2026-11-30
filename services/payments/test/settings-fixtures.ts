// core-api's register as Payments reads it, in tests: the shipped values (configuration.md C10),
// which a test may override per key, or take away to see Payments refuse (fail closed).
import { AppError } from '@platform/kernel';
import type { SettingsSource, SettingValue } from '../src/settings';

export const SHIPPED: Readonly<Record<string, unknown>> = {
  'invoice.fees.sac': '998599',
  'invoice.services.default_sac': '9954',
  'invoice.series.pattern': '{prefix}/{fy}/{seq:6}',
  'invoice.series.commission.prefix': 'CM',
  'invoice.series.platform_fee.prefix': 'PF',
  'invoice.series.service_9_5.prefix': 'SV',
  'invoice.series.supply.prefix': 'SP',
  'invoice.series.credit_note.prefix': 'CN',
  'invoice.series.debit_note.prefix': 'DN',
  'invoice.series.subscription.prefix': 'SB',
  'tax.tds.ecommerce.exemption_ceiling_paise': 50_000_000,
  'tax.tds.ecommerce.rate_bps': 10,
  // FG-05: GSTR-1's B2CL threshold (core-api's 0230 seed).
  'tax.gstr1.b2cl_threshold_paise': 10_000_000,
  // R3-17: the withholding heads in force (core-api's 0134 seed); a head's own keys are rows.
  'tax.withholding.heads': ['ECOM_TDS', 'GST_TCS'],
  // TC-07: the labour levies core-api's 0160 defines, every one off (a test switches one on by rows).
  'tax.labour_levy.heads': ['KA_GIG_WELFARE', 'BOCW_CESS', 'SSC_PLATFORM'],
  'tax.labour_levy.enabled': false,
  'tax.labour_levy.rate_bps': 0,
  'tax.labour_levy.base': 'taxable_value',
  'tax.labour_levy.bearer': 'platform',
  'tax.labour_levy.payout_kinds': [],
  'tax.labour_levy.service_codes': [],
  'tax.labour_levy.states': [],
  'tax.labour_levy.individuals_only': false,
  // R2-75: {Brand}'s legal entity and the invoices' wording.
  'brand.legal.entity_name': 'Brand Technologies Private Limited',
  'brand.legal.gstin': '29AAAAA0000A1Z5',
  'brand.legal.address': 'Bengaluru, Karnataka, India',
  'brand.legal.pan': 'AAAAA0000A',
  'brand.legal.cin': 'U00000KA2026PTC000000',
  'invoice.text.commission': 'Commission for marketplace facilitation',
  'invoice.text.platform_fee': 'Platform fee',
  'invoice.text.service_9_5':
    'Services supplied through the platform (CGST Act s.9(5): platform is the supplier)',
  'invoice.text.supply':
    'Services supplied (invoice issued by the platform on the supplier’s behalf)',
  'invoice.text.goods': 'Goods supplied (invoice issued by the platform on the supplier’s behalf)',
  'invoice.text.subscription': 'Pro subscription',
  'invoice.text.project_fee': 'Project workspace fee',
  // R3-18: e-invoicing applies nowhere until a registration's date is set (core-api's 0142 seed).
  'tax.einvoice.applicable_from': 'none',
  'tax.einvoice.document_kinds': [
    'commission',
    'platform_fee',
    'service_9_5',
    'subscription',
    'credit_note',
    'debit_note',
  ],
  'tax.einvoice.schema_version': '1.1',
  // TC-08: the IRP's reporting window (core-api's 0161 seed).
  'tax.einvoice.reporting_window_days': 30,
};

export interface FakeSettings {
  source: SettingsSource;
  /**
   * Values from an instant on, per key, over the shipped ones; `id` is the row's (cfv_test). A
   * row with a `scope` (`state:36`) answers reads in that scope; others fall back to the default.
   */
  rows: { key: string; value: unknown; from: Date; id?: string; scope?: string }[];
  /** The scopes Payments read in, in order (cities.md C5). */
  scopes: string[];
  down: boolean;
  /** Keys this register does not know (an older core-api): left out of its answer. */
  unknownKeys: string[];
  /** Keys it knows without a row yet (before their seed): a read of one is SETTING_MISSING. */
  missingKeys: string[];
  calls: number;
  /** Runs at each read, before it answers: a test watching when Payments calls core-api. */
  onCall?: (() => Promise<void>) | undefined;
}

export function fakeSettings(): FakeSettings {
  const fake: FakeSettings = {
    rows: [],
    scopes: [],
    down: false,
    unknownKeys: [],
    missingKeys: [],
    calls: 0,
    source: async (keys, at, scope) => {
      fake.calls += 1;
      if (scope) fake.scopes.push(scope);
      await fake.onCall?.();
      if (fake.down) throw new Error('core-api unreachable');
      // As Payments' source maps core-api's answer (server.ts).
      if (keys.some((key) => fake.missingKeys.includes(key))) {
        throw new AppError('SETTING_MISSING', 422, 'No value covers that date.');
      }
      // As core-api resolves (configuration.md C2): the scope's latest row, else the default's.
      const latest = (key: string, s: string | undefined) =>
        fake.rows
          .filter((r) => r.key === key && r.from <= at && r.scope === s)
          .sort((a, b) => b.from.getTime() - a.from.getTime())[0];
      return keys
        .filter((key) => !fake.unknownKeys.includes(key))
        .map((key): SettingValue => {
          const row = (scope ? latest(key, scope) : undefined) ?? latest(key, undefined);
          return {
            key,
            rowId: row ? (row.id ?? 'cfv_test') : null,
            value: row ? row.value : SHIPPED[key],
          };
        });
    },
  };
  return fake;
}
