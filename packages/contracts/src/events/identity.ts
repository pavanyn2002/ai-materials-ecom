// Identity events. Data carries ids only, never phone, email or names (docs/design/identity.md §6).
import { z } from 'zod';
import { defineEvent } from './define-event';

export const UserCreatedV1 = defineEvent(
  'identity.user.created.v1',
  z.object({
    userId: z.string().startsWith('usr_'),
    signupMethod: z.enum(['phone_otp', 'email_otp']),
  }),
);

export const SessionCreatedV1 = defineEvent(
  'identity.session.created.v1',
  z.object({
    sessionId: z.string().startsWith('ses_'),
    userId: z.string().startsWith('usr_'),
    kind: z.enum(['user', 'staff']),
  }),
);

export const SessionRevokedV1 = defineEvent(
  'identity.session.revoked.v1',
  z.object({
    sessionId: z.string().startsWith('ses_'),
    userId: z.string().startsWith('usr_'),
    reason: z.enum(['logout', 'user_revoked', 'staff_revoked', 'suspended', 'member_removed']),
  }),
);

export const OrgCreatedV1 = defineEvent(
  'identity.org.created.v1',
  z.object({
    orgId: z.string().startsWith('org_'),
    kind: z.enum(['household', 'vendor', 'seller', 'trade_buyer', 'platform']),
    createdBy: z.string().startsWith('usr_'),
  }),
);

export const MembershipChangedV1 = defineEvent(
  'identity.membership.changed.v1',
  z.object({
    membershipId: z.string().startsWith('mem_'),
    orgId: z.string().startsWith('org_'),
    /** Null while an invitation is pending. */
    userId: z.string().startsWith('usr_').nullable(),
    change: z.enum(['invited', 'joined', 'declined', 'role_changed', 'removed']),
    role: z.string(),
  }),
);

export const ConsentRecordedV1 = defineEvent(
  'identity.consent.recorded.v1',
  z.object({
    userId: z.string().startsWith('usr_'),
    purpose: z.enum(['account', 'transactional', 'marketing', 'analytics', 'personalisation']),
    granted: z.boolean(),
  }),
);
