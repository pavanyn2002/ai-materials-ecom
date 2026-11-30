// The payout provider for workers' wages (wage-payouts.md §6; FN TP-04): a port each company's
// provider (a bank's API, a payouts product) will implement in the next version, and the mock that
// ships. The business's own payout account at the provider pays; nothing passes through a hold.

export type WageBeneficiaryDetails =
  | { method: 'upi'; vpa: string }
  | { method: 'bank'; accountNumber: string; ifsc: string; holderName: string };

export interface WagePayoutResult {
  status: 'processing' | 'paid' | 'failed';
  providerRef: string;
  failureCode?: string | undefined;
}

export interface WagePayoutProvider {
  readonly name: string;
  /** Registers the details as the business's beneficiary at the provider. */
  register(payerRef: string, details: WageBeneficiaryDetails): Promise<{ providerRef: string }>;
  /** Pays once per `key` (a retry with the key answers the same payout). */
  pay(input: {
    key: string;
    payerRef: string;
    beneficiaryRef: string;
    amountPaise: bigint;
    /** The account or UPI id, opened only for this call. */
    details: WageBeneficiaryDetails;
  }): Promise<WagePayoutResult>;
}

/** The number or UPI id the mock fails, for tests and demos (D8). */
const FAILS = /0000(@|$)/;

/** Pays at once, and fails details ending in 0000 with `ACCOUNT_INVALID`; keyed replays. */
export class MockWagePayouts implements WagePayoutProvider {
  readonly name = 'mock';
  private readonly paid = new Map<string, WagePayoutResult>();
  private sequence = 0;

  async register(): Promise<{ providerRef: string }> {
    this.sequence += 1;
    return { providerRef: `mock_ben_${this.sequence}` };
  }

  async pay(input: Parameters<WagePayoutProvider['pay']>[0]): Promise<WagePayoutResult> {
    const prior = this.paid.get(input.key);
    if (prior) return prior;
    const target = input.details.method === 'upi' ? input.details.vpa : input.details.accountNumber;
    this.sequence += 1;
    const result: WagePayoutResult = FAILS.test(target)
      ? {
          status: 'failed',
          providerRef: `mock_pay_${this.sequence}`,
          failureCode: 'ACCOUNT_INVALID',
        }
      : { status: 'paid', providerRef: `mock_pay_${this.sequence}` };
    this.paid.set(input.key, result);
    return result;
  }
}
