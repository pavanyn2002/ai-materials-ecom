// Vendor & Seller Network events (core-api network module, docs/design/network.md §5,
// docs/design/pro-app.md §5). Ids and statuses only.
import { z } from 'zod';
import { defineEvent } from './define-event';

const PARTY_STATUSES = ['draft', 'in_review', 'verified', 'rejected', 'suspended'] as const;

/** A party moved on its state machine: Ops decided, or the system suspended it. */
export const PartyStatusChangedV1 = defineEvent(
  'network.party.status_changed.v1',
  z.object({
    orgId: z.string().startsWith('org_'),
    /** `trade_buyer` since R1-14 (trade-accounts.md); consumers ignore kinds they do not serve. */
    kind: z.enum(['vendor', 'seller', 'trade_buyer']),
    from: z.enum(PARTY_STATUSES),
    to: z.enum(PARTY_STATUSES),
  }),
);
