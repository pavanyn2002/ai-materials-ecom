// Labour levies (plan TC-07; docs/design/adaptability.md §4.3.1): levies on the work done
// through the platform, owed to a labour welfare board rather than withheld as tax, on the
// withholding-head model. Each levy is a head code whose rate, base, scope, bearer, period and
// citation are dated, two-person statutory rows at scope `head:<code>` (`labour-levies.ts`), and
// each is OFF until a lawyer confirms it: while no levy is on, nothing here runs and no breakdown,
// preview or posting changes. How a levy is computed is this one kind, in code: its rate on its
// base, half-up to the paisa (as `Money.percentage`, the ledger's rounding). Pure.
import { AppError, Money } from '@platform/kernel';

/** The Karnataka platform-based gig workers' welfare fee (on payouts to gig workers). */
export const KA_GIG_WELFARE = 'KA_GIG_WELFARE';
/** The building and construction workers' cess (Code on Social Security 2020 s.100). */
export const BOCW_CESS = 'BOCW_CESS';
/** The Code's aggregator contribution for gig and platform workers (s.114(4)): not notified. */
export const SSC_PLATFORM = 'SSC_PLATFORM';
export const LABOUR_LEVY_CODES = [KA_GIG_WELFARE, BOCW_CESS, SSC_PLATFORM] as const;

/**
 * The payouts a levy may fall on, by Payments' hold purpose: a project's milestone, a quick job and
 * a booking pay for work a vendor did. Sellers' orders (goods) and payment links (the vendor's own
 * customers, outside the platform's work) carry no labour levy.
 */
export const LABOUR_LEVY_PURPOSES = ['milestone', 'quick_job', 'enquiry_booking'] as const;
export type LabourLevyPurpose = (typeof LABOUR_LEVY_PURPOSES)[number];

/**
 * Who bears a levy: the platform (an expense of its own, the payee's payout unchanged), the vendor
 * (deducted from its payout, as a withholding) or the customer. Collecting a levy from customers
 * is not built: a levy on with the customer as bearer is refused by the register (`labour-levies.ts`).
 */
export const LABOUR_LEVY_BEARERS = ['platform', 'vendor', 'customer'] as const;
export type LabourLevyBearer = (typeof LABOUR_LEVY_BEARERS)[number];

/** What the rate is applied to: the supply's taxable value (excluding GST), or the whole supply. */
export const LABOUR_LEVY_BASES = ['taxable_value', 'supply'] as const;
export type LabourLevyBase = (typeof LABOUR_LEVY_BASES)[number];

/** How often what a levy accumulated is remitted (the report itself reads a quarter at a time). */
export const LABOUR_LEVY_PERIODS = ['monthly', 'quarterly', 'yearly'] as const;
export type LabourLevyPeriod = (typeof LABOUR_LEVY_PERIODS)[number];

/** A levy that is on, as a release is priced with it, at the release's instant. */
export interface LabourLevy {
  code: string;
  rateBps: bigint;
  base: LabourLevyBase;
  bearer: LabourLevyBearer;
  purposes: readonly LabourLevyPurpose[];
  /** The catalogue services it falls on; empty: every service of those purposes. */
  serviceCodes: readonly string[];
  /** The places of supply (GST state codes) it falls on; empty: every state. */
  states: readonly string[];
  /** Only payouts to individuals (a gig worker is a person, not a firm). */
  individualsOnly: boolean;
}

/** What a release is, for the levies: the payout, its service, its place and its payee. */
export interface LabourLevyScope {
  purpose: LabourLevyPurpose;
  serviceCode: string;
  /** The place of supply's GST state code: the release's `customerStateCode`. */
  stateCode: string;
  /** The payee is an individual (or HUF), as its tax facts say. */
  payeeIndividual: boolean;
}

/** One levy on a release, as the breakdown carries it (`labourLevies[]`). */
export interface PricedLabourLevy {
  head: string;
  basePaise: bigint;
  rateBps: bigint;
  amountPaise: bigint;
  /** The customer never: such a levy is not priced. */
  bearer: Exclude<LabourLevyBearer, 'customer'>;
}

/** Whether a levy that is on falls on this release. */
export function labourLevyApplies(levy: LabourLevy, scope: LabourLevyScope): boolean {
  return (
    levy.purposes.includes(scope.purpose) &&
    (levy.serviceCodes.length === 0 || levy.serviceCodes.includes(scope.serviceCode)) &&
    (levy.states.length === 0 || levy.states.includes(scope.stateCode)) &&
    (!levy.individualsOnly || scope.payeeIndividual)
  );
}

const pct = (paise: bigint, bps: bigint): bigint =>
  Money.percentage(Money.ofPaise(paise), bps).amountPaise;

/**
 * Each levy that is on and falls on the release, in the register's order: its rate on its base,
 * half-up to the paisa. A rate outside 0–100%, or a levy borne by the customer (which the register
 * never lets be on), is refused: nothing is priced on a value that could not be meant.
 */
export function priceLabourLevies(
  levies: readonly LabourLevy[],
  scope: LabourLevyScope,
  amounts: { taxablePaise: bigint; supplyPaise: bigint },
): PricedLabourLevy[] {
  return levies
    .filter((levy) => labourLevyApplies(levy, scope))
    .map((levy) => {
      if (levy.rateBps < 0n || levy.rateBps > 10_000n) {
        throw new AppError(
          'PRICING_INPUT_INVALID',
          422,
          `${levy.code}'s rate must be 0 to 10000 basis points.`,
        );
      }
      if (levy.bearer === 'customer') {
        throw new AppError(
          'LABOUR_LEVY_BEARER_UNSUPPORTED',
          422,
          `${levy.code} is borne by the customer, which the platform cannot collect yet.`,
          { head: levy.code },
        );
      }
      const base = levy.base === 'supply' ? amounts.supplyPaise : amounts.taxablePaise;
      return {
        head: levy.code,
        basePaise: base,
        rateBps: levy.rateBps,
        amountPaise: pct(base, levy.rateBps),
        bearer: levy.bearer,
      };
    });
}

/** What the vendor bears: deducted from its payout. */
export const vendorBorne = (levies: readonly PricedLabourLevy[]): bigint =>
  levies.filter((l) => l.bearer === 'vendor').reduce((sum, l) => sum + l.amountPaise, 0n);

/** A levy as Payments takes it: paise as strings, in a fixed field order. */
export const labourLevyWire = (l: PricedLabourLevy) => ({
  head: l.head,
  basePaise: String(l.basePaise),
  rateBps: String(l.rateBps),
  amountPaise: String(l.amountPaise),
  bearer: l.bearer,
});

/** A levy kept as JSON (paise strings) read back: a stored breakdown sent again unchanged. */
export function labourLevyFromStored(stored: Record<string, unknown>): PricedLabourLevy {
  return {
    head: String(stored.head),
    basePaise: BigInt(String(stored.basePaise)),
    rateBps: BigInt(String(stored.rateBps)),
    amountPaise: BigInt(String(stored.amountPaise)),
    bearer: stored.bearer === 'vendor' ? 'vendor' : 'platform',
  };
}
