import { z } from 'zod';
import { defineEvent } from './define-event';

/**
 * A referral was rewarded (growth.md §5): both parties' rewards are made. Ids only; Comms looks up
 * whom to tell and what they got.
 */
export const ReferralRewardedV1 = defineEvent(
  'growth.referral.rewarded.v1',
  z.object({
    referralId: z.string().startsWith('rfl_'),
    kind: z.enum(['customer', 'trade', 'vendor']),
    referrerRef: z.string(),
    referredRef: z.string(),
  }),
);

/** A business earned a {Brand} Certified badge (certification.md §5, B6). Ids only. */
export const BadgeIssuedV1 = defineEvent(
  'growth.certification.badge_issued.v1',
  z.object({
    badgeId: z.string().startsWith('cbg_'),
    orgId: z.string().startsWith('org_'),
    courseCode: z.string(),
    expiresAt: z.iso.datetime(),
  }),
);

/** A badge reached its expiry and stopped counting (certification.md §5, B7). Ids only. */
export const BadgeExpiredV1 = defineEvent(
  'growth.certification.badge_expired.v1',
  z.object({
    badgeId: z.string().startsWith('cbg_'),
    orgId: z.string().startsWith('org_'),
    courseCode: z.string(),
  }),
);
