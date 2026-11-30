// Independent assessments' rules (docs/design/dispute-assessment.md A4, A6, D3, D4): who bears the
// fee for each finding, and the moves an assessment may make. Pure: integer paise, no I/O.
import { stateMachine } from '@platform/kernel';

export const ASSESSMENT_STATUSES = ['ordered', 'reported', 'cancelled'] as const;
export type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];

export const AT_FAULT = ['vendor', 'customer', 'shared', 'neither'] as const;
export type AtFault = (typeof AT_FAULT)[number];

/** A6: an ordered assessment is reported or cancelled, once; both are final. */
export const ASSESSMENT = stateMachine<AssessmentStatus>('dispute_assessment', {
  ordered: ['reported', 'cancelled'],
  reported: [],
  cancelled: [],
});

export interface FeeShares {
  vendorPaise: bigint;
  customerPaise: bigint;
  /** What the platform bears: the fee less both sides' shares. */
  platformPaise: bigint;
}

/**
 * A4: the side found at fault bears the fee; on shared fault half each, the customer's half
 * rounded down (D3); when neither is at fault the platform bears it (D4). The shares add up to
 * the fee.
 */
export function feeShares(feePaise: bigint, atFault: AtFault): FeeShares {
  if (feePaise < 0n) throw new Error('a fee is never negative');
  switch (atFault) {
    case 'vendor':
      return { vendorPaise: feePaise, customerPaise: 0n, platformPaise: 0n };
    case 'customer':
      return { vendorPaise: 0n, customerPaise: feePaise, platformPaise: 0n };
    case 'shared': {
      const customerPaise = feePaise / 2n;
      return { vendorPaise: feePaise - customerPaise, customerPaise, platformPaise: 0n };
    }
    case 'neither':
      return { vendorPaise: 0n, customerPaise: 0n, platformPaise: feePaise };
  }
}
