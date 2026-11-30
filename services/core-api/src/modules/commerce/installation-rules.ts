// Installation add-on rules (docs/design/installation.md N1, Q2, Q5): a cart line's installed
// quantity in its package's unit, and the cap per checkout. Pure, so tested without a database.

/** Q5: installations per checkout, so its holds stay within Payments' 20 shares. */
export const MAX_INSTALLATIONS = 5;

/** Why a line with an installation package cannot take it now. */
export const INSTALLATION_UNAVAILABLE = [
  'unit_mismatch',
  'too_large',
  'not_offered',
  'trade_buyer',
] as const;
export type InstallationUnavailable = (typeof INSTALLATION_UNAVAILABLE)[number];

/** An installation package as the cart prices it (packages.md §2). */
export interface InstallationPackage {
  id: string;
  name: string;
  serviceCode: string;
  unit: string;
  minQuantity: string;
  maxQuantity: string;
}

const SCALE = 1_000_000_000n;
/** One net-quantity unit (catalogue.md I3) in each work unit it converts to, × 10⁹. */
const FACTORS: Record<string, Record<string, bigint>> = {
  m2: { sqm: SCALE, sqft: 10_763_910_417n },
  m: { rmt: SCALE, rft: 3_280_839_895n },
  cm: { rmt: SCALE / 100n, rft: 32_808_399n },
  mm: { rmt: SCALE / 1000n, rft: 3_280_840n },
  kg: { kg: SCALE },
  g: { kg: SCALE / 1000n },
  l: { litre: SCALE },
  ml: { litre: SCALE / 1000n },
  pcs: { nos: SCALE },
};

/** A decimal string as an integer of `places` decimals (the catalogue's numbers have at most 3). */
function scaled(value: string, places: number): bigint {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(places, '0').slice(0, places));
}

/** Hundredths as the shortest decimal string packages take (`186`, `186.5`, `186.25`). */
function decimal(hundredths: bigint): string {
  const whole = hundredths / 100n;
  const fraction = (hundredths % 100n).toString().padStart(2, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/**
 * N1, Q2: the line's net quantity in the package's unit, rounded up to two decimals and at least
 * the package's minimum. Without a net quantity a line converts only to `nos`, one per piece.
 */
export function installedQuantity(
  line: { quantity: number; netQuantity: string | null; netQuantityUnit: string | null },
  pkg: Pick<InstallationPackage, 'unit' | 'minQuantity' | 'maxQuantity'>,
): { quantity: string } | { unavailable: InstallationUnavailable } {
  let hundredths: bigint;
  if (line.netQuantity === null || line.netQuantityUnit === null) {
    if (pkg.unit !== 'nos') return { unavailable: 'unit_mismatch' };
    hundredths = BigInt(line.quantity) * 100n;
  } else {
    const factor = FACTORS[line.netQuantityUnit]?.[pkg.unit];
    if (factor === undefined) return { unavailable: 'unit_mismatch' };
    // quantity × net (thousandths) × factor (10⁻⁹) is in 10⁻¹²; a hundredth is 10¹⁰ of those.
    const exact = BigInt(line.quantity) * scaled(line.netQuantity, 3) * factor;
    const per = 10_000_000_000n;
    hundredths = (exact + per - 1n) / per;
  }
  const min = scaled(pkg.minQuantity, 2);
  if (hundredths > scaled(pkg.maxQuantity, 2)) return { unavailable: 'too_large' };
  return { quantity: decimal(hundredths < min ? min : hundredths) };
}
