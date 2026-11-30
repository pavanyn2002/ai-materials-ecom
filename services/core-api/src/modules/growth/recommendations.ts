// Recommendations (docs/design/recommendations.md): the nightly frequently-bought-together count
// (RC2–RC4) and the read that answers both rails, each candidate checked on every read (RC1).
// Commerce's baskets and buy-box facts and Catalogue's products, collections and cards come
// through ports wired in app.ts, so Growth imports neither.
import { writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { asc, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import {
  fbtWindow,
  istHourOf,
  istStartOf,
  lookCandidates,
  merge,
  pairCounts,
  type Basket,
  type LookProduct,
  type RecommendationKind,
} from './recommend-rules';
import { growthFbtPairs, growthFbtRuns, type FbtRunRow } from './schema';
import {
  FBT_MAX_BASKET_PRODUCTS,
  FBT_MIN_BASKETS,
  FBT_PER_PRODUCT,
  FBT_RUN_HOUR,
  FBT_WINDOW_DAYS,
  LOOK_MINIMUM,
  RAIL_SIZE,
} from './settings';

/** A product card as collections show it. */
export interface RecommendedCard {
  id: string;
  slug: string;
  title: string;
  brand: string;
  image: { id: string; url: string; thumb: string | null; medium: string | null } | null;
  variantCount: number;
}

/** What recommendations read from Commerce and Catalogue (§6). */
export interface RecommendPorts {
  /** RC2: each checkout's distinct products over its orders delivered in [from, to). */
  baskets(from: Date, to: Date): Promise<Basket[]>;
  /** Products' categories and `room` values, whatever their status. */
  products(ids: readonly string[]): Promise<(LookProduct & { rooms: string[] })[]>;
  /** Published curated collections holding any of these, each product with its category. */
  collectionsHolding(
    ids: readonly string[],
  ): Promise<{ publishedAt: Date; products: LookProduct[] }[]>;
  /** Active products sharing any of the rooms (outside the category, when one is given), each
   * with its rooms, most recently published first. */
  roomMatches(
    rooms: readonly string[],
    notCategoryId: string | null,
    limit: number,
  ): Promise<(LookProduct & { rooms: string[] })[]>;
  /** RC1: of these, the active products in live categories offered and in stock now, in order. */
  cards(ids: readonly string[]): Promise<RecommendedCard[]>;
}

/** shortcut: a rail checks at most this many candidates, so one of mostly unavailable products
 * shows fewer; raise it if rails come up short. */
const MAX_CHECKED = 48;
const INSERT_CHUNK = 1000;
/** shortcut: each replica keeps answers in memory for CACHE_MS, at most CACHE_ENTRIES of them, so
 * RC1 may lag by that long; move to a shared cache if replicas multiply or the lag must shrink. */
const CACHE_MS = 30_000;
const CACHE_ENTRIES = 1000;

type Answer = Record<RecommendationKind, RecommendedCard[]>;

export function createRecommendations(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: RecommendPorts;
  /** A read whose availability check failed; the caller gets 503. */
  onError?: ((err: unknown) => void) | undefined;
}) {
  const { db, clock, settings, ports } = deps;

  /** RC4: the window's pairs replace every pair in one transaction, once per IST day. */
  async function run(window: { day: string; from: string; to: string }): Promise<FbtRunRow | null> {
    const [done] = await db.select().from(growthFbtRuns).where(eq(growthFbtRuns.day, window.day));
    if (done) return null;
    return db.transaction(async (tx) => {
      const now = clock.now();
      // Another replica's insert of the same day waits on this one, then finds it (RC4).
      const [started] = await tx
        .insert(growthFbtRuns)
        .values({
          day: window.day,
          windowFrom: window.from,
          windowTo: window.to,
          baskets: 0,
          pairs: 0,
          startedAt: now,
        })
        .onConflictDoNothing()
        .returning();
      if (!started) return null;
      const baskets = await ports.baskets(istStartOf(window.from), istStartOf(window.to));
      const pairs = pairCounts(
        baskets,
        settings.at(FBT_MIN_BASKETS, now),
        settings.at(FBT_PER_PRODUCT, now),
        settings.at(FBT_MAX_BASKET_PRODUCTS, now),
      );
      await tx.delete(growthFbtPairs);
      for (let i = 0; i < pairs.length; i += INSERT_CHUNK) {
        await tx
          .insert(growthFbtPairs)
          .values(pairs.slice(i, i + INSERT_CHUNK).map((p) => ({ ...p, runDay: window.day })));
      }
      const [finished] = await tx
        .update(growthFbtRuns)
        .set({ baskets: baskets.length, pairs: pairs.length, finishedAt: clock.now() })
        .where(eq(growthFbtRuns.day, window.day))
        .returning();
      await writeAudit(
        tx,
        {
          actor: { type: 'system' },
          action: 'growth.fbt.counted',
          aggregate: { type: 'growth_fbt_run', id: window.day },
          after: { ...window, baskets: baskets.length, pairs: pairs.length },
        },
        clock,
      );
      return finished!;
    });
  }

  const cache = new Map<string, { until: number; answer: Answer }>();

  /** RC1 over candidates in order, checked in one read: the first `size` that may be shown. */
  async function fill(candidates: readonly string[], skip: ReadonlySet<string>, size: number) {
    const wanted = [...new Set(candidates)].filter((id) => !skip.has(id)).slice(0, MAX_CHECKED);
    if (wanted.length === 0) return [];
    const cards = await ports.cards(wanted).catch((err: unknown) => {
      deps.onError?.(err);
      throw new AppError(
        'RECOMMENDATIONS_UNAVAILABLE',
        503,
        'Recommendations are unavailable; try again.',
      );
    });
    return cards.slice(0, size);
  }

  async function together(asked: readonly string[]): Promise<string[]> {
    const pairs = await db
      .select()
      .from(growthFbtPairs)
      .where(inArray(growthFbtPairs.productId, [...asked]));
    const others = [...new Set(pairs.map((p) => p.otherProductId))];
    // Each candidate's own baskets: every pair of a product stores them (RC3).
    const own =
      others.length === 0
        ? []
        : await db
            .selectDistinctOn([growthFbtPairs.productId], {
              id: growthFbtPairs.productId,
              baskets: growthFbtPairs.baskets,
            })
            .from(growthFbtPairs)
            .where(inArray(growthFbtPairs.productId, others));
    return merge(pairs, asked, new Map(own.map((o) => [o.id, o.baskets])));
  }

  /** §5 per asked product, in the order asked; the room matches of all of them read at once. */
  async function look(asked: readonly string[]): Promise<string[]> {
    const minimum = settings.at(LOOK_MINIMUM);
    const [products, collections] = await Promise.all([
      ports.products(asked),
      ports.collectionsHolding(asked),
    ]);
    const found = asked.flatMap((id) => products.filter((p) => p.id === id));
    const holdingOf = (id: string) =>
      collections.filter((c) => c.products.some((p) => p.id === id));
    const short = found.filter(
      (p) => p.rooms.length > 0 && lookCandidates(p, holdingOf(p.id), [], minimum).length < minimum,
    );
    const categories = [...new Set(short.map((p) => p.categoryId))];
    const matches =
      short.length === 0
        ? []
        : await ports.roomMatches(
            [...new Set(short.flatMap((p) => p.rooms))],
            // One category among them is no use to any; several may each suit another.
            categories.length === 1 ? categories[0]! : null,
            MAX_CHECKED,
          );
    return found.flatMap((product) =>
      lookCandidates(
        product,
        holdingOf(product.id),
        matches.filter((m) => m.rooms.some((room) => product.rooms.includes(room))),
        minimum,
      ),
    );
  }

  async function answer(asked: readonly string[], kinds: readonly RecommendationKind[]) {
    const size = settings.at(RAIL_SIZE);
    const skip = new Set(asked);
    const out: Answer = { together: [], look: [] };
    if (kinds.includes('together')) {
      out.together = await fill(await together(asked), skip, size);
    }
    if (kinds.includes('look')) {
      const seen = new Set([...skip, ...out.together.map((c) => c.id)]);
      out.look = await fill(await look(asked), seen, size);
    }
    return out;
  }

  return {
    run,

    /** RC4: from the run hour (IST), the day's count over the window ending yesterday. */
    async runDue(): Promise<number> {
      const now = clock.now();
      if (istHourOf(now) < settings.at(FBT_RUN_HOUR, now)) return 0;
      return (await run(fbtWindow(now, settings.at(FBT_WINDOW_DAYS, now)))) ? 1 : 0;
    },

    /** §4: each rail asked for, filtered by RC1; a product shows once in the answer. The same
     * products and kinds are answered from the cache for CACHE_MS. */
    async recommend(productIds: readonly string[], kinds: readonly RecommendationKind[]) {
      const asked = [...new Set(productIds)];
      const key = `${[...asked].sort().join(',')}|${[...new Set(kinds)].sort().join(',')}`;
      const now = clock.now().getTime();
      const hit = cache.get(key);
      if (hit && hit.until > now) return hit.answer;
      const fresh = await answer(asked, kinds);
      cache.delete(key);
      cache.set(key, { until: now + CACHE_MS, answer: fresh });
      // The oldest entry leaves first: a Map keeps insertion order.
      if (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
      return fresh;
    },

    /** Ops: a product's pairs and the run they came from. */
    async pairsOf(productId: string) {
      const [pairs, [run]] = await Promise.all([
        db
          .select()
          .from(growthFbtPairs)
          .where(eq(growthFbtPairs.productId, productId))
          .orderBy(desc(growthFbtPairs.together), asc(growthFbtPairs.otherProductId)),
        db
          .select()
          .from(growthFbtRuns)
          .where(isNotNull(growthFbtRuns.finishedAt))
          .orderBy(desc(growthFbtRuns.day))
          .limit(1),
      ]);
      return { run: run ?? null, pairs };
    },
  };
}

export type Recommendations = ReturnType<typeof createRecommendations>;
