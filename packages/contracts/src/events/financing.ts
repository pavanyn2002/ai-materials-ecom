// Financing events (core-api financing module, docs/design/financing.md §3). Ids and the outcome
// only: what the customer shared with the lender and the lender's terms never travel.
import { z } from 'zod';
import { defineEvent } from './define-event';

/**
 * The lender decided an application (approved or declined), or an approval lapsed or was
 * withdrawn; once per move.
 */
export const FinancingApplicationDecidedV1 = defineEvent(
  'financing.application.decided.v1',
  z.object({
    applicationId: z.string().startsWith('fin_'),
    customerId: z.string().startsWith('usr_'),
    // A project loan (R2-18) or a trade account's credit line (R2-20, its organisation's id).
    subjectKind: z.enum(['project', 'trade_account']),
    subjectId: z.string(),
    status: z.enum(['approved', 'declined', 'accepted', 'withdrawn', 'expired']),
  }),
);
