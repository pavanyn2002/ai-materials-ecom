// The EMI calculator's amount (/calculator, TF-UI-10): whole rupees from `?amount=`, within the
// range the page offers, as paise for core-api's EMI options. Nothing is worked out here: the plans
// and their figures come from core-api, which reads them from the payment aggregator's banks.

/** The smallest amount the calculator takes: below it banks offer no EMI. */
export const CALCULATOR_MIN_RUPEES = 1_000;
/** The largest: a project's whole contract, not a single purchase, is the most it is asked about. */
export const CALCULATOR_MAX_RUPEES = 1_00_00_000;

export type CalculatorAmount =
  { kind: 'none' } | { kind: 'invalid' } | { kind: 'ok'; rupees: number; paise: bigint };

/** `?amount=`: digits with optional commas or spaces; anything else, or out of range, is invalid. */
export function calculatorAmount(value: string | undefined): CalculatorAmount {
  const text = value?.trim() ?? '';
  if (text === '') return { kind: 'none' };
  const digits = text.replace(/[,\s]/g, '');
  if (!/^[1-9]\d{0,9}$/.test(digits)) return { kind: 'invalid' };
  const rupees = Number(digits);
  if (rupees < CALCULATOR_MIN_RUPEES || rupees > CALCULATOR_MAX_RUPEES) return { kind: 'invalid' };
  return { kind: 'ok', rupees, paise: BigInt(rupees) * 100n };
}
