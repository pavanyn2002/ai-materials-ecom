// Sellers' API keys (docs/design/seller-api.md §2.1, §3, §4.1): made, rotated and revoked by the
// seller's owners; verified for core-api. The token is `<id>.<secret>`: the id finds the row, the
// secret is compared with its SHA-256 in constant time (K1). A key is its organisation's only
// (K2) and holds only its scopes' permissions; a rotated key works until its overlap ends (K4).
import { timingSafeEqual } from 'node:crypto';
import type { Permission } from '@platform/authz';
import { writeAudit } from '@platform/db-kit';
import {
  AppError,
  assertPartOn,
  DEFAULT_EDITION,
  newId,
  partOn,
  type Clock,
  type Edition,
} from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, gt, isNull, lt, or } from 'drizzle-orm';
import { randomToken, sha256 } from '../crypto';
import { apiKeys, organisations } from '../db/schema';

/** What a key may do (Q2); each scope is the permission `sellerapi:<scope>`. */
export const API_KEY_SCOPES = [
  'offers:read',
  'stock:write',
  'prices:write',
  'orders:read',
  'orders:write',
] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const scopePermission = (scope: ApiKeyScope): Permission => `sellerapi:${scope}`;

/** Q3: how long a rotated key keeps working beside its replacement. */
export const ROTATION_OVERLAP_MS = 24 * 3_600_000;
/** Q1: active keys per seller. */
export const MAX_ACTIVE_KEYS = 10;
/** Keys ended this long ago still show in the list, so a seller sees what stopped. */
const ENDED_SHOWN_MS = 30 * 24 * 3_600_000;
/** `last_used_at` is written at most this often per key. */
const LAST_USED_EVERY_MS = 60_000;

const TOKEN = /^(sak_[0-9A-HJKMNP-TV-Z]{26})\.([A-Za-z0-9_-]{43})$/;
const NO_HASH = '0'.repeat(64);

export type ApiKey = typeof apiKeys.$inferSelect;
type Actor = { userId: string; requestId?: string };

export interface VerifiedKey {
  keyId: string;
  orgId: string;
  permissions: Permission[];
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such API key.');

/** Whether a key authenticates now: active and, when rotated, within its overlap. */
export const isLive = (key: Pick<ApiKey, 'status' | 'expiresAt'>, now: Date): boolean =>
  key.status === 'active' && (key.expiresAt === null || key.expiresAt > now);

/** Constant-time comparison of a secret with a stored SHA-256 (K1). */
export function secretMatches(secret: string, storedHash: string): boolean {
  const given = Buffer.from(sha256(secret), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Seller API keys are the Materials product's (editions.md §4.3): without it, making and rotating
 * one answers FEATURE_OFF and no key authenticates; existing keys stay (E2). Revoking still works.
 */
export function createApiKeys({
  db,
  clock,
  edition = DEFAULT_EDITION,
}: {
  db: Db;
  clock: Clock;
  edition?: Edition | undefined;
}) {
  /** The seller organisation, locked so two makes cannot pass the limit together. */
  async function sellerOrg(tx: Tx, orgId: string) {
    const [org] = await tx
      .select({ kind: organisations.kind, status: organisations.status })
      .from(organisations)
      .where(eq(organisations.id, orgId))
      .for('update');
    if (!org || org.status !== 'active') throw new AppError('NOT_FOUND', 404, 'No such business.');
    if (org.kind !== 'seller') {
      throw new AppError('NOT_A_SELLER', 409, 'API keys are for sellers’ businesses.');
    }
  }

  async function insertKey(
    tx: Tx,
    orgId: string,
    input: { name: string; scopes: readonly ApiKeyScope[] },
    actor: Actor,
  ) {
    const id = newId('sak');
    const secret = randomToken();
    const [key] = await tx
      .insert(apiKeys)
      .values({
        id,
        orgId,
        name: input.name,
        scopes: [...new Set(input.scopes)],
        secretHash: sha256(secret),
        status: 'active',
        createdBy: actor.userId,
        createdAt: clock.now(),
      })
      .returning();
    return { key: key!, token: `${id}.${secret}` };
  }

  async function live(tx: Tx, orgId: string) {
    return tx
      .select({ id: apiKeys.id })
      .from(apiKeys)
      .where(
        and(
          eq(apiKeys.orgId, orgId),
          eq(apiKeys.status, 'active'),
          or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, clock.now())),
        ),
      );
  }

  async function ofOrg(tx: Tx, orgId: string, keyId: string) {
    const [key] = await tx
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.id, keyId), eq(apiKeys.orgId, orgId)))
      .for('update');
    if (!key) throw notFound();
    return key;
  }

  const audit = (tx: Tx, action: string, key: ApiKey, actor: Actor, after: object) =>
    writeAudit(
      tx,
      {
        actor: { type: 'user', id: actor.userId },
        action,
        aggregate: { type: 'api_key', id: key.id },
        after: { orgId: key.orgId, name: key.name, scopes: key.scopes, ...after },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  return {
    /** Live keys and those ended in the last 30 days, newest first. */
    async list(orgId: string): Promise<ApiKey[]> {
      const since = new Date(clock.now().getTime() - ENDED_SHOWN_MS);
      return db
        .select()
        .from(apiKeys)
        .where(
          and(
            eq(apiKeys.orgId, orgId),
            or(
              and(
                eq(apiKeys.status, 'active'),
                or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, since)),
              ),
              gt(apiKeys.revokedAt, since),
            ),
          ),
        )
        .orderBy(desc(apiKeys.createdAt))
        .limit(50);
    },

    /** A new key; its token is answered this once (K1). */
    async create(
      orgId: string,
      input: { name: string; scopes: readonly ApiKeyScope[] },
      actor: Actor,
    ): Promise<{ key: ApiKey; token: string }> {
      assertPartOn(edition, 'sellerapi');
      return db.transaction(async (tx) => {
        await sellerOrg(tx, orgId);
        if ((await live(tx, orgId)).length >= MAX_ACTIVE_KEYS) {
          throw new AppError(
            'TOO_MANY_KEYS',
            409,
            `A business has at most ${MAX_ACTIVE_KEYS} API keys; revoke one first.`,
          );
        }
        const made = await insertKey(tx, orgId, input, actor);
        await audit(tx, 'api_key.created', made.key, actor, {});
        return made;
      });
    },

    /** §3: a new key with the same name and scopes; the old one ends after the overlap. */
    async rotate(
      orgId: string,
      keyId: string,
      actor: Actor,
    ): Promise<{ key: ApiKey; token: string }> {
      assertPartOn(edition, 'sellerapi');
      return db.transaction(async (tx) => {
        await sellerOrg(tx, orgId);
        const old = await ofOrg(tx, orgId, keyId);
        if (old.replacedBy !== null) {
          throw new AppError(
            'ALREADY_ROTATED',
            409,
            'This key was already rotated; rotate the new one.',
          );
        }
        if (!isLive(old, clock.now())) {
          throw new AppError(
            'INVALID_TRANSITION',
            409,
            'This key no longer works; make a new one.',
          );
        }
        // Q1: the key ending in its overlap still counts, so rotations cannot pass the cap.
        if ((await live(tx, orgId)).length >= MAX_ACTIVE_KEYS) {
          throw new AppError(
            'TOO_MANY_KEYS',
            409,
            `A business has at most ${MAX_ACTIVE_KEYS} working API keys; revoke one first.`,
          );
        }
        const made = await insertKey(
          tx,
          orgId,
          { name: old.name, scopes: old.scopes as ApiKeyScope[] },
          actor,
        );
        const expiresAt = new Date(clock.now().getTime() + ROTATION_OVERLAP_MS);
        await tx
          .update(apiKeys)
          .set({ expiresAt, replacedBy: made.key.id })
          .where(eq(apiKeys.id, old.id));
        await audit(tx, 'api_key.rotated', old, actor, {
          replacedBy: made.key.id,
          expiresAt: expiresAt.toISOString(),
        });
        return made;
      });
    },

    /** At once; core-api stops accepting it within its cache's minute (K4). */
    async revoke(orgId: string, keyId: string, actor: Actor): Promise<ApiKey> {
      return db.transaction(async (tx) => {
        const key = await ofOrg(tx, orgId, keyId);
        if (key.status === 'revoked') return key;
        const [revoked] = await tx
          .update(apiKeys)
          .set({ status: 'revoked', revokedAt: clock.now(), revokedBy: actor.userId })
          .where(eq(apiKeys.id, key.id))
          .returning();
        await audit(tx, 'api_key.revoked', key, actor, {});
        return revoked!;
      });
    },

    /**
     * For core-api (§4.1): the key's organisation and permissions, or null for anything that
     * does not authenticate now. The secret is compared even when the id is unknown, so the
     * answer takes the same time.
     */
    async verify(token: string): Promise<VerifiedKey | null> {
      const parts = TOKEN.exec(token);
      if (!parts || !partOn(edition, 'sellerapi')) return null;
      const [, id, secret] = parts as unknown as [string, string, string];
      const [row] = await db
        .select({ key: apiKeys, orgKind: organisations.kind, orgStatus: organisations.status })
        .from(apiKeys)
        .innerJoin(organisations, eq(organisations.id, apiKeys.orgId))
        .where(eq(apiKeys.id, id));
      const matches = secretMatches(secret, row?.key.secretHash ?? NO_HASH);
      const now = clock.now();
      if (!row || !matches || !isLive(row.key, now)) return null;
      if (row.orgKind !== 'seller' || row.orgStatus !== 'active') return null;
      await db
        .update(apiKeys)
        .set({ lastUsedAt: now })
        .where(
          and(
            eq(apiKeys.id, id),
            or(
              isNull(apiKeys.lastUsedAt),
              lt(apiKeys.lastUsedAt, new Date(now.getTime() - LAST_USED_EVERY_MS)),
            ),
          ),
        );
      return {
        keyId: row.key.id,
        orgId: row.key.orgId,
        permissions: (row.key.scopes as ApiKeyScope[])
          .filter((s) => (API_KEY_SCOPES as readonly string[]).includes(s))
          .map(scopePermission),
      };
    },
  };
}

export type ApiKeys = ReturnType<typeof createApiKeys>;
