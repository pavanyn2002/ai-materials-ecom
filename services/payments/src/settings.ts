// Payments' settings (docs/design/configuration.md §6): the SACs, the invoice series, the 194-O
// ceiling, the invoices' wording and {Brand}'s legal entity (R2-75) live in core-api's register and are read through `GET /internal/settings/values` at the
// document's instant. A value at an instant no later than when it was read never changes (a new
// row starts after its activation, C4), so values are cached by (key, minute). Nothing is ever
// computed with a value that could not be read: the caller fails and retries (fail closed, §7).
import { BRAND_LEGAL_KEYS, fitsBrandField, type BrandSettingKey } from '@brand/config';
import { AppError } from '@platform/kernel';
import type { PlatformIssuer } from './db/schema';
import { EINVOICE_KEYS, einvoiceRulesOf, type EInvoiceRules } from './einvoice/applicability';

/** A value and the register row it came from (null: the key's shipped default). */
export interface SettingValue {
  key: string;
  rowId: string | null;
  value: unknown;
  /** The scope it was read in (`head:GST_TCS`); absent: the default. */
  scope?: string | undefined;
}

/**
 * Reads values at an instant, in a scope (`state:36`; the default value where the scope has none);
 * core-api's internal route in production, a fixture in tests.
 */
export type SettingsSource = (
  keys: readonly string[],
  at: Date,
  scope?: string,
) => Promise<SettingValue[]>;

export const SETTING_KEYS = {
  feeSac: 'invoice.fees.sac',
  defaultServiceSac: 'invoice.services.default_sac',
  seriesPattern: 'invoice.series.pattern',
  tdsExemptionCeiling: 'tax.tds.ecommerce.exemption_ceiling_paise',
  prefix: (kind: string) => `invoice.series.${kind}.prefix`,
  /** An invoice's line text by kind, and `goods` for a seller's goods invoice (R2-75). */
  text: (kind: string) => `invoice.text.${kind}`,
  legal: BRAND_LEGAL_KEYS,
} as const;

const ISSUER_FIELDS: Record<string, keyof PlatformIssuer> = {
  'brand.legal.entity_name': 'entityName',
  'brand.legal.gstin': 'gstin',
  'brand.legal.address': 'address',
  'brand.legal.pan': 'pan',
  'brand.legal.cin': 'cin',
};

/** The most values kept; a minute is rarely read twice, a financial year's start often. */
const CACHE_LIMIT = 500;
const MINUTE_MS = 60_000;

const unavailable = (details?: Record<string, unknown>) =>
  new AppError('SETTINGS_UNAVAILABLE', 503, 'Tax settings cannot be read; try again.', details);

/** A text value from rows already read; anything else is refused (fail closed). */
export function textOf(rows: ReadonlyMap<string, SettingValue>, key: string): string {
  const value = rows.get(key)?.value;
  if (typeof value !== 'string') throw invalid(key);
  return value;
}

/**
 * {Brand}'s legal entity from rows already read (`brand.legal.*`); a value that does not fit its
 * field is refused, so no invoice is issued under a malformed GSTIN.
 */
export function issuerOf(rows: ReadonlyMap<string, SettingValue>): PlatformIssuer {
  return Object.fromEntries(
    BRAND_LEGAL_KEYS.map((key) => {
      const value = rows.get(key)?.value;
      if (!fitsBrandField(key as BrandSettingKey, value)) throw invalid(key);
      return [ISSUER_FIELDS[key]!, value];
    }),
  ) as unknown as PlatformIssuer;
}

/** The issuing registration and whether it is the head office's (its series has no suffix). */
export interface StateIssuer {
  issuer: PlatformIssuer;
  /** The head office's registration: the default-scope GSTIN in force. */
  headOffice: boolean;
}

/**
 * C5: from the head office's rows and a state's (read in scope `state:<code>`), the registration
 * that issues: the state's when its GSTIN is that state's, else the head office's.
 */
export function issuerFor(
  head: ReadonlyMap<string, SettingValue>,
  state: ReadonlyMap<string, SettingValue> | null,
  stateCode: string | null | undefined,
): StateIssuer {
  const office = issuerOf(head);
  if (!state || !stateCode) return { issuer: office, headOffice: true };
  const there = issuerOf(state);
  if (!there.gstin.startsWith(stateCode) || there.gstin === office.gstin) {
    return { issuer: office, headOffice: true };
  }
  // M1: a state's registration prints its own place of business, never the head office's.
  const address = 'brand.legal.address';
  if (!state.get(address)?.rowId || state.get(address)?.rowId === head.get(address)?.rowId) {
    throw new AppError(
      'REGISTRATION_INCOMPLETE',
      503,
      `The platform's GSTIN for state ${stateCode} has no address of its own; nothing is issued from it until it has.`,
      { stateCode },
    );
  }
  return { issuer: there, headOffice: false };
}

/** An amount in paise from rows already read. */
export function paiseOf(rows: ReadonlyMap<string, SettingValue>, key: string): bigint {
  const value = rows.get(key)?.value;
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw invalid(key);
  return BigInt(value);
}

export function createSettingsReader(deps: { source: SettingsSource; clock: { now(): Date } }) {
  const cache = new Map<string, SettingValue>();

  /**
   * Each key's value and row at `at`, per key from the cache where it can be. shortcut: values are
   * read at the start of `at`'s minute, so a row starting mid-minute is seen up to a minute late;
   * caching "in force until the next change" needs core-api's values route to give that instant.
   */
  async function rows(
    keys: readonly string[],
    at: Date,
    scope?: string,
  ): Promise<Map<string, SettingValue>> {
    const minute = new Date(Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS);
    const id = (key: string) => `${key}@${minute.toISOString()}${scope ? `#${scope}` : ''}`;
    const found = new Map<string, SettingValue>();
    const wanted: string[] = [];
    for (const key of new Set(keys)) {
      const hit = cache.get(id(key));
      if (hit) found.set(key, hit);
      else wanted.push(key);
    }
    if (wanted.length === 0) return found;
    let answer: SettingValue[];
    try {
      answer = await (scope ? deps.source(wanted, minute, scope) : deps.source(wanted, minute));
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable();
    }
    for (const value of answer) if (wanted.includes(value.key)) found.set(value.key, value);
    const missing = wanted.filter((k) => !found.has(k));
    if (missing.length > 0) throw unavailable({ missing });
    // Only an instant already past is final; a later one may still gain a row.
    if (minute <= deps.clock.now()) {
      for (const key of wanted) {
        if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
        cache.set(id(key), found.get(key)!);
      }
    }
    return found;
  }

  return {
    rows,
    async text(key: string, at: Date, scope?: string): Promise<string> {
      return textOf(await rows([key], at, scope), key);
    },
    async paise(key: string, at: Date): Promise<bigint> {
      return paiseOf(await rows([key], at), key);
    },
    /** {Brand}'s legal entity in force at `at`: the issuer on that date's invoices (C3). */
    async issuer(at: Date): Promise<PlatformIssuer> {
      return issuerOf(await rows(SETTING_KEYS.legal, at));
    },
    /**
     * {Brand}'s registration that issues for a supply in `stateCode` (cities.md C5): the state's
     * own when one is in force at `at`, else the head office's (an inter-state supply from it).
     */
    async issuerIn(at: Date, stateCode: string | null | undefined): Promise<StateIssuer> {
      return issuerFor(
        await rows(SETTING_KEYS.legal, at),
        stateCode ? await rows(SETTING_KEYS.legal, at, `state:${stateCode}`) : null,
        stateCode,
      );
    },
    /**
     * Whether {Brand}'s registration in `stateCode` e-invoices at `at` (adaptability.md §4.4): its
     * `tax.einvoice.applicable_from` (the state's row, else the default's) and the kinds it covers.
     */
    async einvoiceRules(at: Date, stateCode: string): Promise<EInvoiceRules> {
      const [from, kinds] = await Promise.all([
        rows([EINVOICE_KEYS.applicableFrom], at, `state:${stateCode}`),
        rows([EINVOICE_KEYS.documentKinds], at),
      ]);
      return einvoiceRulesOf(new Map([...from, ...kinds]));
    },
    /** A series' prefix and the number layout, read at the start of the financial year. */
    async series(kind: string, fyStart: Date): Promise<{ prefix: string; pattern: string }> {
      const keys = [SETTING_KEYS.prefix(kind), SETTING_KEYS.seriesPattern];
      const map = await rows(keys, fyStart);
      return { prefix: textOf(map, keys[0]!), pattern: textOf(map, keys[1]!) };
    },
  };
}

const invalid = (key: string) =>
  new AppError('SETTINGS_UNAVAILABLE', 503, `The setting ${key} has an unexpected value.`, {
    key,
  });

export type SettingsReader = ReturnType<typeof createSettingsReader>;

/** Where core-api is not configured: every read fails, so nothing is issued with a guess. */
export const unavailableSettings: SettingsSource = async () => {
  throw unavailable();
};
