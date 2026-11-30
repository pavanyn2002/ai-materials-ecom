// MoneyField's conversions (ADR-0025 D5), in a module with no client code, so a server page can
// use them too.
import { Money } from '@platform/kernel';

/** Rupees for the field: NaN (empty) for no amount. */
export function paiseToRupees(paise: bigint | null | undefined): number {
  return paise === null || paise === undefined ? Number.NaN : Number(paise) / 100;
}

/** Paise from the field's rupees, rounded to the paisa through its two-decimal string. */
export function rupeesToPaise(rupees: number): bigint | null {
  return Number.isFinite(rupees) ? Money.ofRupees(rupees.toFixed(2)).amountPaise : null;
}
