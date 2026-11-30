// Sessions (identity.md §4.1–§4.3). Postgres is the source of truth; resolved principals are
// cached in-process for at most 60 seconds, which bounds revocation lag (invariant I4) without
// Redis (ADR-0004).
import type { Principal } from '@platform/authz';
import { SessionCreatedV1, SessionRevokedV1 } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, desc, eq, gt, isNull, ne, type SQL } from 'drizzle-orm';
import { randomToken, sha256 } from '../crypto';
import {
  memberships,
  organisations,
  sessions,
  staff,
  staffCities,
  staffRoles,
  users,
} from '../db/schema';
import { orgRolePermissions, staffRolePermissions } from '../roles';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Lifetimes per session kind. Idle expiry slides at most once per `slideEveryMs`. */
export const SESSION_POLICY = {
  user: { idleMs: 30 * DAY, absoluteMs: 180 * DAY, slideEveryMs: HOUR },
  staff: { idleMs: 12 * HOUR, absoluteMs: 24 * HOUR, slideEveryMs: 5 * 60_000 },
} as const;

const CACHE_MS = 60_000;
const CACHE_SIZE = 10_000;

export type SessionKind = keyof typeof SESSION_POLICY;
export type RevokeReason =
  'logout' | 'user_revoked' | 'staff_revoked' | 'suspended' | 'member_removed';
type Actor = { type: 'user' | 'staff' | 'system'; id?: string };

export interface CreatedSession {
  token: string;
  sessionId: string;
  expiresAt: Date;
}

export interface SessionSummary {
  id: string;
  issuedAt: Date;
  lastSeenAt: Date;
  userAgent: string | null;
  deviceLabel: string | null;
}

export interface SessionService {
  create(
    tx: Tx,
    input: {
      userId: string;
      kind: SessionKind;
      activeOrgId: string | null;
      ipHash?: string;
      userAgent?: string;
      requestId?: string;
    },
  ): Promise<CreatedSession>;
  /** Returns the principal for a token, or null when unknown, expired, revoked or suspended. */
  resolve(token: string): Promise<Principal | null>;
  revoke(input: {
    sessionId: string;
    /** When set, only this user's session can be revoked. */
    userId?: string;
    reason: RevokeReason;
    actor: Actor;
    requestId?: string;
  }): Promise<boolean>;
  /** Revokes every live session of a user, but `exceptSessionId`; returns how many. */
  revokeAllForUser(input: {
    userId: string;
    reason: RevokeReason;
    actor: Actor;
    requestId?: string;
    exceptSessionId?: string;
  }): Promise<number>;
  /** Inside the caller's transaction: a user's live sessions acting for one organisation (T3). */
  revokeForOrg(
    tx: Tx,
    input: {
      userId: string;
      orgId: string;
      reason: RevokeReason;
      actor: Actor;
      requestId?: string;
    },
  ): Promise<number>;
  setActiveOrg(input: {
    sessionId: string;
    userId: string;
    orgId: string;
    requestId?: string;
  }): Promise<void>;
  listActive(userId: string): Promise<SessionSummary[]>;
  /** Drops cached principals for a user, e.g. after their memberships or roles change. */
  invalidateUser(userId: string): void;
}

export function createSessionService({ db, clock }: { db: Db; clock: Clock }): SessionService {
  const cache = new Map<string, { principal: Principal; until: number }>();

  const remember = (tokenHash: string, principal: Principal) => {
    if (cache.size >= CACHE_SIZE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(tokenHash, { principal, until: clock.now().getTime() + CACHE_MS });
  };

  async function activeMemberships(userId: string) {
    return db
      .select({ orgId: memberships.orgId, role: memberships.role, kind: organisations.kind })
      .from(memberships)
      .innerJoin(organisations, eq(organisations.id, memberships.orgId))
      .where(
        and(
          eq(memberships.userId, userId),
          eq(memberships.status, 'active'),
          eq(organisations.status, 'active'),
        ),
      );
  }

  async function userPrincipal(session: typeof sessions.$inferSelect): Promise<Principal> {
    const orgs = await activeMemberships(session.userId);
    const active = orgs.find((org) => org.orgId === session.activeOrgId);
    return {
      kind: 'user',
      userId: session.userId,
      sessionId: session.id,
      ...(active ? { activeOrg: { id: active.orgId, kind: active.kind, role: active.role } } : {}),
      memberships: orgs.map((org) => ({ orgId: org.orgId, kind: org.kind, role: org.role })),
      permissions: active ? orgRolePermissions(active.role) : [],
    };
  }

  async function staffPrincipal(session: typeof sessions.$inferSelect): Promise<Principal | null> {
    const [member] = await db.select().from(staff).where(eq(staff.userId, session.userId));
    if (!member || member.status !== 'active') return null;
    const roles = (
      await db
        .select({ role: staffRoles.role })
        .from(staffRoles)
        .where(eq(staffRoles.userId, session.userId))
    )
      .map((row) => row.role)
      .sort();
    // The cities this person works in (cities.md C7); none: every city, and the field is left out.
    const cities = (
      await db
        .select({ city: staffCities.city })
        .from(staffCities)
        .where(eq(staffCities.userId, session.userId))
    )
      .map((row) => row.city)
      .sort();
    return {
      kind: 'staff',
      userId: session.userId,
      sessionId: session.id,
      roles,
      permissions: [...new Set(roles.flatMap(staffRolePermissions))],
      ...(cities.length > 0 ? { cities } : {}),
    };
  }

  /** Marks one session revoked inside a transaction and records why. */
  async function revokeInTx(
    tx: Tx,
    row: { id: string; tokenHash: string; userId: string },
    reason: RevokeReason,
    actor: Actor,
    requestId: string | undefined,
  ) {
    cache.delete(row.tokenHash);
    const request = requestId ? { requestId } : {};
    await enqueueEvent(
      tx,
      SessionRevokedV1,
      { data: { sessionId: row.id, userId: row.userId, reason }, producer: 'identity', ...request },
      clock,
    );
    await writeAudit(
      tx,
      {
        actor,
        action: 'session.revoked',
        aggregate: { type: 'session', id: row.id },
        after: { reason },
        ...request,
      },
      clock,
    );
  }

  /** Revokes the live sessions matching `where`; returns how many. */
  async function revokeWhere(
    tx: Tx,
    where: SQL | undefined,
    reason: RevokeReason,
    actor: Actor,
    requestId: string | undefined,
  ) {
    const rows = await tx
      .update(sessions)
      .set({ revokedAt: clock.now(), revokeReason: reason })
      .where(and(where, isNull(sessions.revokedAt), gt(sessions.expiresAt, clock.now())))
      .returning({ id: sessions.id, tokenHash: sessions.tokenHash, userId: sessions.userId });
    for (const row of rows) await revokeInTx(tx, row, reason, actor, requestId);
    return rows.length;
  }

  return {
    async create(tx, input) {
      const now = clock.now();
      const policy = SESSION_POLICY[input.kind];
      const token = randomToken();
      const sessionId = newId('ses');
      const expiresAt = new Date(now.getTime() + policy.idleMs);
      await tx.insert(sessions).values({
        id: sessionId,
        userId: input.userId,
        kind: input.kind,
        tokenHash: sha256(token),
        activeOrgId: input.activeOrgId,
        issuedAt: now,
        lastSeenAt: now,
        expiresAt,
        absoluteExpiresAt: new Date(now.getTime() + policy.absoluteMs),
        ipHash: input.ipHash ?? null,
        userAgent: input.userAgent?.slice(0, 300) ?? null,
      });
      const request = input.requestId ? { requestId: input.requestId } : {};
      await enqueueEvent(
        tx,
        SessionCreatedV1,
        {
          data: { sessionId, userId: input.userId, kind: input.kind },
          producer: 'identity',
          ...request,
        },
        clock,
      );
      await writeAudit(
        tx,
        {
          actor: { type: input.kind, id: input.userId },
          action: 'session.created',
          aggregate: { type: 'session', id: sessionId },
          after: { kind: input.kind, activeOrgId: input.activeOrgId },
          ...request,
        },
        clock,
      );
      return { token, sessionId, expiresAt };
    },

    async resolve(token) {
      const tokenHash = sha256(token);
      const now = clock.now();
      const cached = cache.get(tokenHash);
      if (cached && cached.until > now.getTime()) return cached.principal;
      cache.delete(tokenHash);

      const [row] = await db
        .select({ session: sessions, status: users.status })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(eq(sessions.tokenHash, tokenHash));
      if (
        !row ||
        row.session.revokedAt ||
        row.session.expiresAt <= now ||
        row.session.absoluteExpiresAt <= now ||
        row.status !== 'active'
      ) {
        return null;
      }

      const { session } = row;
      const policy = SESSION_POLICY[session.kind];
      if (now.getTime() - session.lastSeenAt.getTime() >= policy.slideEveryMs) {
        const expiresAt = new Date(
          Math.min(now.getTime() + policy.idleMs, session.absoluteExpiresAt.getTime()),
        );
        await db
          .update(sessions)
          .set({ lastSeenAt: now, expiresAt })
          .where(eq(sessions.id, session.id));
        await db.update(users).set({ lastActiveAt: now }).where(eq(users.id, session.userId));
      }

      const principal =
        session.kind === 'staff' ? await staffPrincipal(session) : await userPrincipal(session);
      if (principal) remember(tokenHash, principal);
      return principal;
    },

    async revoke({ sessionId, userId, reason, actor, requestId }) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(sessions)
          .set({ revokedAt: clock.now(), revokeReason: reason })
          .where(
            and(
              eq(sessions.id, sessionId),
              isNull(sessions.revokedAt),
              userId ? eq(sessions.userId, userId) : undefined,
            ),
          )
          .returning({ id: sessions.id, tokenHash: sessions.tokenHash, userId: sessions.userId });
        if (!row) return false;
        await revokeInTx(tx, row, reason, actor, requestId);
        return true;
      });
    },

    async revokeAllForUser({ userId, reason, actor, requestId, exceptSessionId }) {
      return db.transaction((tx) =>
        revokeWhere(
          tx,
          and(
            eq(sessions.userId, userId),
            exceptSessionId ? ne(sessions.id, exceptSessionId) : undefined,
          ),
          reason,
          actor,
          requestId,
        ),
      );
    },

    async revokeForOrg(tx, { userId, orgId, reason, actor, requestId }) {
      return revokeWhere(
        tx,
        and(eq(sessions.userId, userId), eq(sessions.activeOrgId, orgId)),
        reason,
        actor,
        requestId,
      );
    },

    async setActiveOrg({ sessionId, userId, orgId, requestId }) {
      const orgs = await activeMemberships(userId);
      if (!orgs.some((org) => org.orgId === orgId)) {
        throw new AppError(
          'MEMBERSHIP_REQUIRED',
          403,
          'You are not a member of that organisation.',
        );
      }
      await db.transaction(async (tx) => {
        const [row] = await tx
          .update(sessions)
          .set({ activeOrgId: orgId })
          .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
          .returning({ tokenHash: sessions.tokenHash });
        if (row) cache.delete(row.tokenHash);
        await writeAudit(
          tx,
          {
            actor: { type: 'user', id: userId },
            action: 'session.active_org.changed',
            aggregate: { type: 'session', id: sessionId },
            after: { activeOrgId: orgId },
            ...(requestId ? { requestId } : {}),
          },
          clock,
        );
      });
    },

    invalidateUser(userId) {
      for (const [tokenHash, entry] of cache) {
        if (entry.principal.kind !== 'service' && entry.principal.userId === userId) {
          cache.delete(tokenHash);
        }
      }
    },

    async listActive(userId) {
      const now = clock.now();
      return db
        .select({
          id: sessions.id,
          issuedAt: sessions.issuedAt,
          lastSeenAt: sessions.lastSeenAt,
          userAgent: sessions.userAgent,
          deviceLabel: sessions.deviceLabel,
        })
        .from(sessions)
        .where(
          and(
            eq(sessions.userId, userId),
            isNull(sessions.revokedAt),
            gt(sessions.expiresAt, now),
            gt(sessions.absoluteExpiresAt, now),
          ),
        )
        .orderBy(desc(sessions.lastSeenAt));
    },
  };
}
