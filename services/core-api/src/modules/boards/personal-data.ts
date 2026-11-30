// Boards' part in a person's data rights (docs/design/data-rights.md §6; storefront.md boards,
// client-boards.md §2).
// Export: the boards they own with their items and their client links (never the link's token,
// nor the client's contact HMAC or hint, which are the client's), and the decisions they made as
// someone's client. Clients' decisions on their boards are the clients' and stay out.
// Erasure:
// - their own boards, items, links and the decisions on them: delete (data only they use);
// - decisions they made on another designer's board: detach, the comment replaced with
//   "[erased]"; the decision and its price stay, since the designer converts from them (C5);
// - the links they were sent: detach, the contact HMAC and hint replaced, so the link no longer
//   names them (a link sent to them is found by their decisions; one never opened names them only
//   by an HMAC of a contact Identity erases).
// Blocks nothing.
import { ERASED_TEXT, safeRows, type PersonalRecords } from '@platform/contracts/data-rights';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import { moodboardDecisions, moodboardItems, moodboards, moodboardShares } from './schema';

async function ownedBoards(tx: Tx, userId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: moodboards.id })
    .from(moodboards)
    .where(eq(moodboards.ownerId, userId));
  return rows.map((b) => b.id);
}

/** Deletes the person's own boards and everything on them; counts by data class. */
async function deleteOwn(tx: Tx, userId: string): Promise<Record<string, number>> {
  const boardIds = await ownedBoards(tx, userId);
  if (boardIds.length === 0) {
    return { boards: 0, 'board items': 0, 'board links': 0, 'board decisions': 0 };
  }
  const items = tx
    .select({ id: moodboardItems.id })
    .from(moodboardItems)
    .where(inArray(moodboardItems.boardId, boardIds));
  const decisions = await tx
    .delete(moodboardDecisions)
    .where(inArray(moodboardDecisions.itemId, items))
    .returning({ itemId: moodboardDecisions.itemId });
  const deletedItems = await tx
    .delete(moodboardItems)
    .where(inArray(moodboardItems.boardId, boardIds))
    .returning({ id: moodboardItems.id });
  const links = await tx
    .delete(moodboardShares)
    .where(inArray(moodboardShares.boardId, boardIds))
    .returning({ id: moodboardShares.id });
  const boards = await tx
    .delete(moodboards)
    .where(inArray(moodboards.id, boardIds))
    .returning({ id: moodboards.id });
  return {
    boards: boards.length,
    'board items': deletedItems.length,
    'board links': links.length,
    'board decisions': decisions.length,
  };
}

/** Detaches what the person left on other designers' boards as their client. */
async function detachAsClient(tx: Tx, userId: string): Promise<Record<string, number>> {
  const comments = await tx
    .update(moodboardDecisions)
    .set({ comment: ERASED_TEXT })
    .where(
      and(
        eq(moodboardDecisions.decidedBy, userId),
        isNotNull(moodboardDecisions.comment),
        ne(moodboardDecisions.comment, ERASED_TEXT),
      ),
    )
    .returning({ itemId: moodboardDecisions.itemId });
  const sentTo = tx
    .select({ id: moodboardDecisions.shareId })
    .from(moodboardDecisions)
    .where(eq(moodboardDecisions.decidedBy, userId));
  const links = await tx
    .update(moodboardShares)
    .set({ contactHmac: ERASED_TEXT, contactHint: ERASED_TEXT })
    .where(and(inArray(moodboardShares.id, sentTo), ne(moodboardShares.contactHint, ERASED_TEXT)))
    .returning({ id: moodboardShares.id });
  return { 'client board decisions': comments.length, 'client board links': links.length };
}

export function boardsPersonalData(deps: { db: Db; clock: Clock }): PersonalDataPart {
  const { db } = deps;

  return {
    name: 'core-api.boards',

    async export(userId): Promise<PersonalRecords> {
      const boards = await db
        .select({
          id: moodboards.id,
          name: moodboards.name,
          marginBps: moodboards.marginBps,
          showPrices: moodboards.showPrices,
          createdAt: moodboards.createdAt,
          updatedAt: moodboards.updatedAt,
        })
        .from(moodboards)
        .where(eq(moodboards.ownerId, userId))
        .orderBy(asc(moodboards.createdAt));
      const boardIds = boards.map((b) => b.id);
      const items =
        boardIds.length === 0
          ? []
          : await db
              .select()
              .from(moodboardItems)
              .where(inArray(moodboardItems.boardId, boardIds))
              .orderBy(asc(moodboardItems.addedAt));
      const links =
        boardIds.length === 0
          ? []
          : await db
              .select({
                id: moodboardShares.id,
                boardId: moodboardShares.boardId,
                contactKind: moodboardShares.contactKind,
                city: moodboardShares.city,
                pincode: moodboardShares.pincode,
                buyerOrgId: moodboardShares.buyerOrgId,
                expiresAt: moodboardShares.expiresAt,
                revokedAt: moodboardShares.revokedAt,
                firstOpenedAt: moodboardShares.firstOpenedAt,
                convertedAt: moodboardShares.convertedAt,
                createdAt: moodboardShares.createdAt,
              })
              .from(moodboardShares)
              .where(inArray(moodboardShares.boardId, boardIds))
              .orderBy(asc(moodboardShares.createdAt));
      const decisions = await db
        .select({
          shareId: moodboardDecisions.shareId,
          itemId: moodboardDecisions.itemId,
          decision: moodboardDecisions.decision,
          comment: moodboardDecisions.comment,
          unitPricePaise: moodboardDecisions.unitPricePaise,
          priceKind: moodboardDecisions.priceKind,
          decidedAt: moodboardDecisions.decidedAt,
        })
        .from(moodboardDecisions)
        .where(eq(moodboardDecisions.decidedBy, userId))
        .orderBy(asc(moodboardDecisions.decidedAt));
      return {
        boards: safeRows(boards),
        board_items: safeRows(items),
        board_links: safeRows(links),
        client_decisions: safeRows(decisions),
      };
    },

    blockers: async () => [],

    erase(userId) {
      return db.transaction(async (tx) => {
        const deleted = await deleteOwn(tx, userId);
        const detached = await detachAsClient(tx, userId);
        return { deleted, detached, held: [] };
      });
    },
  };
}
