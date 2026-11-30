// Identity schema (docs/design/identity.md §2). Tables are unqualified: the identity_rw role's
// search_path puts them in the `identity` schema (ADR-0003).
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export { auditLog } from '@platform/db-kit';
export { consumedEvents, outboxEvents } from '@platform/outbox';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  status: text('status').$type<'active' | 'suspended' | 'deleted'>().notNull().default('active'),
  displayName: text('display_name'),
  locale: text('locale').notNull().default('en-IN'),
  lastActiveAt: ts('last_active_at'),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
  deletedAt: ts('deleted_at'),
});

export const identities = pgTable(
  'identities',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    kind: text('kind').$type<'phone' | 'email'>().notNull(),
    /** AES-256-GCM ciphertext of the normalised value; decrypted only to deliver messages. */
    valueEnc: text('value_enc').notNull(),
    /** HMAC of the normalised value, for lookups. */
    valueHash: text('value_hash').notNull(),
    verifiedAt: ts('verified_at'),
    isPrimary: boolean('is_primary').notNull().default(false),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    // I1: a verified phone or email belongs to at most one user.
    uniqueIndex('identities_verified_value_uq')
      .on(t.valueHash)
      .where(sql`${t.verifiedAt} is not null`),
    index('identities_user_idx').on(t.userId),
  ],
);

export const otpChallenges = pgTable(
  'otp_challenges',
  {
    id: text('id').primaryKey(),
    identityKind: text('identity_kind').$type<'phone' | 'email'>().notNull(),
    valueHash: text('value_hash').notNull(),
    valueEnc: text('value_enc').notNull(),
    purpose: text('purpose').$type<'login' | 'verify_identity' | 'step_up'>().notNull(),
    /** Set for step-up and contact verification: only this user may use the challenge. */
    userId: text('user_id'),
    /** For contact verification: replace the user's existing contacts of this kind. */
    replaceExisting: boolean('replace_existing').notNull().default(false),
    /** HMAC of the code bound to this challenge id; the code itself is never stored. */
    codeDigest: text('code_digest').notNull(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull(),
    expiresAt: ts('expires_at').notNull(),
    consumedAt: ts('consumed_at'),
    lockedAt: ts('locked_at'),
    ipHash: text('ip_hash').notNull(),
    userAgentHash: text('user_agent_hash'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('otp_challenges_value_idx').on(t.valueHash, t.createdAt),
    index('otp_challenges_ip_idx').on(t.ipHash, t.createdAt),
    // The retention purge finds year-old codes by age (src/retention.ts).
    index('otp_challenges_created_idx').on(t.createdAt),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    kind: text('kind').$type<'user' | 'staff'>().notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    activeOrgId: text('active_org_id'),
    issuedAt: ts('issued_at').notNull(),
    lastSeenAt: ts('last_seen_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    absoluteExpiresAt: ts('absolute_expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    revokeReason: text('revoke_reason'),
    /** Last successful step-up (fresh OTP); sensitive account changes need it within 10 minutes. */
    stepUpAt: ts('step_up_at'),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    deviceLabel: text('device_label'),
  },
  (t) => [
    index('sessions_user_idx').on(t.userId),
    // The retention purge finds year-old sessions by age (src/retention.ts).
    index('sessions_issued_idx').on(t.issuedAt),
  ],
);

export const organisations = pgTable('organisations', {
  id: text('id').primaryKey(),
  kind: text('kind')
    .$type<'household' | 'vendor' | 'seller' | 'trade_buyer' | 'platform'>()
    .notNull(),
  legalName: text('legal_name'),
  displayName: text('display_name').notNull(),
  status: text('status').$type<'active' | 'suspended' | 'closed'>().notNull().default('active'),
  createdBy: text('created_by').notNull(),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

export const memberships = pgTable(
  'memberships',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organisations.id),
    userId: text('user_id').references(() => users.id),
    /** A key of ORG_ROLES (src/roles.ts). */
    role: text('role').notNull(),
    status: text('status').$type<'invited' | 'active' | 'removed'>().notNull(),
    invitedBy: text('invited_by'),
    inviteValueHash: text('invite_value_hash'),
    /** A pending invitation's masked phone or email, for the team list (pro-team.md §2). */
    inviteHint: text('invite_hint'),
    inviteTokenHash: text('invite_token_hash'),
    inviteExpiresAt: ts('invite_expires_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('memberships_org_user_uq').on(t.orgId, t.userId),
    index('memberships_user_idx').on(t.userId),
  ],
);

export const staff = pgTable('staff', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id),
  /** Bound at the first sign-in; staff are provisioned by email. */
  oidcIssuer: text('oidc_issuer'),
  oidcSubject: text('oidc_subject').unique(),
  emailHash: text('email_hash').notNull().unique(),
  emailEnc: text('email_enc').notNull(),
  emailDomain: text('email_domain').notNull(),
  department: text('department'),
  status: text('status').$type<'active' | 'disabled'>().notNull().default('active'),
  mfaVerifiedAt: ts('mfa_verified_at'),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

export const staffRoles = pgTable(
  'staff_roles',
  {
    userId: text('user_id')
      .notNull()
      .references(() => staff.userId),
    /** A key of STAFF_ROLES (src/roles.ts). */
    role: text('role').notNull(),
    grantedBy: text('granted_by').notNull(),
    grantedAt: ts('granted_at').notNull(),
  },
  (t) => [primaryKey({ name: 'staff_roles_pk', columns: [t.userId, t.role] })],
);

/**
 * The cities a staff member works in (docs/design/cities.md C7): registry slugs from core-api. No
 * rows: every city. Read with the roles into the staff principal.
 */
export const staffCities = pgTable(
  'staff_cities',
  {
    userId: text('user_id')
      .notNull()
      .references(() => staff.userId),
    city: text('city').notNull(),
    grantedBy: text('granted_by').notNull(),
    grantedAt: ts('granted_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'staff_cities_pk', columns: [t.userId, t.city] }),
    check(
      'staff_cities_city_ck',
      sql`${t.city} ~ '^[a-z]+(-[a-z]+)*$' and char_length(${t.city}) between 2 and 40`,
    ),
  ],
);

/**
 * A request to widen a scoped staff member to every city (cities.md C7): one admin asks, a second
 * approves, so no one widens a scope alone. Cleared when approved or when the scope is set again.
 */
export const staffCityWidenings = pgTable('staff_city_widenings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => staff.userId),
  requestedBy: text('requested_by').notNull(),
  requestedAt: ts('requested_at').notNull(),
});

export const serviceClients = pgTable('service_clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  secretHash: text('secret_hash').notNull(),
  permissions: text('permissions').array().notNull(),
  status: text('status').$type<'active' | 'disabled'>().notNull().default('active'),
  rotatedAt: ts('rotated_at').notNull(),
});

/**
 * Sellers' API keys (docs/design/seller-api.md §2.1): the id is the key's public part; only the
 * secret's SHA-256 is kept (K1). A rotated key works until `expires_at` (K4).
 */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organisations.id),
    name: text('name').notNull(),
    scopes: text('scopes').array().notNull(),
    secretHash: text('secret_hash').notNull(),
    status: text('status').$type<'active' | 'revoked'>().notNull(),
    expiresAt: ts('expires_at'),
    replacedBy: text('replaced_by'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    lastUsedAt: ts('last_used_at'),
    revokedAt: ts('revoked_at'),
    revokedBy: text('revoked_by'),
  },
  (t) => [index('api_keys_org_idx').on(t.orgId, t.status)],
);

export const addresses = pgTable(
  'addresses',
  {
    id: text('id').primaryKey(),
    ownerKind: text('owner_kind').$type<'user' | 'org'>().notNull(),
    ownerId: text('owner_id').notNull(),
    label: text('label').notNull(),
    line1: text('line1').notNull(),
    line2: text('line2'),
    landmark: text('landmark'),
    city: text('city').notNull(),
    stateCode: text('state_code').notNull(),
    pincode: text('pincode').notNull(),
    latitude: text('latitude'),
    longitude: text('longitude'),
    contactName: text('contact_name'),
    contactPhone: text('contact_phone'),
    floorNote: text('floor_note'),
    isDefault: boolean('is_default').notNull().default(false),
    status: text('status').$type<'active' | 'archived'>().notNull().default('active'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [index('addresses_owner_idx').on(t.ownerKind, t.ownerId)],
);

export const consents = pgTable(
  'consents',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    purpose: text('purpose')
      .$type<'account' | 'transactional' | 'marketing' | 'analytics' | 'personalisation'>()
      .notNull(),
    noticeVersion: text('notice_version').notNull(),
    givenAt: ts('given_at').notNull(),
    withdrawnAt: ts('withdrawn_at'),
    channel: text('channel').notNull(),
    ipHash: text('ip_hash'),
    /**
     * The person declared they are 18 or over (DPDP Rules 2025 r.10; dpdp-loose-ends.md A1): set on
     * the account consent made at sign-up, null on every other row and on accounts made before.
     */
    adultDeclaredAt: ts('adult_declared_at'),
  },
  (t) => [index('consents_user_idx').on(t.userId)],
);

/** One row per staff sign-in attempt: PKCE verifier and nonce, valid for ten minutes. */
export const staffLogins = pgTable('staff_logins', {
  stateHash: text('state_hash').primaryKey(),
  nonce: text('nonce').notNull(),
  codeVerifierEnc: text('code_verifier_enc').notNull(),
  returnTo: text('return_to').notNull(),
  createdAt: ts('created_at').notNull(),
  expiresAt: ts('expires_at').notNull(),
  consumedAt: ts('consumed_at'),
});

/** One-time codes that hand a new staff session to Ops without putting the token in a URL. */
export const staffHandoffs = pgTable(
  'staff_handoffs',
  {
    codeHash: text('code_hash').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id),
    sessionTokenEnc: text('session_token_enc').notNull(),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    consumedAt: ts('consumed_at'),
  },
  // Deleting a session checks this foreign key; without the index each check scans the table.
  (t) => [index('staff_handoffs_session_idx').on(t.sessionId)],
);
