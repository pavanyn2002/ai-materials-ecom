// Package pricing (docs/design/packages.md §4, K1, K3): each line is rate × quantity, half-up,
// and the total is Pricing's service-quote total. Pure, so tested without a database.
import { AppError } from '@platform/kernel';
import { levyLineWire, PRICING_VERSION, priceServiceQuote, type LevyCharge } from '../pricing';
import type { cataloguePackages } from './schema';

type Package = typeof cataloguePackages.$inferSelect;

/** A measured quantity as customers give it: up to two decimals. */
export const MEASURED = /^\d{1,6}(\.\d{1,2})?$/;
/** A line's share per measured unit: up to three decimals. */
export const PER_UNIT = /^\d{1,4}(\.\d{1,3})?$/;

export interface PricingInputs {
  /** The platform rate in force for each work item in the city. */
  rates: ReadonlyMap<string, { rateId: string; ratePaise: bigint }>;
  workItems: ReadonlyMap<string, { name: string; unit: string }>;
  /** Null when the service cannot be priced (archived, or no GST rate for its SAC code). */
  sacRateBps: number | null;
  /**
   * The levies besides GST on its SAC (adaptability.md §4.2; R3-15): absent or empty as shipped;
   * null when one applies and has no rate, so the package is not offered (K3).
   */
  levies?: readonly LevyCharge[] | null | undefined;
  at: Date;
}

/** A decimal string as an integer number of 10^-places units. */
const scaled = (value: string, places: number): bigint => {
  const [whole = '0', fraction = ''] = value.split('.');
  return (
    BigInt(whole) * 10n ** BigInt(places) + BigInt(fraction.padEnd(places, '0').slice(0, places))
  );
};
const unscaled = (value: bigint, places: number): string => {
  const base = 10n ** BigInt(places);
  const fraction = (value % base).toString().padStart(places, '0').replace(/0+$/, '');
  return fraction ? `${value / base}.${fraction}` : String(value / base);
};

/** `q × perUnit`, exact: two decimals times three is at most five. */
export function lineQuantity(quantity: string, perUnit: string): string {
  return unscaled(scaled(quantity, 2) * scaled(perUnit, 3), 5);
}

/** K1: `rate × q × perUnit`, half-up to the paisa, from the exact quantity. */
export function packageLineAmount(ratePaise: bigint, quantity: string, perUnit: string): bigint {
  return (ratePaise * scaled(quantity, 2) * scaled(perUnit, 3) + 50_000n) / 100_000n;
}

/** K3: offered in a city only when the service can be priced and every line has a rate there. */
export const offeredWith = (
  pkg: Package,
  inputs: Pick<PricingInputs, 'rates' | 'sacRateBps' | 'levies'>,
) =>
  inputs.sacRateBps !== null &&
  inputs.levies !== null &&
  pkg.lines.every((line) => inputs.rates.has(line.workItemId));

export function checkQuantity(pkg: Package, quantity: string): void {
  if (!MEASURED.test(quantity)) {
    throw new AppError('QUANTITY_INVALID', 422, 'Give the quantity with at most two decimals.');
  }
  const q = scaled(quantity, 2);
  if (q < scaled(pkg.minQuantity, 2) || q > scaled(pkg.maxQuantity, 2)) {
    throw new AppError(
      'QUANTITY_OUT_OF_RANGE',
      422,
      `Choose between ${pkg.minQuantity} and ${pkg.maxQuantity} ${pkg.unit}.`,
    );
  }
}

/** K1: the package's price for a quantity in a city, as the snapshot a quote freezes (§4). */
export function pricePackage(pkg: Package, city: string, quantity: string, inputs: PricingInputs) {
  checkQuantity(pkg, quantity);
  if (!offeredWith(pkg, inputs)) {
    throw new AppError('PACKAGE_NOT_OFFERED', 422, `This package is not offered in ${city} yet.`);
  }
  const lines = pkg.lines.map((line) => {
    const rate = inputs.rates.get(line.workItemId)!;
    const item = inputs.workItems.get(line.workItemId);
    return {
      workItemId: line.workItemId,
      name: item?.name ?? null,
      unit: item?.unit ?? null,
      quantity: lineQuantity(quantity, line.perUnit),
      rateId: rate.rateId,
      ratePaise: String(rate.ratePaise),
      amountPaise: packageLineAmount(rate.ratePaise, quantity, line.perUnit),
    };
  });
  // The customer total does not depend on the vendor's GST registration (§4).
  const totals = priceServiceQuote({
    lineAmountsPaise: lines.map((l) => l.amountPaise),
    gstClassification: 'registered',
    sacRateBps: BigInt(inputs.sacRateBps!),
    interstate: false,
    ...(inputs.levies?.length ? { levies: inputs.levies } : {}),
  });
  return {
    pricingVersion: PRICING_VERSION,
    pricedAt: inputs.at.toISOString(),
    packageId: pkg.id,
    packageVersion: pkg.version,
    packageName: pkg.name,
    serviceCode: pkg.serviceCode,
    city,
    quantity,
    unit: pkg.unit,
    lines: lines.map((l) => ({ ...l, amountPaise: String(l.amountPaise) })),
    sacRateBps: inputs.sacRateBps!,
    totals: {
      taxablePaise: String(totals.taxablePaise),
      gstPaise: String(totals.gstPaise),
      cgstPaise: String(totals.cgstPaise),
      sgstPaise: String(totals.sgstPaise),
      totalPaise: String(totals.totalPaise),
      // R3-15: its levies besides GST, in the total; absent as shipped. A snapshot with one is
      // shown, never booked: a quick job's money carries GST alone (`totalsOf` refuses it).
      ...(totals.levies
        ? {
            levies: totals.levies.map(levyLineWire),
            levyPaise: String(totals.levyPaise ?? 0n),
          }
        : {}),
    },
  };
}

export type PackageSnapshot = ReturnType<typeof pricePackage>;
