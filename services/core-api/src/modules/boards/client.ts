// Client boards (docs/design/client-boards.md C1–C5): a designer prices a board at trade, shares
// it as a link to their client's phone or email, the verified client decides on each item, and
// the designer converts the approved items into their own cart. No money passes through the link
// (D21). The client's contact is kept only as a keyed hash and a hint (ADR-0013).
import { createHash, randomBytes } from 'node:crypto';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  clientContact,
  clientUnitPaise,
  contactHint,
  contactHmac,
  contactMatches,
  shareExpiry,
  shareState,
  shown,
  shownDecision,
  tradeUnitPaise,
  type Decision,
} from './client-rules';
import {
  moodboardDecisions as decisions,
  moodboardItems as items,
  moodboards as boards,
  moodboardShares as shares,
  type Moodboard,
  type MoodboardDecision,
  type MoodboardItem,
  type MoodboardShare,
} from './schema';
import type { Actor } from './service';
import { CLIENT_LINK_DAYS } from './settings';
import { shippedSettings, type SettingsReader } from '../settings';

/** Where a link prices its items: the city the designer shared for (Q5). */
export interface ClientPlace {
  city: string;
  pincode: string | null;
}

/** What client boards ask of Commerce, Catalogue and Identity, wired in app.ts (§6). */
export interface ClientBoardPorts {
  /**
   * Commerce: each variant's buy box winner at the place for its quantity, with the trade tier's
   * discount of the business bought for (C2); a variant nobody offers there is left out.
   */
  price(
    lines: readonly { variantId: string; quantity: number }[],
    place: ClientPlace,
    buyerOrgId: string | null,
  ): Promise<Map<string, { pricePaise: bigint; tierDiscountBps: number }>>;
  /** Commerce: the verified business the customer's cart is bought for now, else null (T1). */
  buyerNow(customerId: string, memberOrgIds: readonly string[]): Promise<string | null>;
  /** Commerce: buy the cart for this business (or oneself); throws as the cart does (T1). */
  chooseBuyer(
    customerId: string,
    orgId: string | null,
    memberOrgIds: readonly string[],
  ): Promise<void>;
  /** Commerce: one line set in the customer's cart; refusals are 4xx AppErrors (C5). */
  cartSet(
    customerId: string,
    line: { variantId: string; quantity: number },
    place: ClientPlace,
  ): Promise<void>;
  /** Catalogue: the variant id of each known SKU. */
  variantIdsBySku(skus: readonly string[]): Promise<Map<string, string>>;
  /** Identity: the person's primary verified phone and email, asked each time (C3); 503 if down. */
  contactsOf(userId: string): Promise<{ phone: string | null; email: string | null }>;
}

export type BuyerNotice = 'not_a_member' | 'not_verified';

/** An item with the prices the board's owner sees. */
export interface PricedItem {
  item: MoodboardItem;
  tradeUnitPaise: bigint | null;
  clientUnitPaise: bigint | null;
}

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const gone = () => new AppError('NOT_FOUND', 404, 'This link is not available.');
const notFound = () => new AppError('NOT_FOUND', 404, 'No such board.');

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function createClientBoards(deps: {
  db: Db;
  clock: Clock;
  /** C3: core-api's hash key (base64), the CRM's. */
  hmacKey: string;
  ports: ClientBoardPorts;
  /** The settings register (configuration.md S3); the shipped defaults when not given. */
  settings?: SettingsReader | undefined;
}) {
  const { db, clock, hmacKey, ports } = deps;
  const settings = deps.settings ?? shippedSettings;

  const audit = (
    exec: Pick<Db, 'insert'>,
    actor: Actor,
    action: string,
    id: string,
    after: unknown,
  ) =>
    writeAudit(
      exec,
      {
        actor: { type: 'user', id: actor.id },
        action,
        aggregate: { type: 'board', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  async function own(exec: Db | Tx, ownerId: string, boardId: string, lock = false) {
    const query = exec
      .select()
      .from(boards)
      .where(and(eq(boards.id, boardId), eq(boards.ownerId, ownerId)));
    const [board] = lock ? await query.for('update') : await query;
    if (!board) throw notFound();
    return board;
  }

  const itemsOf = (boardId: string) =>
    db
      .select()
      .from(items)
      .where(eq(items.boardId, boardId))
      .orderBy(desc(items.addedAt), desc(items.id));

  const decisionsOf = (shareId: string) =>
    db.select().from(decisions).where(eq(decisions.shareId, shareId));

  /** C3: a live link by its token with its board, or 404 whatever the reason. */
  async function live(token: string): Promise<{ share: MoodboardShare; board: Moodboard }> {
    const [row] = await db
      .select({ share: shares, board: boards })
      .from(shares)
      .innerJoin(boards, eq(boards.id, shares.boardId))
      .where(eq(shares.tokenHash, hashOf(token)));
    if (!row || shareState(row.share, clock.now()) !== 'live') throw gone();
    return row;
  }

  /** §4: the link's first opening is kept, once. */
  async function opened(share: MoodboardShare): Promise<void> {
    if (share.firstOpenedAt) return;
    await db
      .update(shares)
      .set({ firstOpenedAt: sql`coalesce(${shares.firstOpenedAt}, ${clock.now()})` })
      .where(eq(shares.id, share.id));
  }

  /** The link that is not revoked (live or expired), if the board has one. */
  async function current(boardId: string): Promise<MoodboardShare | undefined> {
    const [share] = await db
      .select()
      .from(shares)
      .where(and(eq(shares.boardId, boardId), isNull(shares.revokedAt)));
    return share;
  }

  /** C2: each item's trade and client unit prices at the place for the business bought for. */
  async function priced(
    board: Moodboard,
    list: readonly MoodboardItem[],
    place: ClientPlace,
    buyerOrgId: string | null,
  ): Promise<PricedItem[]> {
    const variantOf = await ports.variantIdsBySku([
      ...new Set(list.flatMap((i) => (i.sku ? [i.sku] : []))),
    ]);
    const lines = list.flatMap((i) => {
      const variantId = i.sku ? variantOf.get(i.sku) : undefined;
      return variantId ? [{ variantId, quantity: i.quantity ?? 1 }] : [];
    });
    const offers = lines.length > 0 ? await ports.price(lines, place, buyerOrgId) : new Map();
    return list.map((item) => {
      const variantId = item.sku ? variantOf.get(item.sku) : undefined;
      const offer = variantId ? offers.get(variantId) : undefined;
      // §5: no variant, or no offer at the place, has no price; the client may still decide.
      const trade = offer ? tradeUnitPaise(offer.pricePaise, offer.tierDiscountBps) : null;
      return {
        item,
        tradeUnitPaise: trade,
        clientUnitPaise: trade === null ? null : clientUnitPaise(trade, board.marginBps),
      };
    });
  }

  /** C2: the board as the client sees it; only the price its mode shows (none is not priced). */
  async function clientView(share: MoodboardShare, board: Moodboard) {
    const list = await itemsOf(board.id);
    const prices =
      board.showPrices === 'none'
        ? list.map((item) => ({ item, tradeUnitPaise: null, clientUnitPaise: null }))
        : await priced(board, list, { city: share.city, pincode: share.pincode }, share.buyerOrgId);
    return {
      board,
      share,
      items: prices.map((p) => ({
        item: p.item,
        ...shown(board.showPrices, p.tradeUnitPaise, p.clientUnitPaise),
      })),
    };
  }

  /** C2: the client's decisions, a kept price only while the mode still shows its kind. */
  const shownDecisions = async (share: MoodboardShare, board: Moodboard) =>
    (await decisionsOf(share.id)).map((d) => shownDecision(board.showPrices, d));

  /** C4: whether this person's verified contact is the one the link was shared with. */
  async function verifiedFor(share: MoodboardShare, board: Moodboard, userId: string) {
    if (userId === board.ownerId) return false;
    const contacts = await ports.contactsOf(userId);
    return contactMatches(hmacKey, share, contacts[share.contactKind]);
  }

  return {
    /**
     * C3: a new link to the client's phone or email; sharing again revokes the last, in the same
     * transaction. The token is answered this once; only its hash is kept.
     */
    async share(
      ownerId: string,
      boardId: string,
      input: { contact: string; city: string; pincode: string | null },
      memberOrgIds: readonly string[],
      actor: Actor,
    ) {
      const contact = clientContact(input.contact);
      if (!contact) {
        throw new AppError('CONTACT_INVALID', 422, 'Give the client’s mobile number or email.');
      }
      await own(db, ownerId, boardId);
      // Q5: the business the designer buys for now prices the link.
      const buyerOrgId = await ports.buyerNow(ownerId, memberOrgIds);
      const token = randomBytes(32).toString('base64url');
      const share = await db.transaction(async (tx) => {
        await own(tx, ownerId, boardId, true);
        const now = clock.now();
        const revoked = await tx
          .update(shares)
          .set({ revokedAt: now })
          .where(and(eq(shares.boardId, boardId), isNull(shares.revokedAt)))
          .returning({ id: shares.id });
        const [inserted] = await tx
          .insert(shares)
          .values({
            id: newId('bsh'),
            boardId,
            tokenHash: hashOf(token),
            contactKind: contact.kind,
            contactHmac: contactHmac(hmacKey, contact.kind, contact.value),
            contactHint: contactHint(contact.kind, contact.value),
            city: input.city,
            pincode: input.pincode,
            buyerOrgId,
            expiresAt: shareExpiry(now, settings.at(CLIENT_LINK_DAYS, now)),
            createdAt: now,
          })
          .returning();
        await audit(tx, actor, 'board.shared', boardId, {
          shareId: inserted!.id,
          revoked: revoked.length,
        });
        return inserted!;
      });
      return { share, token };
    },

    /** C3: ends the board's live link. */
    async revoke(ownerId: string, boardId: string, actor: Actor): Promise<MoodboardShare> {
      return db.transaction(async (tx) => {
        await own(tx, ownerId, boardId, true);
        const [share] = await tx
          .update(shares)
          .set({ revokedAt: clock.now() })
          .where(and(eq(shares.boardId, boardId), isNull(shares.revokedAt)))
          .returning();
        if (!share) throw new AppError('NOT_FOUND', 404, 'This board has no link.');
        await audit(tx, actor, 'board.share_revoked', boardId, { shareId: share.id });
        return share;
      });
    },

    /**
     * §4: the board with each item's trade and client prices at a place, for the cart's buyer
     * now; its link and the client's decisions.
     */
    async designerView(
      ownerId: string,
      boardId: string,
      place: ClientPlace,
      memberOrgIds: readonly string[],
    ) {
      const board = await own(db, ownerId, boardId);
      const buyerOrgId = await ports.buyerNow(ownerId, memberOrgIds);
      const [list, share] = await Promise.all([
        itemsOf(boardId).then((l) => priced(board, l, place, buyerOrgId)),
        current(boardId),
      ]);
      return {
        board,
        buyerOrgId,
        items: list,
        share: share ?? null,
        state: share ? shareState(share, clock.now()) : null,
        decisions: share ? await decisionsOf(share.id) : [],
      };
    },

    /** §4: the board as the client sees it, without decisions; the first opening is kept. */
    async open(token: string) {
      const { share, board } = await live(token);
      await opened(share);
      return clientView(share, board);
    },

    /** C4: the same for a signed-in person, with their decisions when they are the client. */
    async review(token: string, userId: string) {
      const { share, board } = await live(token);
      // §4: a signed-in client opening the link counts; the owner previewing it does not.
      if (userId !== board.ownerId) await opened(share);
      const verified = await verifiedFor(share, board, userId);
      return {
        ...(await clientView(share, board)),
        verified,
        decisions: verified ? await shownDecisions(share, board) : [],
      };
    },

    /** C4: the verified client's decisions, each with the unit price they were shown. */
    async decide(
      token: string,
      userId: string,
      wanted: readonly { itemId: string; decision: Decision; comment: string | null }[],
      requestId?: string,
    ): Promise<MoodboardDecision[]> {
      const { share, board } = await live(token);
      if (userId === board.ownerId) {
        throw new AppError('OWN_BOARD', 403, 'This is your own board: your client decides.');
      }
      if (!(await verifiedFor(share, board, userId))) {
        throw new AppError(
          'NOT_VERIFIED',
          403,
          'Sign in with the mobile number or email this board was shared with.',
        );
      }
      const view = await clientView(share, board);
      const onBoard = new Map(view.items.map((i) => [i.item.id, i]));
      if (wanted.some((w) => !onBoard.has(w.itemId))) {
        throw new AppError('ITEM_NOT_ON_BOARD', 422, 'Decide only on this board’s items.');
      }
      await db.transaction(async (tx) => {
        // The link may have been revoked since it was read: decided only while it lives (C4).
        const [locked] = await tx
          .select()
          .from(shares)
          .where(eq(shares.id, share.id))
          .for('update');
        if (!locked || shareState(locked, clock.now()) !== 'live') throw gone();
        // And the items may have been removed: held until the decisions are in (C4).
        const held = await tx
          .select({ id: items.id })
          .from(items)
          .where(
            and(
              eq(items.boardId, board.id),
              inArray(
                items.id,
                wanted.map((w) => w.itemId),
              ),
            ),
          )
          .for('share');
        if (held.length !== wanted.length) {
          throw new AppError('ITEM_NOT_ON_BOARD', 422, 'Decide only on this board’s items.');
        }
        const now = clock.now();
        for (const w of wanted) {
          const { unitPricePaise, priceKind } = onBoard.get(w.itemId)!;
          const values = {
            decision: w.decision,
            comment: w.comment,
            unitPricePaise,
            priceKind,
            decidedBy: userId,
            decidedAt: now,
          };
          await tx
            .insert(decisions)
            .values({ shareId: share.id, itemId: w.itemId, ...values })
            .onConflictDoUpdate({ target: [decisions.shareId, decisions.itemId], set: values });
        }
        // Comments are the client's words: counts only.
        await audit(tx, { id: userId, requestId }, 'board.client_decided', board.id, {
          shareId: share.id,
          approved: wanted.filter((w) => w.decision === 'approved').length,
          rejected: wanted.filter((w) => w.decision === 'rejected').length,
        });
      });
      return shownDecisions(share, board);
    },

    /**
     * C5: the approved items set in the owner's cart at the link's place, bought for the link's
     * business again; what cannot go in is reported with why, never lost. The link may have
     * expired: its decisions stand.
     */
    async convert(ownerId: string, boardId: string, memberOrgIds: readonly string[], actor: Actor) {
      await own(db, ownerId, boardId);
      const share = await current(boardId);
      if (!share) {
        throw new AppError('NO_LIVE_LINK', 409, 'Share the board, and let the client decide.');
      }
      const approved = await db
        .select({ item: items })
        .from(decisions)
        .innerJoin(items, eq(items.id, decisions.itemId))
        .where(and(eq(decisions.shareId, share.id), eq(decisions.decision, 'approved')))
        .orderBy(desc(items.addedAt), desc(items.id));
      // T1, checked as the cart checks it: a business that no longer holds leaves the cart at
      // list prices, bought for the designer themselves.
      let buyerNotice: BuyerNotice | null = null;
      try {
        await ports.chooseBuyer(ownerId, share.buyerOrgId, memberOrgIds);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        if (error.code === 'NOT_A_MEMBER') buyerNotice = 'not_a_member';
        else if (error.code === 'BUYER_NOT_VERIFIED') buyerNotice = 'not_verified';
        else throw error;
        await ports.chooseBuyer(ownerId, null, memberOrgIds);
      }
      const variantOf = await ports.variantIdsBySku([
        ...new Set(approved.flatMap(({ item }) => (item.sku ? [item.sku] : []))),
      ]);
      const place = { city: share.city, pincode: share.pincode };
      const added: { itemId: string; variantId: string; quantity: number }[] = [];
      const skipped: { itemId: string; code: string }[] = [];
      for (const { item } of approved) {
        if (!item.sku) {
          skipped.push({ itemId: item.id, code: 'needs_variant' });
          continue;
        }
        if (item.quantity === null) {
          skipped.push({ itemId: item.id, code: 'needs_quantity' });
          continue;
        }
        const variantId = variantOf.get(item.sku);
        if (!variantId) {
          skipped.push({ itemId: item.id, code: 'variant_unavailable' });
          continue;
        }
        try {
          // The cart sets the line's quantity: converting again never adds twice.
          await ports.cartSet(ownerId, { variantId, quantity: item.quantity }, place);
          added.push({ itemId: item.id, variantId, quantity: item.quantity });
        } catch (error) {
          if (!(error instanceof AppError) || error.status >= 500) throw error;
          skipped.push({ itemId: item.id, code: error.code });
        }
      }
      await db.transaction(async (tx) => {
        await tx.update(shares).set({ convertedAt: clock.now() }).where(eq(shares.id, share.id));
        await audit(tx, actor, 'board.converted', boardId, {
          shareId: share.id,
          added: added.length,
          skipped: skipped.length,
          buyerNotice,
        });
      });
      return { added, skipped, buyerNotice };
    },
  };
}

export type ClientBoards = ReturnType<typeof createClientBoards>;
