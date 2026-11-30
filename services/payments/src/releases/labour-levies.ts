// Labour levies at Payments (plan TC-07; docs/design/adaptability.md §4.3.1): what a
// release owes a labour welfare board, on the withholding-head model. Each levy is a head code whose
// switch, rate, base, bearer and scope live on core-api's register (`tax.labour_levy.*` at scope
// `head:<code>`). Every levy ships OFF: while none is on, a breakdown carries no levy, nothing here
// adds a line, and every posting is what it was. When one is on, the release must carry it exactly
// (rate on base, half-up to the paisa) wherever it falls, and it posts to `labour_levy_payable`:
// deducted from the vendor's payout when the vendor bears it, or as the platform's own expense
// (`labour_levy_expense`) when the platform does. A levy Payments cannot place (one borne by the
// customer, or one whose definition it cannot read) is held for Finance, never posted. Pure.
import { AppError, Money } from '@platform/kernel';
import type { EntryLine } from '../ledger/journal';
import { HEAD_CODE } from './withholding';

/** core-api's keys (`pricing/labour-levies.ts`): the list at `default`, the rest per levy. */
export const LABOUR_LEVY_KEYS = {
  heads: 'tax.labour_levy.heads',
  enabled: 'tax.labour_levy.enabled',
  rate: 'tax.labour_levy.rate_bps',
  base: 'tax.labour_levy.base',
  bearer: 'tax.labour_levy.bearer',
  purposes: 'tax.labour_levy.payout_kinds',
  services: 'tax.labour_levy.service_codes',
  states: 'tax.labour_levy.states',
  individualsOnly: 'tax.labour_levy.individuals_only',
} as const;

/** What Payments reads of each levy listed, in one read at its scope. */
export const LEVY_DEFINITION_KEYS = [
  LABOUR_LEVY_KEYS.enabled,
  LABOUR_LEVY_KEYS.rate,
  LABOUR_LEVY_KEYS.base,
  LABOUR_LEVY_KEYS.bearer,
  LABOUR_LEVY_KEYS.purposes,
  LABOUR_LEVY_KEYS.services,
  LABOUR_LEVY_KEYS.states,
  LABOUR_LEVY_KEYS.individualsOnly,
] as const;

/** Chart v7: owed to the welfare boards (by levy role), and the platform's own share of it. */
export const LABOUR_LEVY_PAYABLE = 'labour_levy_payable';
export const LABOUR_LEVY_EXPENSE = 'labour_levy_expense';
/** The role a levy's postings carry, so its balance and its remittance are read by code. */
export const labourLevyRole = (code: string) => `lab:${code}`;

const BASES = ['taxable_value', 'supply'] as const;
type Bearer = 'platform' | 'vendor' | 'customer';

/** One levy on a release, as the breakdown carries it. */
export interface LabourLevy {
  head: string;
  basePaise: bigint;
  rateBps: bigint;
  amountPaise: bigint;
  bearer: 'platform' | 'vendor';
}

/** What core-api says the release is, for the levies; Payments has the purpose and the state. */
export interface LabourLevyScope {
  serviceCode: string;
  payeeIndividual: boolean;
}

/** A levy that is on at the release's instant, as the register defines it. */
export interface LabourLevyDefinition {
  code: string;
  rateBps: bigint;
  base: (typeof BASES)[number];
  bearer: Bearer;
  purposes: readonly string[];
  serviceCodes: readonly string[];
  states: readonly string[];
  individualsOnly: boolean;
}

const invalid = (line: string, message: string) =>
  new AppError('BREAKDOWN_INVALID_LINE', 422, message, { line });

const stringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string');

/**
 * A levy's definition from its register values, null when it is off, or why it cannot be placed
 * (held for Finance): a value this release does not know, or the customer as bearer.
 */
export function levyDefinitionOf(
  code: string,
  values: ReadonlyMap<string, unknown>,
): LabourLevyDefinition | null | { held: string } {
  const enabled = values.get(LABOUR_LEVY_KEYS.enabled);
  if (enabled === false) return null;
  if (enabled !== true) return { held: 'whether it is on is not readable' };
  const rate = values.get(LABOUR_LEVY_KEYS.rate);
  const base = values.get(LABOUR_LEVY_KEYS.base);
  const bearer = values.get(LABOUR_LEVY_KEYS.bearer);
  const purposes = values.get(LABOUR_LEVY_KEYS.purposes);
  const services = values.get(LABOUR_LEVY_KEYS.services);
  const states = values.get(LABOUR_LEVY_KEYS.states);
  const individuals = values.get(LABOUR_LEVY_KEYS.individualsOnly);
  if (typeof rate !== 'number' || !Number.isSafeInteger(rate) || rate <= 0 || rate > 10_000) {
    return { held: `its rate ${String(rate)} is not one it can be on with` };
  }
  if (!BASES.includes(base as (typeof BASES)[number])) {
    return { held: `its base ${String(base)} is not one this release knows` };
  }
  if (bearer !== 'platform' && bearer !== 'vendor') {
    return { held: `it is borne by ${String(bearer)}, which the platform cannot collect` };
  }
  if (!stringList(purposes) || !stringList(services) || !stringList(states)) {
    return { held: 'its scope is not readable' };
  }
  if (typeof individuals !== 'boolean') return { held: 'its payees are not readable' };
  return {
    code,
    rateBps: BigInt(rate),
    base: base as (typeof BASES)[number],
    bearer,
    purposes,
    serviceCodes: services,
    states,
    individualsOnly: individuals,
  };
}

/** Whether a levy that is on falls on a release of this purpose, place, service and payee. */
export function levyApplies(
  levy: LabourLevyDefinition,
  release: {
    purpose: string;
    stateCode: string | undefined;
    serviceCode: string;
    payeeIndividual: boolean;
  },
): boolean {
  return (
    levy.purposes.includes(release.purpose) &&
    (levy.serviceCodes.length === 0 || levy.serviceCodes.includes(release.serviceCode)) &&
    (levy.states.length === 0 ||
      (release.stateCode !== undefined && levy.states.includes(release.stateCode))) &&
    (!levy.individualsOnly || release.payeeIndividual)
  );
}

// --- Wire -----------------------------------------------------------------------------------

/** In a fixed field order, so the breakdown's hash is stable. */
export const labourLevyToWire = (l: LabourLevy): Record<string, string> => ({
  head: l.head,
  basePaise: l.basePaise.toString(),
  rateBps: l.rateBps.toString(),
  amountPaise: l.amountPaise.toString(),
  bearer: l.bearer,
});

const PAISE = /^(0|[1-9]\d{0,14})$/;

export function labourLevyFromWire(wire: Readonly<Record<string, unknown>>): LabourLevy {
  const paise = (field: string): bigint => {
    const value = wire[field];
    if (typeof value !== 'string' || !PAISE.test(value)) {
      throw invalid(`labourLevies.${field}`, `${field} must be a whole number of paise.`);
    }
    return BigInt(value);
  };
  const head = wire.head;
  if (typeof head !== 'string' || !HEAD_CODE.test(head)) {
    throw invalid('labourLevies.head', 'A labour levy names its code.');
  }
  const bearer = wire.bearer;
  if (bearer !== 'platform' && bearer !== 'vendor') {
    throw invalid('labourLevies.bearer', `${head}: borne by the platform or the vendor.`);
  }
  return {
    head,
    basePaise: paise('basePaise'),
    rateBps: paise('rateBps'),
    amountPaise: paise('amountPaise'),
    bearer,
  };
}

// --- Checks ---------------------------------------------------------------------------------

const pct = (paise: bigint, bps: bigint): bigint =>
  Money.percentage(Money.ofPaise(paise), bps).amountPaise;

/** The fields of a breakdown the levies are checked against. */
export interface LevyInput {
  supplyPaise: bigint;
  supplyTaxablePaise: bigint;
  customerStateCode?: string | undefined;
  labourLevies?: readonly LabourLevy[] | undefined;
  labourLevyScope?: LabourLevyScope | undefined;
}

/**
 * The levies a breakdown sent, against those on at the release (`on`, read by `releases.ts`):
 * each once, each on and falling on this release, at its rate on its base and borne as defined;
 * and every levy on that falls on it present, so nothing is under-collected. A breakdown priced
 * without the levies' scope (before a levy was switched on) is refused wherever a levy on could
 * fall on its purpose: core-api prices it again. With every levy off, a breakdown that sends none
 * passes untouched.
 */
export function checkLabourLevies(
  b: LevyInput,
  ctx: { purpose?: string | undefined; on?: readonly LabourLevyDefinition[] | undefined },
): LabourLevy[] {
  const sent = b.labourLevies ?? [];
  const on = ctx.on ?? [];
  const byCode = new Map<string, LabourLevy>();
  for (const l of sent) {
    if (byCode.has(l.head)) throw invalid('labourLevies.head', `${l.head} appears twice.`);
    byCode.set(l.head, l);
    if (!on.some((d) => d.code === l.head)) {
      throw new AppError(
        'LABOUR_LEVY_NOT_IN_FORCE',
        422,
        `Labour levy ${l.head} is not in force at the release; price it again.`,
        { head: l.head },
      );
    }
  }
  const purpose = ctx.purpose;
  const couldFall = on.filter((d) => purpose !== undefined && d.purposes.includes(purpose));
  const scope = b.labourLevyScope;
  if (!scope) {
    if (couldFall.length > 0 || sent.length > 0) {
      throw new AppError(
        'LABOUR_LEVY_SCOPE_MISSING',
        422,
        `Labour levy ${(couldFall[0] ?? on[0])?.code ?? sent[0]!.head} is in force for this kind of payout; price it again.`,
        { head: couldFall[0]?.code ?? sent[0]?.head },
      );
    }
    return [];
  }
  const release = { purpose: purpose ?? '', stateCode: b.customerStateCode, ...scope };
  for (const levy of on) {
    const applies = levyApplies(levy, release);
    const l = byCode.get(levy.code);
    if (!applies) {
      if (l) throw invalid('labourLevies.head', `${levy.code} does not fall on this release.`);
      continue;
    }
    if (!l) {
      throw new AppError(
        'LABOUR_LEVY_MISSING',
        422,
        `Labour levy ${levy.code} is in force and falls on this release; price it again.`,
        { head: levy.code },
      );
    }
    const base = levy.base === 'supply' ? b.supplyPaise : b.supplyTaxablePaise;
    if (l.basePaise !== base) {
      throw invalid('labourLevies.basePaise', `${l.head}: the base is the supply’s ${levy.base}.`);
    }
    if (l.rateBps !== levy.rateBps) {
      throw invalid('labourLevies.rateBps', `${l.head}: the rate in force is ${levy.rateBps} bps.`);
    }
    const due = pct(base, levy.rateBps);
    if (l.amountPaise !== due) {
      throw invalid(
        'labourLevies.amountPaise',
        `${l.head}: ${levy.rateBps} bps of the base is ${due} paise.`,
      );
    }
    if (l.bearer !== levy.bearer) {
      throw invalid('labourLevies.bearer', `${l.head} is borne by the ${levy.bearer}.`);
    }
  }
  return [...sent];
}

/** What the vendor bears: deducted from its payout. */
export const vendorBorneOf = (levies: readonly LabourLevy[]): bigint =>
  levies.filter((l) => l.bearer === 'vendor').reduce((sum, l) => sum + l.amountPaise, 0n);

/**
 * The levies' lines (chart v7), each under its code's role and the payee's party: owed to the
 * board in `labour_levy_payable`; out of the vendor's payout when it bears the levy, else the
 * platform's own expense. Balanced by themselves (platform) or by the payout they reduce (vendor).
 */
export function labourLevyLines(levies: readonly LabourLevy[], payeeRef: string): EntryLine[] {
  return levies
    .filter((l) => l.amountPaise !== 0n)
    .flatMap((l): EntryLine[] => {
      const role = labourLevyRole(l.head);
      const owed: EntryLine = {
        account: LABOUR_LEVY_PAYABLE,
        amount: Money.ofPaise(-l.amountPaise),
        role,
        partyRef: payeeRef,
      };
      if (l.bearer === 'vendor') return [owed];
      return [
        {
          account: LABOUR_LEVY_EXPENSE,
          amount: Money.ofPaise(l.amountPaise),
          role,
          partyRef: payeeRef,
        },
        owed,
      ];
    });
}
