// Organisations, members and invitations (identity.md §4.4). Invitations target a phone or
// email; the invitee sees them after signing in with that contact and must accept.
import { MembershipChangedV1, OrgCreatedV1 } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import {
  AppError,
  assertPartOn,
  DEFAULT_EDITION,
  featureOn,
  newId,
  partOn,
  type Clock,
  type Edition,
  type EditionPart,
  type PlatformMode,
} from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, count, eq, gt, inArray, isNotNull, ne, or } from 'drizzle-orm';
import type { SessionService } from '../auth/sessions';
import { normaliseContact, type ContactKind } from '../contact';
import type { IdentityCrypto } from '../crypto';
import { identities, memberships, organisations, users } from '../db/schema';
import type { Messenger } from '../messenger';
import { maskContact } from '../mask';
import { roleFitsOrg, type OrgRole } from '../roles';
import {
  IDENTITY_SETTING_DEFAULTS,
  shippedIdentitySettings,
  type IdentitySettings,
} from '../settings';

export const SELF_SERVE_ORG_KINDS = ['household', 'vendor', 'seller', 'trade_buyer'] as const;
export type SelfServeOrgKind = (typeof SELF_SERVE_ORG_KINDS)[number];

/** The businesses staff may open for someone, inviting its owner (platform-mode.md §5). */
export const PARTNER_ORG_KINDS = ['vendor', 'seller'] as const;
export type PartnerOrgKind = (typeof PARTNER_ORG_KINDS)[number];

/**
 * The part each kind of business belongs to (editions.md E-D9): a vendor is Pro's, a seller is
 * Seller Hub's, a trade buyer buys from the store; a household is in every edition.
 */
const ORG_KIND_PARTS: Record<SelfServeOrgKind, EditionPart | null> = {
  household: null,
  vendor: 'app.pro',
  seller: 'app.seller',
  trade_buyer: 'commerce',
};

/** Whether this edition has this kind of business (E-D9): Combined has every kind. */
export const orgKindOn = (edition: Edition, kind: SelfServeOrgKind): boolean => {
  const part = ORG_KIND_PARTS[kind];
  return part === null || partOn(edition, part);
};

/** Refuses a kind of business the edition leaves out: 403 `FEATURE_OFF`, naming its part. */
function assertOrgKindOn(edition: Edition, kind: SelfServeOrgKind): void {
  const part = ORG_KIND_PARTS[kind];
  if (part !== null) assertPartOn(edition, part);
}

/**
 * The kinds people open themselves in this deployment mode (platform-mode.md §2): a company
 * invites its subcontractors and suppliers, so vendors and sellers are staff's to open there.
 * The edition keeps only its own kinds (editions.md E-D9): Materials households, trade buyers
 * and sellers; Projects households and vendors.
 */
export const selfServeKindsFor = (
  mode: PlatformMode,
  edition: Edition = DEFAULT_EDITION,
): readonly SelfServeOrgKind[] =>
  SELF_SERVE_ORG_KINDS.filter(
    (kind) =>
      orgKindOn(edition, kind) &&
      (featureOn(mode, 'partnerSelfOnboarding') ||
        !(PARTNER_ORG_KINDS as readonly string[]).includes(kind)),
  );

/** The partner businesses staff may open in this edition (E-D9): every one in Combined. */
export const partnerKindsFor = (edition: Edition): readonly PartnerOrgKind[] =>
  PARTNER_ORG_KINDS.filter((kind) => orgKindOn(edition, kind));

/**
 * The team's named defaults (owner, 2026-10-22: nothing a buyer of the platform may want to change
 * is hard-coded). configuration.md §S3 turns them into settings Identity reads.
 */
export const TEAM_DEFAULTS = {
  /** How long an invitation can be accepted: `identity.invites.ttl_days` (configuration.md S3). */
  inviteDays: IDENTITY_SETTING_DEFAULTS['identity.invites.ttl_days'],
  /** Active members and live invitations of one organisation together (pro-team.md T2). */
  maxMembers: 25,
};

const DAY_MS = 86_400_000;

interface Deps {
  db: Db;
  crypto: IdentityCrypto;
  clock: Clock;
  messenger: Messenger;
  sessions: SessionService;
  /** An invitation's life on core-api's register (configuration.md S3). */
  settings?: IdentitySettings | undefined;
  /**
   * The kinds people may open themselves; the rest answer SIGNUP_CLOSED. Every kind, until Ops can
   * open an organisation for someone (configuration.md S3: `identity.signup.self_serve_kinds` is
   * held back until then).
   */
  selfServeKinds?: readonly string[] | undefined;
  /**
   * The edition (editions.md E-D9): a kind of business it leaves out answers FEATURE_OFF, to
   * people and staff alike. Combined (every kind) when not given.
   */
  edition?: Edition | undefined;
  /**
   * A vendor business's seats on its plan, from Network (pro-subscription.md P8), asked before an
   * invitation's transaction; without it only the team cap applies (tools and tests).
   */
  seats?: ((orgId: string) => Promise<number>) | undefined;
}

interface Actor {
  userId: string;
  requestId?: string;
}

type MembershipChange = 'invited' | 'joined' | 'declined' | 'role_changed' | 'removed';

const notFound = (what: string) => new AppError('NOT_FOUND', 404, `${what} not found.`);

export function createOrgService({
  db,
  crypto,
  clock,
  messenger,
  sessions,
  settings = shippedIdentitySettings,
  selfServeKinds = SELF_SERVE_ORG_KINDS,
  edition = DEFAULT_EDITION,
  seats,
}: Deps) {
  /** P8: the plan's seats of a vendor business, before the transaction; the cap for the rest. */
  async function seatLimit(orgId: string): Promise<{ limit: number; plan: boolean }> {
    if (!seats) return { limit: TEAM_DEFAULTS.maxMembers, plan: false };
    const [org] = await db
      .select({ kind: organisations.kind })
      .from(organisations)
      .where(eq(organisations.id, orgId));
    if (org?.kind !== 'vendor') return { limit: TEAM_DEFAULTS.maxMembers, plan: false };
    let limit: number;
    try {
      limit = await seats(orgId);
    } catch {
      throw new AppError(
        'ENTITLEMENTS_UNAVAILABLE',
        503,
        'Your plan cannot be read just now; nobody was invited. Try again shortly.',
      );
    }
    return { limit: Math.min(limit, TEAM_DEFAULTS.maxMembers), plan: true };
  }

  async function membershipEvent(
    tx: Tx,
    row: { id: string; orgId: string; userId: string | null; role: string },
    change: MembershipChange,
    actor: Actor,
  ) {
    await enqueueEvent(
      tx,
      MembershipChangedV1,
      {
        data: {
          membershipId: row.id,
          orgId: row.orgId,
          userId: row.userId,
          change,
          role: row.role,
        },
        producer: 'identity',
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );
    await writeAudit(
      tx,
      {
        actor: { type: 'user', id: actor.userId },
        action: `membership.${change}`,
        aggregate: { type: 'membership', id: row.id },
        after: { orgId: row.orgId, userId: row.userId, role: row.role },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );
  }

  /** Locks the organisation row so owner-count checks cannot race. */
  async function lockOrg(tx: Tx, orgId: string) {
    const [org] = await tx
      .select()
      .from(organisations)
      .where(eq(organisations.id, orgId))
      .for('update');
    if (!org) throw notFound('Organisation');
    return org;
  }

  async function activeMembership(tx: Tx, orgId: string, userId: string) {
    const [row] = await tx
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.orgId, orgId),
          eq(memberships.userId, userId),
          eq(memberships.status, 'active'),
        ),
      );
    return row;
  }

  /** T1: the vendor roles exist only in vendor organisations. */
  function assertRoleFits(role: OrgRole, org: { kind: string }) {
    if (!roleFitsOrg(role, org.kind)) {
      throw new AppError(
        'ROLE_NOT_FOR_ORG',
        422,
        `A ${org.kind} organisation has no ${role} role.`,
      );
    }
  }

  /** T2: active members and invitations not yet expired. */
  async function seatsTaken(tx: Tx, orgId: string, now: Date) {
    const [row] = await tx
      .select({ n: count() })
      .from(memberships)
      .where(
        and(
          eq(memberships.orgId, orgId),
          or(
            eq(memberships.status, 'active'),
            and(eq(memberships.status, 'invited'), gt(memberships.inviteExpiresAt, now)),
          ),
        ),
      );
    return row?.n ?? 0;
  }

  async function ownerCount(tx: Tx, orgId: string) {
    const rows = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.orgId, orgId),
          eq(memberships.role, 'owner'),
          eq(memberships.status, 'active'),
        ),
      );
    return rows.length;
  }

  async function verifiedHashes(userId: string): Promise<string[]> {
    const rows = await db
      .select({ hash: identities.valueHash })
      .from(identities)
      .where(and(eq(identities.userId, userId), isNotNull(identities.verifiedAt)));
    return rows.map((row) => row.hash);
  }

  return {
    async create(
      input: { kind: SelfServeOrgKind; displayName: string; legalName?: string },
      actor: Actor & { sessionId: string; hasActiveOrg: boolean },
    ) {
      assertOrgKindOn(edition, input.kind);
      if (!selfServeKinds.includes(input.kind)) {
        throw new AppError(
          'SIGNUP_CLOSED',
          403,
          'This kind of account is opened by our team; contact us to have one made.',
        );
      }
      const now = clock.now();
      const orgId = newId('org');
      const membershipId = newId('mem');
      const org = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(organisations)
          .values({
            id: orgId,
            kind: input.kind,
            displayName: input.displayName,
            legalName: input.legalName ?? null,
            createdBy: actor.userId,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        const member = { id: membershipId, orgId, userId: actor.userId, role: 'owner' };
        await tx
          .insert(memberships)
          .values({ ...member, status: 'active', createdAt: now, updatedAt: now });
        await enqueueEvent(
          tx,
          OrgCreatedV1,
          {
            data: { orgId, kind: input.kind, createdBy: actor.userId },
            producer: 'identity',
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
        await membershipEvent(tx, member, 'joined', actor);
        return created as typeof organisations.$inferSelect;
      });
      sessions.invalidateUser(actor.userId);
      if (!actor.hasActiveOrg) {
        await sessions.setActiveOrg({
          sessionId: actor.sessionId,
          userId: actor.userId,
          orgId,
          ...(actor.requestId ? { requestId: actor.requestId } : {}),
        });
      }
      return { ...org, role: 'owner' as const };
    },

    /**
     * platform-mode.md §5: staff open a vendor or seller business for someone and invite its owner
     * by phone or email; the invitee signs in with that contact and accepts, as any invitation.
     * The contact is checked first, so a refused one opens nothing. Allowed in either mode.
     */
    async openForOwner(
      input: {
        kind: PartnerOrgKind;
        displayName: string;
        legalName?: string | undefined;
        owner: { kind: ContactKind; value: string };
      },
      actor: Actor,
    ) {
      assertOrgKindOn(edition, input.kind);
      if (!normaliseContact(input.owner.kind, input.owner.value)) {
        throw new AppError('CONTACT_INVALID', 400, `That ${input.owner.kind} is not valid.`);
      }
      const now = clock.now();
      const orgId = newId('org');
      const org = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(organisations)
          .values({
            id: orgId,
            kind: input.kind,
            displayName: input.displayName,
            legalName: input.legalName ?? null,
            createdBy: actor.userId,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await enqueueEvent(
          tx,
          OrgCreatedV1,
          {
            data: { orgId, kind: input.kind, createdBy: actor.userId },
            producer: 'identity',
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
        // Never the owner's contact (personal data): only that one was invited, and how.
        await writeAudit(
          tx,
          {
            actor: { type: 'staff', id: actor.userId },
            action: 'org.opened_for_owner',
            aggregate: { type: 'organisation', id: orgId },
            after: { kind: input.kind, displayName: input.displayName, ownerBy: input.owner.kind },
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
        return created as typeof organisations.$inferSelect;
      });
      const invitation = await this.invite(orgId, { ...input.owner, role: 'owner' }, actor);
      return { org, invitation };
    },

    async get(orgId: string) {
      const [org] = await db.select().from(organisations).where(eq(organisations.id, orgId));
      if (!org) throw notFound('Organisation');
      return org;
    },

    async update(
      orgId: string,
      patch: { displayName?: string; legalName?: string | null },
      actor: Actor,
    ) {
      return db.transaction(async (tx) => {
        const before = await lockOrg(tx, orgId);
        const [after] = await tx
          .update(organisations)
          .set({ ...patch, updatedAt: clock.now() })
          .where(eq(organisations.id, orgId))
          .returning();
        await writeAudit(
          tx,
          {
            actor: { type: 'user', id: actor.userId },
            action: 'org.updated',
            aggregate: { type: 'organisation', id: orgId },
            before: { displayName: before.displayName, legalName: before.legalName },
            after: { displayName: after?.displayName, legalName: after?.legalName },
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
        return after as typeof organisations.$inferSelect;
      });
    },

    async listMembers(orgId: string) {
      return db
        .select({
          membershipId: memberships.id,
          userId: memberships.userId,
          displayName: users.displayName,
          role: memberships.role,
          status: memberships.status,
          contact: memberships.inviteHint,
          expiresAt: memberships.inviteExpiresAt,
        })
        .from(memberships)
        .leftJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.orgId, orgId), ne(memberships.status, 'removed')));
    },

    async invite(
      orgId: string,
      input: { kind: ContactKind; value: string; role: OrgRole },
      actor: Actor,
    ) {
      const normalised = normaliseContact(input.kind, input.value);
      if (!normalised)
        throw new AppError('CONTACT_INVALID', 400, `That ${input.kind} is not valid.`);
      const valueHash = crypto.lookupHash(`${input.kind}:${normalised}`);
      const now = clock.now();
      const days = await settings.number('identity.invites.ttl_days');
      const expiresAt = new Date(now.getTime() + days * DAY_MS);
      const inviteHint = maskContact(input.kind, normalised);
      const seatsOnPlan = await seatLimit(orgId);

      const result = await db.transaction(async (tx) => {
        const org = await lockOrg(tx, orgId);
        assertRoleFits(input.role, org);
        const [existingMember] = await tx
          .select({ id: memberships.id })
          .from(memberships)
          .innerJoin(identities, eq(identities.userId, memberships.userId))
          .where(
            and(
              eq(memberships.orgId, orgId),
              eq(memberships.status, 'active'),
              eq(identities.valueHash, valueHash),
              isNotNull(identities.verifiedAt),
            ),
          );
        if (existingMember)
          throw new AppError('ALREADY_MEMBER', 409, 'That person is already a member.');

        const [pending] = await tx
          .select({ id: memberships.id })
          .from(memberships)
          .where(
            and(
              eq(memberships.orgId, orgId),
              eq(memberships.status, 'invited'),
              eq(memberships.inviteValueHash, valueHash),
            ),
          );
        const id = pending?.id ?? newId('mem');
        const [live] = await tx
          .select({ id: memberships.id })
          .from(memberships)
          .where(and(eq(memberships.id, id), gt(memberships.inviteExpiresAt, now)));
        const taken = live ? 0 : await seatsTaken(tx, orgId, now);
        if (!live && taken >= TEAM_DEFAULTS.maxMembers) {
          throw new AppError('TEAM_FULL', 409, 'The team is full: remove someone first.');
        }
        // P6, P8: a downgrade removes nobody, but no new seat beyond the plan's.
        if (!live && seatsOnPlan.plan && taken >= seatsOnPlan.limit) {
          throw new AppError(
            'PLAN_SEAT_LIMIT',
            409,
            `Your plan has ${seatsOnPlan.limit} seats: start Pro for more, or remove someone.`,
            { seats: seatsOnPlan.limit },
          );
        }
        if (pending) {
          await tx
            .update(memberships)
            .set({
              role: input.role,
              inviteExpiresAt: expiresAt,
              inviteHint,
              invitedBy: actor.userId,
              updatedAt: now,
            })
            .where(eq(memberships.id, id));
        } else {
          await tx.insert(memberships).values({
            id,
            orgId,
            userId: null,
            role: input.role,
            status: 'invited',
            invitedBy: actor.userId,
            inviteValueHash: valueHash,
            inviteHint,
            inviteExpiresAt: expiresAt,
            createdAt: now,
            updatedAt: now,
          });
        }
        await membershipEvent(tx, { id, orgId, userId: null, role: input.role }, 'invited', actor);
        return { id, orgName: org.displayName, orgKind: org.kind };
      });

      const [inviter] = await db
        .select({ displayName: users.displayName })
        .from(users)
        .where(eq(users.id, actor.userId));
      await messenger.sendInvite({
        kind: input.kind,
        to: normalised,
        orgName: result.orgName,
        orgKind: result.orgKind,
        role: input.role,
        inviterName: inviter?.displayName ?? null,
        days,
      });
      return { id: result.id, expiresAt };
    },

    async listMyInvitations(userId: string) {
      const hashes = await verifiedHashes(userId);
      if (hashes.length === 0) return [];
      return db
        .select({
          id: memberships.id,
          orgId: memberships.orgId,
          orgName: organisations.displayName,
          // Each app lists the invitations it can act on: Pro a vendor's, Seller Hub a seller's.
          orgKind: organisations.kind,
          role: memberships.role,
          expiresAt: memberships.inviteExpiresAt,
        })
        .from(memberships)
        .innerJoin(organisations, eq(organisations.id, memberships.orgId))
        .where(
          and(
            eq(memberships.status, 'invited'),
            inArray(memberships.inviteValueHash, hashes),
            gt(memberships.inviteExpiresAt, clock.now()),
          ),
        );
    },

    async respond(userId: string, membershipId: string, accept: boolean, requestId?: string) {
      const mine = await this.listMyInvitations(userId);
      const invitation = mine.find((row) => row.id === membershipId);
      if (!invitation) throw notFound('Invitation');
      const actor = { userId, ...(requestId ? { requestId } : {}) };
      const now = clock.now();

      // Read before the lock: the invitation may have been cancelled, answered or let lapse
      // since, so each change below takes it only while it is still invited and live.
      const stillInvited = and(
        eq(memberships.id, membershipId),
        eq(memberships.status, 'invited'),
        gt(memberships.inviteExpiresAt, now),
      );
      const role = await db.transaction(async (tx) => {
        await lockOrg(tx, invitation.orgId);
        if (!accept) {
          const [declined] = await tx
            .update(memberships)
            .set({ status: 'removed', updatedAt: now })
            .where(stillInvited)
            .returning();
          if (!declined) throw notFound('Invitation');
          await membershipEvent(
            tx,
            { ...invitation, role: declined.role, userId: null },
            'declined',
            actor,
          );
          return declined.role;
        }
        if (await activeMembership(tx, invitation.orgId, userId)) {
          throw new AppError('ALREADY_MEMBER', 409, 'You are already a member.');
        }
        // A previous, removed membership would clash with the (org, user) unique index.
        await tx
          .delete(memberships)
          .where(
            and(
              eq(memberships.orgId, invitation.orgId),
              eq(memberships.userId, userId),
              eq(memberships.status, 'removed'),
            ),
          );
        const [joined] = await tx
          .update(memberships)
          .set({ userId, status: 'active', inviteHint: null, updatedAt: now })
          .where(stillInvited)
          .returning();
        if (!joined) throw notFound('Invitation');
        await membershipEvent(tx, { ...invitation, role: joined.role, userId }, 'joined', actor);
        return joined.role;
      });
      sessions.invalidateUser(userId);
      return { orgId: invitation.orgId, role };
    },

    async changeRole(orgId: string, targetUserId: string, role: OrgRole, actor: Actor) {
      const updated = await db.transaction(async (tx) => {
        assertRoleFits(role, await lockOrg(tx, orgId));
        const member = await activeMembership(tx, orgId, targetUserId);
        if (!member) throw notFound('Member');
        if (member.role === 'owner' && role !== 'owner' && (await ownerCount(tx, orgId)) === 1) {
          throw new AppError('LAST_OWNER', 409, 'An organisation needs at least one owner.');
        }
        await tx
          .update(memberships)
          .set({ role, updatedAt: clock.now() })
          .where(eq(memberships.id, member.id));
        await membershipEvent(tx, { ...member, role }, 'role_changed', actor);
        return { ...member, role };
      });
      sessions.invalidateUser(targetUserId);
      return updated;
    },

    /** An owner withdraws a pending invitation (pro-team.md §4); a joined member is removed instead. */
    async cancelInvitation(orgId: string, membershipId: string, actor: Actor) {
      await db.transaction(async (tx) => {
        await lockOrg(tx, orgId);
        const [invitation] = await tx
          .update(memberships)
          .set({ status: 'removed', inviteHint: null, updatedAt: clock.now() })
          .where(
            and(
              eq(memberships.id, membershipId),
              eq(memberships.orgId, orgId),
              eq(memberships.status, 'invited'),
            ),
          )
          .returning();
        if (!invitation) throw notFound('Invitation');
        await membershipEvent(tx, { ...invitation, userId: null }, 'removed', actor);
      });
    },

    async removeMember(orgId: string, targetUserId: string, actor: Actor) {
      await db.transaction(async (tx) => {
        await lockOrg(tx, orgId);
        const member = await activeMembership(tx, orgId, targetUserId);
        if (!member) throw notFound('Member');
        if (member.role === 'owner' && (await ownerCount(tx, orgId)) === 1) {
          throw new AppError('LAST_OWNER', 409, 'An organisation needs at least one owner.');
        }
        await tx
          .update(memberships)
          .set({ status: 'removed', updatedAt: clock.now() })
          .where(eq(memberships.id, member.id));
        await membershipEvent(tx, member, 'removed', actor);
        // T3: whatever they had open in this organisation ends with the membership.
        await sessions.revokeForOrg(tx, {
          userId: targetUserId,
          orgId,
          reason: 'member_removed',
          actor: { type: 'user', id: actor.userId },
          ...(actor.requestId ? { requestId: actor.requestId } : {}),
        });
      });
      sessions.invalidateUser(targetUserId);
    },
  };
}

export type OrgService = ReturnType<typeof createOrgService>;
