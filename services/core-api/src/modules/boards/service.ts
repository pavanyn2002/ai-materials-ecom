// Moodboards (docs/design/storefront.md §2–§4, client-boards.md): a customer's saved boards of
// products. Every read and write is the owner's own (SF6); a guest board moves in once by its
// reference (SF7). Products are read through Catalogue's port and kept as a snapshot.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, count, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { shippedSettings, type SettingsReader } from '../settings';
import { BOARDS_PER_CUSTOMER, ITEMS_PER_BOARD, MAX_MARGIN } from './settings';
import type { ShowPrices } from './client-rules';
import {
  MAX_NAME,
  sameItem,
  skipReason,
  type BoardProduct,
  type ItemKey,
  type SkipReason,
} from './rules';
import {
  moodboardDecisions as decisions,
  moodboardItems as items,
  moodboards as boards,
  type Moodboard,
} from './schema';
import type { MoodboardItem } from './schema';

/** A published platform `board` template (client-boards.md Q4). */
export interface BoardTemplate {
  key: string;
  name: string;
  room: string;
  items: Wanted[];
}

/** What Boards reads elsewhere, wired in app.ts (§4). */
export interface BoardPorts {
  /** The product on sale with this slug, or undefined when there is none. */
  product(slug: string): Promise<BoardProduct | undefined>;
  /** Templates: the published platform `board` templates. */
  boardTemplates(): Promise<BoardTemplate[]>;
}

export interface Actor {
  id: string;
  requestId?: string | undefined;
}

export interface Wanted {
  productSlug: string;
  sku?: string | null | undefined;
  /** client-boards.md §2: how many, and the designer's words, as a template gives them. */
  quantity?: number | null | undefined;
  spec?: string | null | undefined;
}

export interface Skipped {
  productSlug: string;
  sku: string | null;
  reason: SkipReason;
}

export interface BoardSummary {
  board: Moodboard;
  itemCount: number;
  /** Up to four thumbnails, newest first. */
  covers: string[];
}

/** An item's changes; what is left out stays as it is (client-boards.md §4). */
export interface ItemChanges {
  sku?: string | null | undefined;
  quantity?: number | null | undefined;
  spec?: string | null | undefined;
}

/** A board's settings; what is left out stays as it is (client-boards.md §4). */
export interface BoardChanges {
  name?: string | undefined;
  marginBps?: number | undefined;
  showPrices?: ShowPrices | undefined;
}

/** How many covers a board's summary shows. */
const COVERS = 4;

const notFound = () => new AppError('NOT_FOUND', 404, 'No such board.');

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function createBoards({
  db,
  clock,
  ports,
  settings = shippedSettings,
  onRemoved,
}: {
  db: Db;
  clock: Clock;
  ports: BoardPorts;
  /** The settings register (configuration.md S3); the shipped defaults when not given. */
  settings?: SettingsReader | undefined;
  /**
   * Told in the deleting transaction (own-photo-visualiser.md R2): the rooms saved to the board
   * are no longer saved, so their photos fall back to their upload's end.
   */
  onRemoved?: ((tx: Tx, boardId: string) => Promise<void>) | undefined;
}) {
  const maxBoards = () => settings.at(BOARDS_PER_CUSTOMER);
  const maxItems = () => settings.at(ITEMS_PER_BOARD);
  /** §2: a margin at most the highest the settings allow now (the route's bound is 100%). */
  const withinMargin = (marginBps: number) => {
    const most = settings.at(MAX_MARGIN);
    if (marginBps > most) {
      throw new AppError('MARGIN_TOO_HIGH', 422, `A margin is at most ${most / 100}%.`);
    }
    return marginBps;
  };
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

  /** The owner's board, locked for the rest of the transaction; anyone else's is missing. */
  async function ownLocked(tx: Tx, ownerId: string, boardId: string): Promise<Moodboard> {
    const [board] = await tx
      .select()
      .from(boards)
      .where(and(eq(boards.id, boardId), eq(boards.ownerId, ownerId)))
      .for('update');
    if (!board) throw notFound();
    return board;
  }

  async function own(ownerId: string, boardId: string): Promise<Moodboard> {
    const [board] = await db
      .select()
      .from(boards)
      .where(and(eq(boards.id, boardId), eq(boards.ownerId, ownerId)));
    if (!board) throw notFound();
    return board;
  }

  const itemsOf = (exec: Pick<Db, 'select'>, boardId: string) =>
    exec
      .select()
      .from(items)
      .where(eq(items.boardId, boardId))
      .orderBy(desc(items.addedAt), desc(items.id));

  /** SF6: one owner's new boards in turn, so the limit holds; answers how many they keep. */
  async function holdOwner(tx: Tx, ownerId: string): Promise<number> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`boards.owner:${ownerId}`}))`);
    const [held] = await tx.select({ n: count() }).from(boards).where(eq(boards.ownerId, ownerId));
    return held?.n ?? 0;
  }

  const atLimit = () => new AppError('BOARD_LIMIT', 409, `Keep at most ${maxBoards()} boards.`);

  /** The products asked for, each resolved once; what cannot be saved is skipped with why. */
  async function resolve(wanted: readonly Wanted[]) {
    const slugs = [...new Set(wanted.map((w) => w.productSlug))];
    const found = new Map(
      await Promise.all(slugs.map(async (slug) => [slug, await ports.product(slug)] as const)),
    );
    const keep: { product: BoardProduct; key: ItemKey; wanted: Wanted }[] = [];
    const skipped: Skipped[] = [];
    for (const w of wanted) {
      const product = found.get(w.productSlug);
      const sku = w.sku ?? null;
      const reason = skipReason(product, sku);
      if (reason || !product) {
        skipped.push({ productSlug: w.productSlug, sku, reason: reason ?? 'not_on_sale' });
        continue;
      }
      const key = { productId: product.id, sku };
      if (!keep.some((k) => sameItem(k.key, key))) keep.push({ product, key, wanted: w });
    }
    return { keep, skipped };
  }

  const itemRow = (
    boardId: string,
    product: BoardProduct,
    sku: string | null,
    at: Date,
    wanted?: Wanted,
  ) => ({
    id: newId('bdi'),
    boardId,
    productId: product.id,
    productSlug: product.slug,
    sku,
    title: product.title,
    brand: product.brand,
    categoryName: product.categoryName,
    imageUrl: product.imageUrl,
    quantity: wanted?.quantity ?? null,
    spec: wanted?.spec ?? null,
    addedAt: at,
  });

  /** Moves the board to the top of the owner's list. */
  const touch = (tx: Tx, boardId: string, at: Date) =>
    tx.update(boards).set({ updatedAt: at }).where(eq(boards.id, boardId));

  /** The things a new board starts with: those given, or a published template's (C6). */
  async function startingItems(input: { items?: readonly Wanted[]; templateKey?: string }) {
    if (input.templateKey === undefined) return (input.items ?? []).slice(0, maxItems());
    const template = (await ports.boardTemplates()).find((t) => t.key === input.templateKey);
    if (!template) throw new AppError('TEMPLATE_UNKNOWN', 422, 'There is no such board template.');
    return template.items;
  }

  return {
    /** The owner's boards, last changed first, with counts and covers. */
    async list(ownerId: string): Promise<BoardSummary[]> {
      const rows = await db
        .select()
        .from(boards)
        .where(eq(boards.ownerId, ownerId))
        .orderBy(desc(boards.updatedAt), desc(boards.id));
      if (rows.length === 0) return [];
      const ids = rows.map((b) => b.id);
      const [counts, pictures] = await Promise.all([
        db
          .select({ boardId: items.boardId, n: count() })
          .from(items)
          .where(inArray(items.boardId, ids))
          .groupBy(items.boardId),
        db
          .select({ boardId: items.boardId, imageUrl: items.imageUrl })
          .from(items)
          .where(and(inArray(items.boardId, ids), sql`${items.imageUrl} is not null`))
          .orderBy(desc(items.addedAt), desc(items.id)),
      ]);
      const countOf = new Map(counts.map((c) => [c.boardId, c.n]));
      return rows.map((board) => ({
        board,
        itemCount: countOf.get(board.id) ?? 0,
        covers: pictures
          .filter((p) => p.boardId === board.id)
          .slice(0, COVERS)
          .map((p) => p.imageUrl!),
      }));
    },

    /** One of the owner's boards with its items, newest first. */
    async get(ownerId: string, boardId: string) {
      const board = await own(ownerId, boardId);
      return { board, items: await itemsOf(db, board.id) };
    },

    /** Q4: the published platform `board` templates. */
    boardTemplates: () => ports.boardTemplates(),

    /**
     * A new board, optionally with things on it, given or from a template (C6). With a
     * `clientRef` this owner used before, the board it made comes back unchanged (SF7).
     * `created` says which happened.
     */
    async create(
      ownerId: string,
      input: {
        name: string;
        clientRef?: string | undefined;
        items?: readonly Wanted[];
        templateKey?: string;
      },
      actor: Actor,
    ) {
      const { keep, skipped } = await resolve(await startingItems(input));
      return db.transaction(async (tx) => {
        // One owner's creations in turn, so the limit and the reference both hold (SF6, SF7).
        const held = await holdOwner(tx, ownerId);
        if (input.clientRef) {
          const [existing] = await tx
            .select()
            .from(boards)
            .where(and(eq(boards.ownerId, ownerId), eq(boards.clientRef, input.clientRef)));
          if (existing) {
            return {
              created: false,
              board: existing,
              items: await itemsOf(tx, existing.id),
              skipped: [] as Skipped[],
            };
          }
        }
        if (held >= maxBoards()) throw atLimit();
        const now = clock.now();
        const [board] = await tx
          .insert(boards)
          .values({
            id: newId('brd'),
            ownerId,
            name: input.name,
            clientRef: input.clientRef ?? null,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        if (keep.length > 0) {
          await tx
            .insert(items)
            .values(
              keep.map(({ product, key, wanted }) =>
                itemRow(board!.id, product, key.sku, now, wanted),
              ),
            );
        }
        await audit(tx, actor, 'board.created', board!.id, {
          items: keep.length,
          skipped: skipped.length,
          fromGuest: input.clientRef !== undefined,
          fromTemplate: input.templateKey !== undefined,
        });
        return { created: true, board: board!, items: await itemsOf(tx, board!.id), skipped };
      });
    },

    /** C6: a copy of one's own board, its items and price settings, never its link. */
    async duplicate(ownerId: string, boardId: string, name: string | undefined, actor: Actor) {
      return db.transaction(async (tx) => {
        const held = await holdOwner(tx, ownerId);
        const source = await ownLocked(tx, ownerId, boardId);
        if (held >= maxBoards()) throw atLimit();
        const now = clock.now();
        const [board] = await tx
          .insert(boards)
          .values({
            id: newId('brd'),
            ownerId,
            name: name ?? `${source.name} (copy)`.slice(0, MAX_NAME),
            marginBps: source.marginBps,
            showPrices: source.showPrices,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        const copied = await itemsOf(tx, boardId);
        if (copied.length > 0) {
          await tx
            .insert(items)
            .values(copied.map((i) => ({ ...i, id: newId('bdi'), boardId: board!.id })));
        }
        await audit(tx, actor, 'board.duplicated', board!.id, {
          from: boardId,
          items: copied.length,
        });
        return { board: board!, items: await itemsOf(tx, board!.id) };
      });
    },

    /** The board's name and price settings (client-boards.md §4). */
    async update(ownerId: string, boardId: string, changes: BoardChanges, actor: Actor) {
      return db.transaction(async (tx) => {
        await ownLocked(tx, ownerId, boardId);
        const [board] = await tx
          .update(boards)
          .set({
            ...(changes.name !== undefined ? { name: changes.name } : {}),
            ...(changes.marginBps !== undefined
              ? { marginBps: withinMargin(changes.marginBps) }
              : {}),
            ...(changes.showPrices !== undefined ? { showPrices: changes.showPrices } : {}),
            updatedAt: clock.now(),
          })
          .where(eq(boards.id, boardId))
          .returning();
        // The name is the customer's own words: the audit row says only that it changed.
        await audit(tx, actor, 'board.updated', boardId, {
          renamed: changes.name !== undefined,
          marginBps: board!.marginBps,
          showPrices: board!.showPrices,
        });
        return board!;
      });
    },

    /**
     * For the own-photo visualiser (own-photo-visualiser.md R2): holds the person's own board in
     * `tx` until it ends, so a deletion waits for it (and then unsaves what it saved) or has
     * already happened; false when the board is not theirs or is gone.
     */
    async hold(tx: Tx, ownerId: string, boardId: string): Promise<boolean> {
      const [board] = await tx
        .select({ id: boards.id })
        .from(boards)
        .where(and(eq(boards.id, boardId), eq(boards.ownerId, ownerId)))
        .for('share');
      return board !== undefined;
    },

    async remove(ownerId: string, boardId: string, actor: Actor): Promise<void> {
      await db.transaction(async (tx) => {
        await ownLocked(tx, ownerId, boardId);
        const [held] = await tx
          .select({ n: count() })
          .from(items)
          .where(eq(items.boardId, boardId));
        await tx.delete(boards).where(eq(boards.id, boardId));
        await onRemoved?.(tx, boardId);
        await audit(tx, actor, 'board.deleted', boardId, { items: held?.n ?? 0 });
      });
    },

    /** Saves a product (or one variant) on the board; saving it again returns the first item. */
    async addItem(ownerId: string, boardId: string, wanted: Wanted, actor: Actor) {
      const product = await ports.product(wanted.productSlug);
      const sku = wanted.sku ?? null;
      const reason = skipReason(product, sku);
      if (reason === 'not_on_sale' || !product) {
        throw new AppError('PRODUCT_NOT_ON_SALE', 422, 'That product is not on sale.');
      }
      if (reason === 'sku_unknown') {
        throw new AppError('SKU_UNKNOWN', 422, 'That product has no such variant.');
      }
      return db.transaction(async (tx) => {
        await ownLocked(tx, ownerId, boardId);
        const held = await tx
          .select()
          .from(items)
          .where(and(eq(items.boardId, boardId), eq(items.productId, product.id)));
        const same = held.find((i) => sameItem(i, { productId: product.id, sku }));
        if (same) return { created: false, item: same };
        const [total] = await tx
          .select({ n: count() })
          .from(items)
          .where(eq(items.boardId, boardId));
        if ((total?.n ?? 0) >= maxItems()) {
          throw new AppError('BOARD_FULL', 409, `A board holds at most ${maxItems()} things.`);
        }
        const now = clock.now();
        const [item] = await tx
          .insert(items)
          .values(itemRow(boardId, product, sku, now))
          .returning();
        await touch(tx, boardId, now);
        await audit(tx, actor, 'board.item_added', boardId, { productId: product.id, sku });
        return { created: true, item: item! };
      });
    },

    /** An item's variant, quantity and spec (client-boards.md §4); a SKU must be the product's. */
    async updateItem(
      ownerId: string,
      boardId: string,
      itemId: string,
      changes: ItemChanges,
      actor: Actor,
    ) {
      const [current] = await db
        .select()
        .from(items)
        .where(and(eq(items.id, itemId), eq(items.boardId, (await own(ownerId, boardId)).id)));
      if (!current) throw new AppError('NOT_FOUND', 404, 'No such item.');
      if (changes.sku) {
        const product = await ports.product(current.productSlug);
        if (!product) {
          throw new AppError('PRODUCT_NOT_ON_SALE', 422, 'That product is not on sale.');
        }
        if (skipReason(product, changes.sku)) {
          throw new AppError('SKU_UNKNOWN', 422, 'That product has no such variant.');
        }
      }
      return db.transaction(async (tx) => {
        await ownLocked(tx, ownerId, boardId);
        const [locked] = await tx
          .select()
          .from(items)
          .where(and(eq(items.id, itemId), eq(items.boardId, boardId)))
          .for('update');
        if (!locked) throw new AppError('NOT_FOUND', 404, 'No such item.');
        const set = {
          ...(changes.sku !== undefined && changes.sku !== locked.sku ? { sku: changes.sku } : {}),
          ...(changes.quantity !== undefined && changes.quantity !== locked.quantity
            ? { quantity: changes.quantity }
            : {}),
          ...(changes.spec !== undefined && changes.spec !== locked.spec
            ? { spec: changes.spec }
            : {}),
        };
        // Nothing changes: nothing to write, audit or clear.
        if (Object.keys(set).length === 0) return locked;
        if (set.sku !== undefined) {
          // The board keeps one item per product and variant.
          const [taken] = await tx
            .select({ id: items.id })
            .from(items)
            .where(
              and(
                eq(items.boardId, boardId),
                eq(items.productId, current.productId),
                sql`coalesce(${items.sku}, '') = ${changes.sku ?? ''}`,
                ne(items.id, itemId),
              ),
            );
          if (taken) {
            throw new AppError('ITEM_EXISTS', 409, 'That variant is already on the board.');
          }
        }
        const [item] = await tx.update(items).set(set).where(eq(items.id, itemId)).returning();
        // C4: the client decides on what is converted, so a changed item asks again.
        const cleared = await tx
          .delete(decisions)
          .where(eq(decisions.itemId, itemId))
          .returning({ shareId: decisions.shareId });
        await touch(tx, boardId, clock.now());
        // The spec is the designer's words: only whether it is there.
        await audit(tx, actor, 'board.item_updated', boardId, {
          itemId,
          sku: item!.sku,
          quantity: item!.quantity,
          hasSpec: item!.spec !== null,
          decisionsCleared: cleared.length,
        });
        return item!;
      });
    },

    async removeItem(ownerId: string, boardId: string, itemId: string, actor: Actor) {
      await db.transaction(async (tx) => {
        await ownLocked(tx, ownerId, boardId);
        const removed = await tx
          .delete(items)
          .where(and(eq(items.id, itemId), eq(items.boardId, boardId)))
          .returning({ id: items.id, productId: items.productId });
        if (removed.length === 0) throw new AppError('NOT_FOUND', 404, 'No such item.');
        await touch(tx, boardId, clock.now());
        await audit(tx, actor, 'board.item_removed', boardId, {
          productId: removed[0]!.productId,
        });
      });
    },
  };
}

export type Boards = ReturnType<typeof createBoards>;
export type { Moodboard, MoodboardItem };
