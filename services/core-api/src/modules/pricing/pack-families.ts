// Rule packs v2's row families for tax (docs/design/adaptability.md §4.5): how a row of each
// family becomes register rows. `gst_states`, `levy`, `withholding_head` and `einvoice` become rows of
// the statutory settings R3-14, R3-15, R3-17 and R3-18 declared, and are then checked by those
// settings' own types and checks as any pack row is (C1: `valueCheck`, held scopes, bounds).
// `gst_rate` and `levy_rate` become `table:` rows that activation writes into `tax_rates` and
// `tax_levy_rates` (`pack-tables.ts`), checked there as staff's rates are. Each row's own shape
// (its key, dimensions and value's fields) is checked here. Pure.
import { TABLE_KEY_PREFIX, type FamilyRow, type PackFamily, type SuitePackRow } from '../settings';
import {
  EINVOICE_APPLICABLE_FROM,
  EINVOICE_DOCUMENT_KINDS,
  EINVOICE_SCHEMA_VERSION,
} from './einvoice-settings';
import { GST_STATES } from './gst-states';
import { GST_LEVY, LEVY_PATTERNS } from './levies';
import { TAX_LEVIES } from './levy-settings';
import {
  HEAD_ACT,
  HEAD_APPLIES_TO,
  HEAD_COMPUTATION,
  HEAD_EXEMPTION,
  HEAD_EXEMPTION_CEILING,
  HEAD_LABEL,
  HEAD_LEDGER_ACCOUNTS,
  HEAD_NO_PAN_RATE,
  HEAD_RATE,
  HEAD_REGIME,
  HEAD_RETURN,
  HEAD_SECTION,
  WITHHOLDING_HEADS,
} from './withholding';

/** `tax_rates` (GST per HSN or SAC) as a pack's register rows: scope `code:<code>`. */
export const GST_RATE_KEY = `${TABLE_KEY_PREFIX}tax_rates`;
/** `tax_levy_rates` as a pack's register rows: scope `levy:<code>|code:<code>[|uqc:<UQC>]`. */
export const LEVY_RATE_KEY = `${TABLE_KEY_PREFIX}tax_levy_rates`;

export const gstRateScope = (code: string) => `code:${code}`;
export const levyRateScope = (levy: string, code: string, uqc: string | null) =>
  `levy:${levy}|code:${code}${uqc ? `|uqc:${uqc}` : ''}`;

/** A `table:` row's scope read back: its levy (levy rates only), code and UQC. */
export function tableScope(scope: string): {
  levy: string | null;
  code: string;
  uqc: string | null;
} {
  const parts = new Map(
    scope.split('|').map((part) => {
      const at = part.indexOf(':');
      return [part.slice(0, at), part.slice(at + 1)] as const;
    }),
  );
  return {
    levy: parts.get('levy') ?? null,
    code: parts.get('code') ?? '',
    uqc: parts.get('uqc') ?? null,
  };
}

const HSN = /^\d{4,8}$/;
const LEVY_CODE = new RegExp(LEVY_PATTERNS.code);
const UQC = new RegExp(LEVY_PATTERNS.uqc);
const HEAD_CODE = /^[A-Z][A-Z0-9_]{1,39}$/;

type Row = Pick<SuitePackRow, 'key' | 'dimensions' | 'value'>;
type Expanded = { rows: FamilyRow[]; problems: string[] };

const refused = (...problems: string[]): Expanded => ({ rows: [], problems });

/** The row's dimensions are among `allowed`; its value's fields among `fields`, `required` there. */
function shapeProblems(
  row: Row,
  allowed: readonly string[],
  fields: readonly string[],
  required: readonly string[] = fields,
): string[] {
  const problems = Object.keys(row.dimensions)
    .filter((d) => !allowed.includes(d))
    .map((d) => `dimensions.${d} is not one this family has`);
  problems.push(
    ...Object.keys(row.value)
      .filter((f) => !fields.includes(f))
      .map((f) => `value.${f} is not a field of this family`),
    ...required.filter((f) => row.value[f] === undefined).map((f) => `value.${f} is required`),
  );
  return problems;
}

/** A family whose rows each set one default-scoped setting from one field of the value. */
function oneSetting(family: string, key: string, settingKey: string, field: string): PackFamily {
  return {
    family,
    expand: (row) => {
      if (row.key !== key) return refused(`the key is ${key}`);
      const problems = shapeProblems(row, [], [field]);
      if (problems.length > 0) return refused(...problems);
      return {
        rows: [{ key: settingKey, scope: 'default', value: row.value[field] }],
        problems: [],
      };
    },
  };
}

/** A head's fields and the `head:<code>` settings they set (adaptability.md §4.3). */
const HEAD_FIELDS = {
  regime: HEAD_REGIME,
  act: HEAD_ACT,
  section: HEAD_SECTION,
  label: HEAD_LABEL,
  returnForm: HEAD_RETURN,
  computation: HEAD_COMPUTATION,
  exemption: HEAD_EXEMPTION,
  appliesTo: HEAD_APPLIES_TO,
  ledgerAccounts: HEAD_LEDGER_ACCOUNTS,
  rateBps: HEAD_RATE,
  noPanRateBps: HEAD_NO_PAN_RATE,
  exemptionCeilingPaise: HEAD_EXEMPTION_CEILING,
} as const;
const HEAD_FIELD_NAMES = Object.keys(HEAD_FIELDS) as (keyof typeof HEAD_FIELDS)[];

/**
 * `withholding_head`: the key `heads` lists the heads in force (`{codes}`, in statements' order);
 * any other key is a head's code and its value the fields it sets from that date, each a
 * `head:<code>` setting. Today's two heads' rates and structure are held on their old keys for one
 * release (R3-17), so a field held there is refused with where it is.
 */
const withholdingHead: PackFamily = {
  family: 'withholding_head',
  expand: (row) => {
    if (row.key === 'heads') {
      const problems = shapeProblems(row, [], ['codes']);
      if (problems.length > 0) return refused(...problems);
      return {
        rows: [{ key: WITHHOLDING_HEADS.key, scope: 'default', value: row.value.codes }],
        problems: [],
      };
    }
    if (!HEAD_CODE.test(row.key)) return refused('the key is heads or a head code, e.g. ECOM_TDS');
    const problems = shapeProblems(row, [], HEAD_FIELD_NAMES, []);
    if (problems.length > 0) return refused(...problems);
    const scope = `head:${row.key}`;
    return {
      rows: HEAD_FIELD_NAMES.filter((f) => row.value[f] !== undefined).map((f) => ({
        key: HEAD_FIELDS[f].key,
        scope,
        value: row.value[f],
      })),
      problems: [],
    };
  },
};

const EINVOICE_KINDS_ROW = oneSetting(
  'einvoice',
  'document_kinds',
  EINVOICE_DOCUMENT_KINDS.key,
  'kinds',
);
const EINVOICE_VERSION_ROW = oneSetting(
  'einvoice',
  'schema_version',
  EINVOICE_SCHEMA_VERSION.key,
  'version',
);

/** `einvoice`: R3-18's three settings; `applicable_from` per state registration (`{state}`). */
const einvoice: PackFamily = {
  family: 'einvoice',
  expand: (row) => {
    switch (row.key) {
      case 'applicable_from': {
        const problems = shapeProblems(row, ['state'], ['from']);
        const state = row.dimensions.state;
        if (state !== undefined && !/^\d{2}$/.test(state))
          problems.push('dimensions.state is a two-digit GST state code, e.g. 29');
        if (problems.length > 0) return refused(...problems);
        return {
          rows: [
            {
              key: EINVOICE_APPLICABLE_FROM.key,
              scope: state === undefined ? 'default' : `state:${state}`,
              value: row.value.from,
            },
          ],
          problems: [],
        };
      }
      case 'document_kinds':
        return EINVOICE_KINDS_ROW.expand(row);
      case 'schema_version':
        return EINVOICE_VERSION_ROW.expand(row);
      default:
        return refused('the key is applicable_from, document_kinds or schema_version');
    }
  },
};

const isBps = (v: unknown, max: number) =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;

/** `gst_rate`: an HSN's or SAC's GST rate (`{rateBps}`), written into `tax_rates`. */
const gstRate: PackFamily = {
  family: 'gst_rate',
  expand: (row) => {
    const problems = shapeProblems(row, [], ['rateBps']);
    if (!HSN.test(row.key)) problems.push('the key is an HSN or SAC code of 4 to 8 digits');
    if (row.value.rateBps !== undefined && !isBps(row.value.rateBps, 10_000))
      problems.push('value.rateBps is a whole number of basis points, 0 to 10000');
    if (problems.length > 0) return refused(...problems);
    return {
      rows: [
        {
          key: GST_RATE_KEY,
          scope: gstRateScope(row.key),
          value: { rateBps: row.value.rateBps },
        },
      ],
      problems: [],
    };
  },
};

/**
 * `levy_rate`: a levy's rate for an HSN or SAC (`{levy, uqc?}`; `{rateBps, specificPaise?}`),
 * written into `tax_levy_rates`; whether it fits the levy's computation is checked against the
 * levy list in force at its date.
 */
const levyRate: PackFamily = {
  family: 'levy_rate',
  expand: (row) => {
    const problems = shapeProblems(row, ['levy', 'uqc'], ['rateBps', 'specificPaise'], ['rateBps']);
    const { levy, uqc } = row.dimensions;
    if (!HSN.test(row.key)) problems.push('the key is an HSN or SAC code of 4 to 8 digits');
    if (levy === undefined || !LEVY_CODE.test(levy))
      problems.push('dimensions.levy is a levy code');
    else if (levy === GST_LEVY) problems.push('GST rates are gst_rate rows');
    if (uqc !== undefined && !UQC.test(uqc)) problems.push('dimensions.uqc is a UQC, e.g. KGS');
    const specific = row.value.specificPaise;
    if (specific !== undefined && !(Number.isSafeInteger(specific) && (specific as number) >= 0))
      problems.push('value.specificPaise is whole paise per unit');
    if (row.value.rateBps !== undefined && !Number.isInteger(row.value.rateBps))
      problems.push('value.rateBps is a whole number of basis points');
    if (problems.length > 0) return refused(...problems);
    return {
      rows: [
        {
          key: LEVY_RATE_KEY,
          scope: levyRateScope(levy!, row.key, uqc ?? null),
          value: { rateBps: row.value.rateBps, specificPaise: specific ?? null },
        },
      ],
      problems: [],
    };
  },
};

/** The tax families a v2 pack's rows may be of (§4.5). */
export const taxPackFamilies: readonly PackFamily[] = [
  oneSetting('gst_states', 'states', GST_STATES.key, 'states'),
  oneSetting('levy', 'levies', TAX_LEVIES.key, 'levies'),
  withholdingHead,
  einvoice,
  gstRate,
  levyRate,
];
