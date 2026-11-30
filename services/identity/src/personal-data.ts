// Identity's part in self-service data rights (docs/design/data-rights.md §4.2, §6 `identity`).
// Export: the profile, phones and emails, addresses, consents, sessions (devices, dates) and
// organisations. Blocks erasure: a staff account; owning an active business organisation (vendor,
// seller, trade buyer). Erasure: the name cleared and the account `deleted`; phones, emails and
// addresses deleted; sessions revoked (rows held a year, device names cleared); memberships
// removed and a household left with no one closed; consents kept as proof (ip hash cleared);
// sign-in codes held a year. core-api runs this part last (I6); each part reads its own rows only.
import { MembershipChangedV1 } from '@platform/contracts';
import {
  HOLD_REASONS,
  holdFor,
  logsUntil,
  safeRows,
  type ErasureBlocker,
  type ErasureOutcome,
  type LegalHold,
  type PersonalDataExport,
} from '@platform/contracts/data-rights';
import { writeAudit } from '@platform/db-kit';
import type { Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, isNull, ne, or } from 'drizzle-orm';
import type { SessionService } from './auth/sessions';
import type { IdentityCrypto } from './crypto';
import {
  addresses,
  consents,
  identities,
  memberships,
  organisations,
  otpChallenges,
  sessions as sessionsTable,
  staff,
  users,
} from './db/schema';

/** The part's name in the bundle and in each request's parts (data-rights.md §2). */
export const IDENTITY_PART = 'identity';

const STAFF_REASON = 'This is a staff account; an administrator closes staff accounts';

interface Deps {
  db: Db;
  crypto: IdentityCrypto;
  clock: Clock;
  sessions: SessionService;
}

export interface IdentityPersonalData {
  /** Everything Identity holds about the person, by kind; nobody else's (I2). */
  export(userId: string): Promise<PersonalDataExport>;
  /** Open business that must close before erasure (I5); empty when there is none. */
  blockers(userId: string): Promise<ErasureBlocker[]>;
  /** Deletes, detaches and holds the person's data (I4); a second call erases nothing more. */
  erase(userId: string, context: { requestId: string }): Promise<ErasureOutcome>;
  /** When this user's session last confirmed a step-up code (identity.md §4.6); null for never. */
  stepUpAt(sessionId: string, userId: string): Promise<Date | null>;
}

const ownedByUser = (userId: string) =>
  and(eq(addresses.ownerKind, 'user'), eq(addresses.ownerId, userId));

const requestOf = (requestId: string) => (requestId ? { requestId } : {});

const emptyOutcome = (): ErasureOutcome => ({
  part: IDENTITY_PART,
  deleted: { contacts: 0, addresses: 0 },
  detached: { profile: 0, sessions: 0, memberships: 0, organisations: 0, consents: 0 },
  held: [],
});

export function createPersonalData({ db, crypto, clock, sessions }: Deps): IdentityPersonalData {
  const exporter = createExports(db, crypto);
  const erasure = createErasure(clock);

  return {
    async export(userId) {
      return { part: IDENTITY_PART, records: await exporter.records(userId) };
    },

    async blockers(userId) {
      const [member] = await db
        .select({ userId: staff.userId })
        .from(staff)
        .where(eq(staff.userId, userId));
      const owned = await db
        .select({ id: organisations.id, displayName: organisations.displayName })
        .from(memberships)
        .innerJoin(organisations, eq(organisations.id, memberships.orgId))
        .where(
          and(
            eq(memberships.userId, userId),
            eq(memberships.role, 'owner'),
            eq(memberships.status, 'active'),
            eq(organisations.status, 'active'),
            ne(organisations.kind, 'household'),
          ),
        )
        .orderBy(asc(organisations.createdAt));
      return [
        ...(member ? [{ kind: 'staff_account', ref: userId, reason: STAFF_REASON }] : []),
        ...owned.map((org) => ({
          kind: 'organisation',
          ref: org.id,
          reason: `You own the business account ${org.displayName}; hand it over or close it first`,
        })),
      ];
    },

    async erase(userId, { requestId }) {
      const outcome = await db.transaction(async (tx) => {
        const [user] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, userId))
          .for('update');
        if (!user) return emptyOutcome();
        return erasure.run(tx, userId, requestId);
      });
      // Sessions are revoked and the account is deleted: drop the cached principals now rather
      // than within the cache's 60 seconds (identity.md §4.3).
      sessions.invalidateUser(userId);
      return outcome;
    },

    async stepUpAt(sessionId, userId) {
      const [row] = await db
        .select({ stepUpAt: sessionsTable.stepUpAt })
        .from(sessionsTable)
        .where(and(eq(sessionsTable.id, sessionId), eq(sessionsTable.userId, userId)));
      return row?.stepUpAt ?? null;
    },
  };
}

/** The export's records, one kind per table; never hashes, tokens or ip hashes. */
function createExports(db: Db, crypto: IdentityCrypto) {
  const profile = (userId: string) =>
    db
      .select({
        id: users.id,
        status: users.status,
        displayName: users.displayName,
        locale: users.locale,
        createdAt: users.createdAt,
        lastActiveAt: users.lastActiveAt,
      })
      .from(users)
      .where(eq(users.id, userId));

  async function contacts(userId: string) {
    const rows = await db
      .select({
        kind: identities.kind,
        valueEnc: identities.valueEnc,
        verifiedAt: identities.verifiedAt,
        isPrimary: identities.isPrimary,
        createdAt: identities.createdAt,
      })
      .from(identities)
      .where(eq(identities.userId, userId))
      .orderBy(asc(identities.createdAt));
    return rows.map(({ valueEnc, ...row }) => ({ ...row, value: crypto.decrypt(valueEnc) }));
  }

  const ownAddresses = (userId: string) =>
    db.select().from(addresses).where(ownedByUser(userId)).orderBy(asc(addresses.createdAt));

  const ownConsents = (userId: string) =>
    db
      .select({
        purpose: consents.purpose,
        noticeVersion: consents.noticeVersion,
        givenAt: consents.givenAt,
        withdrawnAt: consents.withdrawnAt,
        channel: consents.channel,
        // The declaration of age made at sign-up (dpdp-loose-ends.md A1).
        adultDeclaredAt: consents.adultDeclaredAt,
      })
      .from(consents)
      .where(eq(consents.userId, userId))
      .orderBy(asc(consents.givenAt));

  const ownSessions = (userId: string) =>
    db
      .select({
        kind: sessionsTable.kind,
        issuedAt: sessionsTable.issuedAt,
        lastSeenAt: sessionsTable.lastSeenAt,
        expiresAt: sessionsTable.expiresAt,
        revokedAt: sessionsTable.revokedAt,
        deviceLabel: sessionsTable.deviceLabel,
        userAgent: sessionsTable.userAgent,
      })
      .from(sessionsTable)
      .where(eq(sessionsTable.userId, userId))
      .orderBy(asc(sessionsTable.issuedAt));

  const ownOrganisations = (userId: string) =>
    db
      .select({
        orgId: organisations.id,
        kind: organisations.kind,
        displayName: organisations.displayName,
        role: memberships.role,
        status: memberships.status,
      })
      .from(memberships)
      .innerJoin(organisations, eq(organisations.id, memberships.orgId))
      .where(eq(memberships.userId, userId))
      .orderBy(asc(memberships.createdAt));

  return {
    async records(userId: string): Promise<PersonalDataExport['records']> {
      const [p, c, a, cs, s, o] = await Promise.all([
        profile(userId),
        contacts(userId),
        ownAddresses(userId),
        ownConsents(userId),
        ownSessions(userId),
        ownOrganisations(userId),
      ]);
      return {
        profile: safeRows(p),
        contacts: safeRows(c),
        addresses: safeRows(a),
        consents: safeRows(cs),
        sessions: safeRows(s),
        organisations: safeRows(o),
      };
    },
  };
}

/** The erasure's steps, each inside the caller's transaction (data-rights.md §6 `identity`). */
function createErasure(clock: Clock) {
  /** The account `deleted` and its name cleared; a deleted account is left as it is. */
  async function eraseProfile(tx: Tx, userId: string, now: Date) {
    const rows = await tx
      .update(users)
      .set({ status: 'deleted', displayName: null, deletedAt: now, updatedAt: now })
      .where(and(eq(users.id, userId), ne(users.status, 'deleted')))
      .returning({ id: users.id });
    return rows.length;
  }

  /** Phones, emails and the person's own addresses (an organisation's stay with it). */
  async function deleteOwned(tx: Tx, userId: string) {
    const contacts = await tx
      .delete(identities)
      .where(eq(identities.userId, userId))
      .returning({ id: identities.id });
    const owned = await tx
      .delete(addresses)
      .where(ownedByUser(userId))
      .returning({ id: addresses.id });
    return { contacts: contacts.length, addresses: owned.length };
  }

  /** Sessions revoked and their device details cleared; the rows are held a year (r.8(3)). */
  async function detachSessions(tx: Tx, userId: string, now: Date) {
    const revoked = await tx
      .update(sessionsTable)
      .set({ revokedAt: now, revokeReason: 'erased' })
      .where(and(eq(sessionsTable.userId, userId), isNull(sessionsTable.revokedAt)))
      .returning({ id: sessionsTable.id });
    const cleared = await tx
      .update(sessionsTable)
      .set({ deviceLabel: null, userAgent: null, ipHash: null })
      .where(
        and(
          eq(sessionsTable.userId, userId),
          or(
            isNotNull(sessionsTable.deviceLabel),
            isNotNull(sessionsTable.userAgent),
            isNotNull(sessionsTable.ipHash),
          ),
        ),
      )
      .returning({ id: sessionsTable.id });
    return new Set([...revoked, ...cleared].map((row) => row.id)).size;
  }

  /** Households where the person is the only active member, still open. */
  async function lonelyHouseholds(tx: Tx, userId: string) {
    const mine = await tx
      .select({ id: organisations.id })
      .from(memberships)
      .innerJoin(organisations, eq(organisations.id, memberships.orgId))
      .where(
        and(
          eq(memberships.userId, userId),
          eq(memberships.status, 'active'),
          eq(organisations.kind, 'household'),
          ne(organisations.status, 'closed'),
        ),
      );
    const ids = mine.map((row) => row.id);
    if (ids.length === 0) return [];
    const shared = await tx
      .select({ orgId: memberships.orgId })
      .from(memberships)
      .where(
        and(
          inArray(memberships.orgId, ids),
          eq(memberships.status, 'active'),
          ne(memberships.userId, userId),
        ),
      );
    return ids.filter((id) => !shared.some((row) => row.orgId === id));
  }

  /**
   * Memberships removed (with the event other services act on, e.g. site supervisors, pro-team.md
   * T5) and the households only the person was in closed.
   */
  async function detachMemberships(tx: Tx, userId: string, now: Date, requestId: string) {
    const households = await lonelyHouseholds(tx, userId);
    const removed = await tx
      .update(memberships)
      .set({ status: 'removed', updatedAt: now })
      .where(
        and(eq(memberships.userId, userId), inArray(memberships.status, ['active', 'invited'])),
      )
      .returning({
        id: memberships.id,
        orgId: memberships.orgId,
        userId: memberships.userId,
        role: memberships.role,
      });
    for (const row of removed) {
      const data = { membershipId: row.id, orgId: row.orgId, userId: row.userId, role: row.role };
      await enqueueEvent(
        tx,
        MembershipChangedV1,
        {
          data: { ...data, change: 'removed' as const },
          producer: 'identity',
          ...requestOf(requestId),
        },
        clock,
      );
    }
    const closed = households.length
      ? await tx
          .update(organisations)
          .set({ status: 'closed', updatedAt: now })
          .where(inArray(organisations.id, households))
          .returning({ id: organisations.id })
      : [];
    return { memberships: removed.length, organisations: closed.length };
  }

  /** Consents stay as proof of what was agreed (DPDP s.6(10)), without the ip hash. */
  async function detachConsents(tx: Tx, userId: string) {
    const rows = await tx
      .update(consents)
      .set({ ipHash: null })
      .where(and(eq(consents.userId, userId), isNotNull(consents.ipHash)))
      .returning({ id: consents.id });
    return rows.length;
  }

  /**
   * What stays under a hold. The retention purge takes a session a year after its last use and a
   * sign-in code a year after it was made (src/retention.ts), so those are the dates held from.
   */
  async function holds(tx: Tx, userId: string): Promise<LegalHold[]> {
    const used = await tx
      .select({ lastSeenAt: sessionsTable.lastSeenAt, revokedAt: sessionsTable.revokedAt })
      .from(sessionsTable)
      .where(eq(sessionsTable.userId, userId));
    const codes = await tx
      .select({ createdAt: otpChallenges.createdAt })
      .from(otpChallenges)
      .where(eq(otpChallenges.userId, userId));
    const given = await tx
      .select({ givenAt: consents.givenAt, withdrawnAt: consents.withdrawnAt })
      .from(consents)
      .where(eq(consents.userId, userId));
    const lastUse = (row: (typeof used)[number]) =>
      row.revokedAt && row.revokedAt > row.lastSeenAt ? row.revokedAt : row.lastSeenAt;
    return [
      ...holdFor('sessions', HOLD_REASONS.logs, used.map(lastUse), logsUntil),
      ...holdFor(
        'sign-in codes',
        HOLD_REASONS.logs,
        codes.map((row) => row.createdAt),
        logsUntil,
      ),
      ...holdFor(
        'consents',
        HOLD_REASONS.consent,
        given.map((row) => row.withdrawnAt ?? row.givenAt),
        logsUntil,
      ),
    ];
  }

  return {
    async run(tx: Tx, userId: string, requestId: string): Promise<ErasureOutcome> {
      const now = clock.now();
      const profile = await eraseProfile(tx, userId, now);
      const deleted = await deleteOwned(tx, userId);
      const sessions = await detachSessions(tx, userId, now);
      const orgs = await detachMemberships(tx, userId, now, requestId);
      const consentRows = await detachConsents(tx, userId);
      const detached = { profile, sessions, ...orgs, consents: consentRows };
      const held = await holds(tx, userId);
      // Counts and data classes only: no personal data in the audit log (I7).
      await writeAudit(
        tx,
        {
          actor: { type: 'system' },
          action: 'user.erased',
          aggregate: { type: 'user', id: userId },
          after: {
            deleted,
            detached,
            held: held.map((hold) => ({ dataClass: hold.dataClass, count: hold.count })),
          },
          ...requestOf(requestId),
        },
        clock,
      );
      return { part: IDENTITY_PART, deleted, detached, held };
    },
  };
}
