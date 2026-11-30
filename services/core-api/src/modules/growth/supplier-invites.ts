// Supplier-led onboarding (docs/design/supplier-invites.md, R2-53): a seller invites the
// contractors and designers who buy from it with its own link or one per phone number (kept as a
// keyed hash and its last four digits, V4); a signed-in user who uses a code is attributed to that
// seller once (V1, V2), and their trade application is fast-tracked in Ops' queue (V5). Audited.
import { randomInt } from 'node:crypto';
import { keyedHash, writeAudit } from '@platform/db-kit';
import { AppError, newId, normaliseContact, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import type { PartyStatus } from '../network';
import { CLAIM_WINDOW_MS, referralCode, REFERRAL_CODE } from './rules';
import { growthSupplierAttributions, growthSupplierInvites } from './schema';
import type { SubjectFacts } from './service';

/** How many numbers one request may invite. */
export const MAX_PHONES = 50;

export interface SupplierInvitePorts {
  /** Network: trade organisations' names and standings (an application's status). */
  parties(orgIds: readonly string[]): Promise<Map<string, { name: string; status: PartyStatus }>>;
  /** Commerce: the seller's own paid orders from each buying organisation. */
  ordersFrom(
    sellerOrgId: string,
    buyerOrgIds: readonly string[],
  ): Promise<Map<string, { orders: number; goodsPaise: bigint }>>;
  /** Network: sellers' display names. */
  names(orgIds: readonly string[]): Promise<Map<string, string>>;
  /** Network: whether the organisation is a verified seller now (V4, Q3). */
  isSeller(orgId: string): Promise<boolean>;
}

export interface InviteActor {
  userId: string;
  requestId?: string | undefined;
}

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const isUnique = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';

export function createSupplierInvites(deps: {
  db: Db;
  clock: Clock;
  subjects: SubjectFacts;
  /** core-api's hash key: phone numbers are kept as keyed hashes only. */
  hmacKey: string;
  ports: SupplierInvitePorts;
}) {
  const { db, clock, ports } = deps;

  const audit = (tx: Tx, actor: InviteActor, action: string, id: string, after: unknown) =>
    writeAudit(
      tx,
      {
        actor: { type: 'user', id: actor.userId },
        action,
        aggregate: { type: 'supplier_invite', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  type Invite = typeof growthSupplierInvites.$inferSelect;

  /**
   * The invite `existing` finds, or a new one with a fresh code. A unique clash is the same
   * invite made meanwhile (answered) or, one in a billion, a code already taken (tried again).
   */
  async function made(
    values: Omit<typeof growthSupplierInvites.$inferInsert, 'id' | 'code' | 'createdAt'>,
    existing: () => Promise<Invite | undefined>,
    actor: InviteActor,
  ): Promise<Invite> {
    for (let attempt = 0; ; attempt += 1) {
      const found = await existing();
      if (found) return found;
      try {
        return await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(growthSupplierInvites)
            .values({
              ...values,
              id: newId('sin'),
              code: referralCode((n) => randomInt(n)),
              createdAt: clock.now(),
            })
            .returning();
          await audit(tx, actor, 'growth.supplier_invite.created', row!.id, {
            kind: row!.kind,
            phoneLast4: row!.phoneLast4,
          });
          return row!;
        });
      } catch (error) {
        if (!isUnique(error) || attempt >= 3) throw error;
      }
    }
  }

  /** V4, Q3: invites are a verified seller's; a business of another kind has none. */
  async function asSeller(orgId: string) {
    if (!(await ports.isSeller(orgId))) {
      throw refused('NOT_A_SELLER', 403, 'Only a verified seller invites its buyers.');
    }
  }

  const linkOf = (sellerOrgId: string, actor: InviteActor) =>
    made(
      { sellerOrgId, kind: 'link', createdBy: actor.userId },
      async () =>
        (
          await db
            .select()
            .from(growthSupplierInvites)
            .where(
              and(
                eq(growthSupplierInvites.sellerOrgId, sellerOrgId),
                eq(growthSupplierInvites.kind, 'link'),
              ),
            )
        )[0],
      actor,
    );

  return {
    /**
     * The seller's page (§3): its link, its phone invites and whether each was used, and its
     * invitees: their business and standing once they applied, and its own orders from them.
     */
    async overview(sellerOrgId: string, actor: InviteActor) {
      await asSeller(sellerOrgId);
      const link = await linkOf(sellerOrgId, actor);
      const [phones, attributions] = await Promise.all([
        db
          .select()
          .from(growthSupplierInvites)
          .where(
            and(
              eq(growthSupplierInvites.sellerOrgId, sellerOrgId),
              eq(growthSupplierInvites.kind, 'phone'),
            ),
          )
          .orderBy(desc(growthSupplierInvites.createdAt))
          .limit(500),
        db
          .select()
          .from(growthSupplierAttributions)
          .where(eq(growthSupplierAttributions.sellerOrgId, sellerOrgId))
          .orderBy(desc(growthSupplierAttributions.createdAt))
          .limit(500),
      ]);
      const tradeOrgs = attributions.flatMap((a) => (a.tradeOrgId ? [a.tradeOrgId] : []));
      const [parties, orders] = await Promise.all([
        ports.parties(tradeOrgs),
        ports.ordersFrom(sellerOrgId, tradeOrgs),
      ]);
      const used = new Set(attributions.map((a) => a.inviteId));
      return {
        link,
        phones: phones.map((p) => ({ invite: p, used: used.has(p.id) })),
        invitees: attributions.map((a) => {
          const party = a.tradeOrgId ? parties.get(a.tradeOrgId) : undefined;
          const own = a.tradeOrgId ? orders.get(a.tradeOrgId) : undefined;
          return {
            id: a.id,
            joinedAt: a.createdAt,
            via: phones.find((p) => p.id === a.inviteId) ? ('phone' as const) : ('link' as const),
            // V4: nothing about who they are until they applied as a business.
            business: party ? { name: party.name, status: party.status } : null,
            orders: own?.orders ?? 0,
            goodsPaise: own?.goodsPaise ?? 0n,
          };
        }),
      };
    },

    /** §3: invites for listed numbers; a number this seller already invited answers its invite. */
    async invitePhones(
      sellerOrgId: string,
      phones: readonly { phone: string; label?: string | undefined }[],
      actor: InviteActor,
    ) {
      await asSeller(sellerOrgId);
      if (phones.length === 0 || phones.length > MAX_PHONES) {
        throw refused('PHONES_INVALID', 422, `Invite 1 to ${MAX_PHONES} numbers at a time.`);
      }
      const normalised = phones.map((p) => ({ ...p, e164: normaliseContact('phone', p.phone) }));
      const bad = normalised.filter((p) => !p.e164 || !/^\+91[6-9]\d{9}$/.test(p.e164));
      if (bad.length > 0) {
        throw refused(
          'PHONES_INVALID',
          422,
          `Not an Indian mobile number: ${bad.map((p) => p.phone).join(', ')}.`,
        );
      }
      const out = [];
      for (const p of normalised) {
        const phoneHash = keyedHash(deps.hmacKey, p.e164!);
        const row = await made(
          {
            sellerOrgId,
            kind: 'phone',
            phoneHash,
            phoneLast4: p.e164!.slice(-4),
            label: p.label?.trim() || null,
            createdBy: actor.userId,
          },
          async () =>
            (
              await db
                .select()
                .from(growthSupplierInvites)
                .where(
                  and(
                    eq(growthSupplierInvites.sellerOrgId, sellerOrgId),
                    eq(growthSupplierInvites.phoneHash, phoneHash),
                  ),
                )
            )[0],
          actor,
        );
        out.push({ invite: row, phone: p.e164! });
      }
      return out;
    },

    /**
     * V1, V2: a signed-in user uses a code: attributed to its seller once, within the claim window
     * of their account being made, never to a seller they belong to. The same code again answers
     * the same attribution.
     */
    async claim(
      userId: string,
      memberOf: readonly string[],
      input: string,
      actor: InviteActor,
      /** The trade business the user already applied for, if any: linked at once (V5). */
      tradeOrgId: string | null = null,
    ) {
      const value = input.trim().toUpperCase();
      if (!REFERRAL_CODE.test(value))
        throw refused('INVITE_UNKNOWN', 404, 'We do not know that invite.');
      const [invite] = await db
        .select()
        .from(growthSupplierInvites)
        .where(eq(growthSupplierInvites.code, value));
      // Q3: a seller no longer verified hands out no invites.
      if (!invite || !(await ports.isSeller(invite.sellerOrgId))) {
        throw refused('INVITE_UNKNOWN', 404, 'We do not know that invite.');
      }
      const [existing] = await db
        .select()
        .from(growthSupplierAttributions)
        .where(eq(growthSupplierAttributions.userId, userId));
      if (existing) {
        if (existing.sellerOrgId === invite.sellerOrgId) return existing;
        throw refused('ALREADY_INVITED', 409, 'Another supplier invited you already.');
      }
      if (memberOf.includes(invite.sellerOrgId)) {
        throw refused('INVITE_SELF', 409, 'You cannot use your own business’s invite.');
      }
      const facts = (await deps.subjects([userId])).get(userId);
      if (!facts) throw refused('INVITE_UNKNOWN', 404, 'We do not know that account.');
      if (clock.now().getTime() - facts.createdAt.getTime() > CLAIM_WINDOW_MS) {
        throw refused(
          'INVITE_EXISTING_ACCOUNT',
          409,
          'Invites are for new accounts, within 7 days of joining.',
        );
      }
      try {
        return await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(growthSupplierAttributions)
            .values({
              id: newId('sat'),
              userId,
              sellerOrgId: invite.sellerOrgId,
              inviteId: invite.id,
              tradeOrgId,
              createdAt: clock.now(),
            })
            .returning();
          await audit(tx, actor, 'growth.supplier_invite.claimed', invite.id, {
            attributionId: row!.id,
          });
          return row!;
        });
      } catch (error) {
        if (!isUnique(error)) throw error;
        const [raced] = await db
          .select()
          .from(growthSupplierAttributions)
          .where(eq(growthSupplierAttributions.userId, userId));
        if (raced?.sellerOrgId === invite.sellerOrgId) return raced;
        throw refused('ALREADY_INVITED', 409, 'Another supplier invited you already.');
      }
    },

    /** The user's own attribution, if any (the trade page says who invited them). */
    async mine(userId: string) {
      const [row] = await db
        .select()
        .from(growthSupplierAttributions)
        .where(eq(growthSupplierAttributions.userId, userId));
      if (!row) return null;
      const names = await ports.names([row.sellerOrgId]);
      return { ...row, sellerName: names.get(row.sellerOrgId) ?? null };
    },

    /** Network's hook: the user saved a trade application for this organisation (§3). */
    async recordApplication(userId: string, tradeOrgId: string) {
      await db
        .update(growthSupplierAttributions)
        .set({ tradeOrgId })
        .where(eq(growthSupplierAttributions.userId, userId));
    },

    /** V5: which of these organisations were invited, and by whom (the seller's name). */
    async invitedBy(orgIds: readonly string[]): Promise<Map<string, string>> {
      if (orgIds.length === 0) return new Map();
      const rows = await db
        .select({
          orgId: growthSupplierAttributions.tradeOrgId,
          sellerOrgId: growthSupplierAttributions.sellerOrgId,
        })
        .from(growthSupplierAttributions)
        .where(
          and(
            isNotNull(growthSupplierAttributions.tradeOrgId),
            inArray(growthSupplierAttributions.tradeOrgId, [...orgIds]),
          ),
        );
      const names = await ports.names([...new Set(rows.map((r) => r.sellerOrgId))]);
      return new Map(rows.map((r) => [r.orgId!, names.get(r.sellerOrgId) ?? 'A supplier']));
    },
  };
}

export type SupplierInvites = ReturnType<typeof createSupplierInvites>;
