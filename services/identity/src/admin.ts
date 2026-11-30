// User administration for Ops (identity.md §5 admin routes).
import { writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, count, eq, gt, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { SessionService } from './auth/sessions';
import { normaliseContact } from './contact';
import type { IdentityCrypto } from './crypto';
import {
  identities,
  memberships,
  organisations,
  sessions as sessionsTable,
  users,
} from './db/schema';
import { maskContact } from './mask';

interface Deps {
  db: Db;
  crypto: IdentityCrypto;
  clock: Clock;
  sessions: SessionService;
}

type Actor = { userId: string; requestId?: string };

export function createUserAdmin({ db, crypto, clock, sessions }: Deps) {
  async function requireUser(userId: string) {
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    if (!user) throw new AppError('NOT_FOUND', 404, 'User not found.');
    return user;
  }

  async function setStatus(userId: string, status: 'active' | 'suspended', actor: Actor) {
    const before = await requireUser(userId);
    await db.transaction(async (tx) => {
      await tx.update(users).set({ status, updatedAt: clock.now() }).where(eq(users.id, userId));
      await writeAudit(
        tx,
        {
          actor: { type: 'staff', id: actor.userId },
          action: status === 'suspended' ? 'user.suspended' : 'user.reactivated',
          aggregate: { type: 'user', id: userId },
          before: { status: before.status },
          after: { status },
          ...(actor.requestId ? { requestId: actor.requestId } : {}),
        },
        clock,
      );
    });
    sessions.invalidateUser(userId);
  }

  async function idsByContact(query: { phone?: string; email?: string }): Promise<string[]> {
    const kind = query.phone ? 'phone' : 'email';
    const normalised = normaliseContact(kind, (query.phone ?? query.email) as string);
    if (!normalised) throw new AppError('CONTACT_INVALID', 400, `That ${kind} is not valid.`);
    const rows = await db
      .select({ userId: identities.userId })
      .from(identities)
      .where(
        and(
          eq(identities.valueHash, crypto.lookupHash(`${kind}:${normalised}`)),
          isNotNull(identities.verifiedAt),
        ),
      );
    return rows.map((row) => row.userId);
  }

  return {
    /** Exact lookups only: by user id, verified phone or verified email. */
    async search(query: { userId?: string; phone?: string; email?: string }) {
      const ids = query.userId ? [query.userId] : await idsByContact(query);
      if (ids.length === 0) return [];
      return db
        .select({
          id: users.id,
          displayName: users.displayName,
          status: users.status,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(inArray(users.id, ids));
    },

    async detail(userId: string) {
      const user = await requireUser(userId);
      const ids = await db.select().from(identities).where(eq(identities.userId, userId));
      const orgs = await db
        .select({
          orgId: organisations.id,
          orgName: organisations.displayName,
          role: memberships.role,
          status: memberships.status,
        })
        .from(memberships)
        .innerJoin(organisations, eq(organisations.id, memberships.orgId))
        .where(eq(memberships.userId, userId));
      const now = clock.now();
      const [live] = await db
        .select({ n: count() })
        .from(sessionsTable)
        .where(
          and(
            eq(sessionsTable.userId, userId),
            isNull(sessionsTable.revokedAt),
            gt(sessionsTable.expiresAt, now),
          ),
        );
      return {
        id: user.id,
        displayName: user.displayName,
        status: user.status,
        createdAt: user.createdAt,
        lastActiveAt: user.lastActiveAt,
        identities: ids.map((identity) => ({
          kind: identity.kind,
          masked: maskContact(identity.kind, crypto.decrypt(identity.valueEnc)),
          verified: identity.verifiedAt !== null,
        })),
        memberships: orgs,
        activeSessions: live?.n ?? 0,
      };
    },

    async suspend(userId: string, actor: Actor) {
      await setStatus(userId, 'suspended', actor);
      const sessionsRevoked = await sessions.revokeAllForUser({
        userId,
        reason: 'suspended',
        actor: { type: 'staff', id: actor.userId },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      });
      return { status: 'suspended' as const, sessionsRevoked };
    },

    async reactivate(userId: string, actor: Actor) {
      await setStatus(userId, 'active', actor);
      return { status: 'active' as const };
    },

    async revokeAll(userId: string, actor: Actor) {
      await requireUser(userId);
      const sessionsRevoked = await sessions.revokeAllForUser({
        userId,
        reason: 'staff_revoked',
        actor: { type: 'staff', id: actor.userId },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      });
      return { sessionsRevoked };
    },
  };
}

export type UserAdmin = ReturnType<typeof createUserAdmin>;
