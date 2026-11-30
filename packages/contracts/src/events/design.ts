// Design and architecture events (core-api design module, docs/design/design-architecture.md §5,
// FG-10). Ids and states only: never a brief, a title, a note or a file.
import { z } from 'zod';
import { defineEvent } from './define-event';

export const DESIGN_ENGAGEMENT_STATES = [
  'requested',
  'proposed',
  'active',
  'completed',
  'declined',
  'cancelled',
] as const;

const Parties = {
  engagementId: z.string().startsWith('dgn_'),
  customerId: z.string().startsWith('usr_'),
  designerOrgId: z.string().startsWith('org_'),
};

/**
 * An engagement moved (handoff-notifications.md H3): the customer asked, the designer proposed,
 * the customer accepted, either side ended it, or the customer completed it. Once per move, in its
 * transaction; `by` says which side moved it so the other side is the one told.
 */
export const DesignEngagementMovedV1 = defineEvent(
  'design.engagement.moved.v1',
  z.object({
    ...Parties,
    /** Null for a new request. */
    from: z.enum(DESIGN_ENGAGEMENT_STATES).nullable(),
    to: z.enum(DESIGN_ENGAGEMENT_STATES),
    by: z.enum(['customer', 'designer']),
  }),
);

/**
 * A deliverable's version went to the customer for review, or the customer approved it or sent it
 * back (handoff-notifications.md H3). Never the reason the customer gave.
 */
export const DesignVersionMovedV1 = defineEvent(
  'design.version.moved.v1',
  z.object({
    ...Parties,
    versionId: z.string().startsWith('dvn_'),
    to: z.enum(['submitted', 'approved', 'changes_requested']),
  }),
);
