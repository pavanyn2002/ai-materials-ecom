// A business's own suppliers (docs/design/rate-agreements.md A1; plan TD-27): the business
// invites a supplier it already buys from with a one-time code it hands over itself ({Brand} sends
// nothing); the supplier joins with its own organisation, so it keeps one identity on the
// platform, verified and made ready to sell as any seller (offers.md, TD-08's readiness). A link
// is the business's and that supplier's alone; either side ends it, and its agreements and open
// private quotes end with it. Each change runs under the link's row lock with its audit row.
import { randomBytes } from 'node:crypto';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { PriceList } from './price-list';
import { inviteCodeFrom, inviteCodeOf, SUPPLIER_LINK } from './rate-agreement-rules';
import { RATE_AGREEMENTS_ENABLED, SUPPLIER_INVITES_OPEN } from './rate-agreement-settings';
import { commerceSupplierLinks, type EndedSide, type SupplierLink } from './schema-rate-agreements';
import type { Actor, OrderStore } from './store';

const l = commerceSupplierLinks;
const LIST_LIMIT = 200;
const target = (id: string) => ({ type: 'supplier_link', id });
const notFound = () => new AppError('NOT_FOUND', 404, 'No such supplier.');
const unknownInvite = () =>
  new AppError('INVITE_UNKNOWN', 404, 'No invite has that code; ask the business for it again.');

/** The feature is switched off: nothing new is agreed or called off (rate-agreements.md §5). */
export const rateAgreementsOff = () =>
  new AppError(
    'RATE_AGREEMENTS_OFF',
    409,
    'Supplier agreements are switched off just now; what was agreed stays readable.',
  );

/** A link as the business reads it: the supplier's name and whether it can sell now. */
export interface SupplierLinkView {
  link: SupplierLink;
  supplierName: string | null;
  /** The supplier passes the ready-to-sell checks now (TD-08); null while not joined. */
  ready: boolean | null;
}

export function createSupplierLinks(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: Pick<OrderStore, 'audit'>;
  priceList: Pick<PriceList, 'sellingSellers'>;
  names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
  /** A link ended: its agreements end and its open private quotes close, in this transaction. */
  onEnded: (tx: Tx, link: SupplierLink, side: EndedSide, actor: Actor) => Promise<void>;
}) {
  const { db, clock, settings, store } = deps;

  async function move(
    tx: Tx,
    current: SupplierLink,
    to: SupplierLink['status'],
    actor: Actor,
    set: Partial<SupplierLink>,
  ): Promise<SupplierLink> {
    SUPPLIER_LINK.assert(current.status, to);
    const [row] = await tx
      .update(l)
      .set({ ...set, status: to, version: current.version + 1, updatedAt: clock.now() })
      .where(eq(l.id, current.id))
      .returning();
    await store.audit(tx, actor, `commerce.supplier_link.${to}`, target(current.id), {
      from: current.status,
      buyerOrgId: current.buyerOrgId,
      sellerOrgId: row!.sellerOrgId,
    });
    return row!;
  }

  async function views(links: readonly SupplierLink[]): Promise<SupplierLinkView[]> {
    const sellers = [...new Set(links.flatMap((x) => (x.sellerOrgId ? [x.sellerOrgId] : [])))];
    const [names, selling] = await Promise.all([
      deps.names(sellers),
      sellers.length === 0 ? new Set<string>() : deps.priceList.sellingSellers(sellers),
    ]);
    return links.map((link) => ({
      link,
      supplierName: link.sellerOrgId ? (names.get(link.sellerOrgId) ?? null) : null,
      ready: link.sellerOrgId ? selling.has(link.sellerOrgId) : null,
    }));
  }

  /** Ends a link (from either side) with what hangs on it, in its own transaction. */
  async function end(
    where: ReturnType<typeof and>,
    side: EndedSide,
    actor: Actor,
  ): Promise<SupplierLink> {
    return db.transaction(async (tx) => {
      const [current] = await tx.select().from(l).where(where).for('update');
      if (!current) throw notFound();
      if (current.status === 'withdrawn' || current.status === 'ended') return current;
      const now = clock.now();
      const ended = { endedBy: actor.id, endedAt: now, endedSide: side };
      if (current.status === 'invited') return move(tx, current, 'withdrawn', actor, ended);
      const row = await move(tx, current, 'ended', actor, ended);
      await deps.onEnded(tx, row, side, actor);
      return row;
    });
  }

  return {
    views,

    /** A1: a new invite with its one-time code; at most the setting's invites wait at once. */
    async invite(orgId: string, label: string, actor: Actor): Promise<SupplierLink> {
      if (!settings.at(RATE_AGREEMENTS_ENABLED)) throw rateAgreementsOff();
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.csl:${orgId}`}))`);
        const [waiting] = await tx
          .select({ n: count() })
          .from(l)
          .where(and(eq(l.buyerOrgId, orgId), eq(l.status, 'invited')));
        const most = settings.at(SUPPLIER_INVITES_OPEN);
        if ((waiting?.n ?? 0) >= most) {
          throw new AppError(
            'SUPPLIER_INVITES_LIMIT',
            409,
            `At most ${most} invites wait at once; withdraw one a supplier has not used.`,
          );
        }
        const now = clock.now();
        const [row] = await tx
          .insert(l)
          .values({
            id: newId('csl'),
            buyerOrgId: orgId,
            sellerOrgId: null,
            code: inviteCodeOf(randomBytes(12)),
            label: label.trim(),
            status: 'invited',
            invitedBy: actor.id,
            invitedAt: now,
            version: 1,
            updatedAt: now,
          })
          .returning();
        await store.audit(tx, actor, 'commerce.supplier_link.invited', target(row!.id), {
          buyerOrgId: orgId,
        });
        return row!;
      });
    },

    /** The business's suppliers, the latest invited first. */
    list: (orgId: string) =>
      db
        .select()
        .from(l)
        .where(eq(l.buyerOrgId, orgId))
        .orderBy(desc(l.invitedAt))
        .limit(LIST_LIMIT),

    /** One of the business's links; another business's looks absent. */
    async get(orgId: string, id: string): Promise<SupplierLink> {
      const [row] = await db
        .select()
        .from(l)
        .where(and(eq(l.id, id), eq(l.buyerOrgId, orgId)));
      if (!row) throw notFound();
      return row;
    },

    /** A2, A3: the business's link with a supplier that joined; 409 while invited or ended. */
    async activeOf(orgId: string, id: string): Promise<SupplierLink & { sellerOrgId: string }> {
      const [row] = await db
        .select()
        .from(l)
        .where(and(eq(l.id, id), eq(l.buyerOrgId, orgId)));
      if (!row) throw notFound();
      if (row.status !== 'active' || row.sellerOrgId === null) {
        throw new AppError(
          'SUPPLIER_NOT_ACTIVE',
          409,
          'This supplier has not joined, or the link with it ended.',
          { status: row.status },
        );
      }
      return { ...row, sellerOrgId: row.sellerOrgId };
    },

    /**
     * A2: the link still joined, read under a share lock in the caller's transaction, so a
     * private quote is never written for a link ending meanwhile (its end closes open ones).
     */
    async assertActiveIn(tx: Tx, orgId: string, id: string): Promise<void> {
      const [row] = await tx
        .select({ status: l.status })
        .from(l)
        .where(and(eq(l.id, id), eq(l.buyerOrgId, orgId)))
        .for('share');
      if (row?.status !== 'active') {
        throw new AppError(
          'SUPPLIER_NOT_ACTIVE',
          409,
          'This supplier has not joined, or the link with it ended.',
        );
      }
    },

    /** The business withdraws an invite or ends a link; one already ended is returned as it is. */
    endByBuyer: (orgId: string, id: string, actor: Actor) =>
      end(and(eq(l.id, id), eq(l.buyerOrgId, orgId)), 'buyer', actor),

    /**
     * A1: the supplier joins the business with its own organisation, by the code the business
     * gave it. A code is used once; a supplier is joined to a business once (409
     * `SUPPLIER_ALREADY_LINKED`); a business is never its own supplier (422).
     */
    async accept(sellerOrgId: string, typed: string, actor: Actor): Promise<SupplierLink> {
      if (!settings.at(RATE_AGREEMENTS_ENABLED)) throw rateAgreementsOff();
      const code = inviteCodeFrom(typed);
      if (!code) throw unknownInvite();
      return db.transaction(async (tx) => {
        const [found] = await tx
          .select({ buyerOrgId: l.buyerOrgId })
          .from(l)
          .where(eq(l.code, code));
        if (!found) throw unknownInvite();
        // The business's links change one at a time (as its invites are made), so two of its
        // codes used at once by one supplier never join it twice.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`commerce.csl:${found.buyerOrgId}`}))`,
        );
        const [current] = await tx.select().from(l).where(eq(l.code, code)).for('update');
        if (!current || current.status !== 'invited') throw unknownInvite();
        if (current.buyerOrgId === sellerOrgId) {
          throw new AppError(
            'SUPPLIER_OWN_BUSINESS',
            422,
            'A business does not join itself as its own supplier.',
          );
        }
        const [joined] = await tx
          .select({ id: l.id })
          .from(l)
          .where(
            and(
              eq(l.buyerOrgId, current.buyerOrgId),
              eq(l.sellerOrgId, sellerOrgId),
              eq(l.status, 'active'),
            ),
          );
        if (joined) {
          throw new AppError(
            'SUPPLIER_ALREADY_LINKED',
            409,
            'Your business is already this buyer’s supplier.',
          );
        }
        return move(tx, current, 'active', actor, {
          sellerOrgId,
          acceptedBy: actor.id,
          acceptedAt: clock.now(),
        });
      });
    },

    /** The supplier's buyers: the links it joined, the latest first. */
    listForSeller: (sellerOrgId: string) =>
      db
        .select()
        .from(l)
        .where(eq(l.sellerOrgId, sellerOrgId))
        .orderBy(desc(l.acceptedAt))
        .limit(LIST_LIMIT),

    /** The supplier ends a link it joined; another supplier's looks absent. */
    endBySeller: (sellerOrgId: string, id: string, actor: Actor) =>
      end(and(eq(l.id, id), eq(l.sellerOrgId, sellerOrgId)), 'supplier', actor),
  };
}

export type SupplierLinks = ReturnType<typeof createSupplierLinks>;
