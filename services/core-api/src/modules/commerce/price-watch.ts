// Price watch and the price-variation term (docs/design/price-watch.md; TP-07): the weekly price
// index of a variant in a city from the platform's own paid orders (W1), a person's watches and
// the alerts the sweep writes (W2, W3), and a contracted project's optional variation term,
// proposed by its vendor and agreed by its customer, with each line's variation (V1, V2). It moves
// no money and changes no price.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { CommercePorts } from './ports';
import { termProblems, variationOf, type TermLine } from './price-term-rules';
import {
  indexPoints,
  isoWeekIst,
  latestShown,
  unitPricePaise,
  watchMove,
  type IndexPoint,
} from './price-watch-rules';
import {
  PRICE_VARIATION_ENABLED,
  PRICE_WATCH_ENABLED,
  PRICE_WATCH_MAX,
  PRICE_WATCH_MIN_BUYERS,
  PRICE_WATCH_MIN_ORDERS,
  PRICE_WATCH_MIN_SELLERS,
} from './price-watch-settings';
import { materialsOrders } from './schema';
import {
  commercePriceAlerts,
  commercePriceTerms,
  commercePriceWatches,
  type PriceTerm,
  type PriceWatch,
} from './schema-price-watch';
import type { Actor, OrderStore } from './store';

/** Orders whose price was paid and stands (W1). */
const PAID = ['paid', 'confirmed', 'dispatched', 'delivered', 'claimed', 'returning', 'released'];
const DAY_MS = 86_400_000;
/** Weeks the sweep reads for a watch's latest point. */
const SWEEP_WEEKS = 8;
/** Watches one sweep looks at, least recently checked first. */
const SWEEP_BATCH = 500;

const sameCity = (city: string) => city.trim().replace(/\s+/g, ' ').toLowerCase();
const watchOff = () => new AppError('PRICE_WATCH_OFF', 409, 'Price watch is switched off for now.');
const termsOff = () =>
  new AppError('PRICE_TERMS_OFF', 409, 'Price variation terms are switched off for now.');
const noProject = () => new AppError('NOT_FOUND', 404, 'No such project.');

export interface WatchInput {
  variantId: string;
  city: string;
  thresholdBps: number;
  label?: string | null | undefined;
}

export interface TermInput {
  lines: TermLine[];
  bandBps: number;
}

export interface TermLineView extends TermLine {
  /** The index now; null while the week's point is withheld or there is none. */
  indexPaise: bigint | null;
  indexWeek: string | null;
  variation: { perUnitPaise: bigint; totalPaise: bigint; edgePaise: bigint | null } | null;
}

export interface TermView {
  id: string;
  status: PriceTerm['status'];
  bandBps: number;
  proposedAt: Date;
  decidedAt: Date | null;
  lines: TermLineView[];
  /** The sum of the lines' variations that have an index; positive is owed to the vendor. */
  totalPaise: bigint;
}

export function createPriceWatch(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: CommercePorts;
  store: Pick<OrderStore, 'audit'>;
}) {
  const { db, clock, settings, ports, store } = deps;
  const w = commercePriceWatches;
  const a = commercePriceAlerts;
  const t = commercePriceTerms;

  // ---- The index (W1) ----

  async function history(variantId: string, city: string, weeks: number): Promise<IndexPoint[]> {
    const since = new Date(clock.now().getTime() - weeks * 7 * DAY_MS);
    const rows = await db
      .select({
        lines: materialsOrders.lines,
        pricedAt: materialsOrders.pricedAt,
        customerId: materialsOrders.customerId,
        sellerOrgId: materialsOrders.sellerOrgId,
      })
      .from(materialsOrders)
      .where(
        and(
          inArray(materialsOrders.status, PAID as never[]),
          gte(materialsOrders.pricedAt, since),
          sql`lower(${materialsOrders.city}) = ${sameCity(city)}`,
          sql`${materialsOrders.lines} @> ${JSON.stringify([{ variantId }])}::jsonb`,
        ),
      );
    const observations = rows.flatMap((r) =>
      r.lines
        .filter((l) => l.variantId === variantId && l.quantity > 0)
        .map((l) => ({
          week: isoWeekIst(r.pricedAt),
          unitPaise: unitPricePaise({ taxablePaise: BigInt(l.taxablePaise), quantity: l.quantity }),
          buyerKey: r.customerId,
          sellerOrgId: r.sellerOrgId,
        })),
    );
    return indexPoints(observations, {
      minOrders: settings.at(PRICE_WATCH_MIN_ORDERS),
      minBuyers: settings.at(PRICE_WATCH_MIN_BUYERS),
      minSellers: settings.at(PRICE_WATCH_MIN_SELLERS),
    });
  }

  // ---- Watches (W2) and the sweep (W3) ----

  async function ownWatch(userId: string, id: string): Promise<PriceWatch> {
    const [row] = await db
      .select()
      .from(w)
      .where(and(eq(w.id, id), eq(w.userId, userId)));
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such watch.');
    return row;
  }

  async function watch(userId: string, input: WatchInput, actor: Actor): Promise<PriceWatch> {
    if (!settings.at(PRICE_WATCH_ENABLED)) throw watchOff();
    const [variant] = await ports.variants([input.variantId]);
    if (!variant) throw new AppError('WATCH_INVALID', 422, 'No such product variant.');
    const city = input.city.trim().replace(/\s+/g, ' ');
    const latest = latestShown(await history(input.variantId, city, SWEEP_WEEKS));
    return db.transaction(async (tx) => {
      // One writer per person at a time, so the limit holds.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`price-watch:${userId}`}))`);
      const live = await tx
        .select({ id: w.id, variantId: w.variantId, city: w.city })
        .from(w)
        .where(and(eq(w.userId, userId), eq(w.status, 'active')));
      if (
        live.some((x) => x.variantId === input.variantId && sameCity(x.city) === sameCity(city))
      ) {
        throw new AppError('WATCH_EXISTS', 409, 'You already watch this price here.');
      }
      if (live.length >= settings.at(PRICE_WATCH_MAX)) {
        throw new AppError(
          'WATCH_LIMIT',
          409,
          'You watch as many prices as allowed; stop one first.',
        );
      }
      const now = clock.now();
      const [row] = await tx
        .insert(w)
        .values({
          id: newId('pwt'),
          userId,
          variantId: input.variantId,
          city,
          thresholdBps: input.thresholdBps,
          baselinePaise: latest?.medianPaise ?? null,
          baselineWeek: latest?.week ?? null,
          label: input.label?.trim() || null,
          status: 'active',
          createdAt: now,
          checkedAt: now,
        })
        .returning();
      await store.audit(
        tx,
        actor,
        'commerce.price_watch.started',
        { type: 'price_watch', id: row!.id },
        {
          variantId: input.variantId,
          thresholdBps: input.thresholdBps,
        },
      );
      return row!;
    });
  }

  async function stop(userId: string, id: string, actor: Actor): Promise<PriceWatch> {
    const row = await ownWatch(userId, id);
    if (row.status === 'stopped') return row;
    return db.transaction(async (tx) => {
      const [stopped] = await tx
        .update(w)
        .set({ status: 'stopped', stoppedAt: clock.now() })
        .where(and(eq(w.id, id), eq(w.status, 'active')))
        .returning();
      await store.audit(tx, actor, 'commerce.price_watch.stopped', { type: 'price_watch', id }, {});
      return stopped ?? row;
    });
  }

  /**
   * W3: each active watch not checked for a day, its latest point against its baseline; one
   * alert per move and week. Answers how many it checked (0: nothing was due).
   */
  async function sweep(): Promise<number> {
    if (!settings.at(PRICE_WATCH_ENABLED)) return 0;
    const due = new Date(clock.now().getTime() - DAY_MS);
    const rows = await db
      .select()
      .from(w)
      .where(and(eq(w.status, 'active'), or(isNull(w.checkedAt), lt(w.checkedAt, due))))
      .orderBy(sql`${w.checkedAt} asc nulls first`, asc(w.id))
      .limit(SWEEP_BATCH);
    for (const row of rows) {
      const latest = latestShown(await history(row.variantId, row.city, SWEEP_WEEKS));
      const now = clock.now();
      const baseline =
        row.baselinePaise !== null && row.baselineWeek
          ? { paise: row.baselinePaise, week: row.baselineWeek }
          : null;
      const move = latest
        ? watchMove(baseline, { paise: latest.medianPaise, week: latest.week }, row.thresholdBps)
        : { alert: false as const };
      await db.transaction(async (tx) => {
        if (move.alert && baseline && latest) {
          const inserted = await tx
            .insert(a)
            .values({
              id: newId('pwa'),
              watchId: row.id,
              userId: row.userId,
              week: latest.week,
              fromPaise: baseline.paise,
              toPaise: latest.medianPaise,
              changeBps: move.changeBps,
              createdAt: now,
            })
            .onConflictDoNothing()
            .returning({ id: a.id });
          if (inserted.length > 0) {
            await store.audit(
              tx,
              null,
              'commerce.price_watch.alerted',
              { type: 'price_watch', id: row.id },
              {
                week: latest.week,
                changeBps: move.changeBps,
              },
            );
          }
        }
        const rebase = latest && (!baseline || move.alert);
        await tx
          .update(w)
          .set({
            checkedAt: now,
            ...(rebase ? { baselinePaise: latest.medianPaise, baselineWeek: latest.week } : {}),
          })
          .where(and(eq(w.id, row.id), eq(w.status, 'active')));
      });
    }
    return rows.length;
  }

  async function watchesOf(userId: string) {
    const rows = await db
      .select()
      .from(w)
      .where(and(eq(w.userId, userId), eq(w.status, 'active')))
      .orderBy(desc(w.createdAt));
    const variants = new Map(
      (await ports.variants([...new Set(rows.map((r) => r.variantId))])).map((v) => [v.id, v]),
    );
    return Promise.all(
      rows.map(async (r) => ({
        watch: r,
        title: variants.get(r.variantId)?.title ?? null,
        latest: latestShown(await history(r.variantId, r.city, SWEEP_WEEKS)) ?? null,
      })),
    );
  }

  const alertsOf = (userId: string) =>
    db
      .select()
      .from(a)
      .where(eq(a.userId, userId))
      .orderBy(desc(a.createdAt), desc(a.id))
      .limit(100);

  async function markRead(userId: string, alertId: string) {
    const [row] = await db
      .update(a)
      .set({ readAt: clock.now() })
      .where(and(eq(a.id, alertId), eq(a.userId, userId), isNull(a.readAt)))
      .returning();
    if (row) return row;
    const [existing] = await db
      .select()
      .from(a)
      .where(and(eq(a.id, alertId), eq(a.userId, userId)));
    if (!existing) throw new AppError('NOT_FOUND', 404, 'No such alert.');
    return existing;
  }

  // ---- The price-variation term (V1, V2) ----

  async function projectFor(
    projectId: string,
    who: { kind: 'customer'; userId: string } | { kind: 'vendor'; orgId: string },
  ) {
    const project = await ports.project(projectId);
    if (!project) throw noProject();
    if (who.kind === 'customer' && project.customerId !== who.userId) throw noProject();
    if (who.kind === 'vendor' && project.vendorOrgId !== who.orgId) throw noProject();
    return project;
  }

  async function termView(row: PriceTerm, city: string): Promise<TermView> {
    const lines = await Promise.all(
      row.lines.map(async (l) => {
        const line: TermLine = { ...l, basePaise: BigInt(l.basePaise) };
        const latest = latestShown(await history(l.variantId, city, SWEEP_WEEKS));
        return {
          ...line,
          indexPaise: latest?.medianPaise ?? null,
          indexWeek: latest?.week ?? null,
          variation: latest ? variationOf(line, latest.medianPaise, row.bandBps) : null,
        };
      }),
    );
    return {
      id: row.id,
      status: row.status,
      bandBps: row.bandBps,
      proposedAt: row.proposedAt,
      decidedAt: row.decidedAt,
      lines,
      totalPaise: lines.reduce((sum, l) => sum + (l.variation?.totalPaise ?? 0n), 0n),
    };
  }

  /** The project's terms in force and proposed, newest first, each with its variation. */
  async function termsOf(
    projectId: string,
    who: { kind: 'customer'; userId: string } | { kind: 'vendor'; orgId: string },
  ) {
    const project = await projectFor(projectId, who);
    const rows = await db
      .select()
      .from(t)
      .where(and(eq(t.projectId, projectId), or(eq(t.status, 'proposed'), eq(t.status, 'agreed'))))
      .orderBy(desc(t.proposedAt));
    return {
      enabled: settings.at(PRICE_VARIATION_ENABLED),
      terms: await Promise.all(rows.map((r) => termView(r, project.city))),
    };
  }

  async function propose(orgId: string, projectId: string, input: TermInput, actor: Actor) {
    if (!settings.at(PRICE_VARIATION_ENABLED)) throw termsOff();
    const project = await projectFor(projectId, { kind: 'vendor', orgId });
    if (project.status !== 'contracted') {
      throw new AppError(
        'PROJECT_NOT_CONTRACTED',
        409,
        'A term is agreed on a contracted project.',
      );
    }
    const problems = termProblems(input.lines, input.bandBps);
    const known = new Set(
      (await ports.variants(input.lines.map((l) => l.variantId))).map((v) => v.id),
    );
    input.lines.forEach((l, i) => {
      if (!known.has(l.variantId)) problems.push({ line: i + 1, problem: 'label' });
    });
    if (problems.length > 0) {
      throw new AppError('TERM_INVALID', 422, 'The term is not right; see each problem.', {
        problems,
      });
    }
    return db.transaction(async (tx) => {
      const [open] = await tx
        .select({ id: t.id })
        .from(t)
        .where(and(eq(t.projectId, projectId), eq(t.status, 'proposed')))
        .for('update');
      if (open) throw new AppError('TERM_OPEN', 409, 'A proposed term waits for the customer.');
      const [row] = await tx
        .insert(t)
        .values({
          id: newId('ppt'),
          projectId,
          vendorOrgId: orgId,
          lines: input.lines.map((l) => ({ ...l, basePaise: String(l.basePaise) })),
          bandBps: input.bandBps,
          status: 'proposed',
          proposedBy: actor.id,
          proposedAt: clock.now(),
        })
        .returning();
      await store.audit(
        tx,
        actor,
        'commerce.price_term.proposed',
        { type: 'price_term', id: row!.id },
        {
          projectId,
          lines: input.lines.length,
          bandBps: input.bandBps,
        },
      );
      return row!;
    });
  }

  /** The customer agrees or declines; the vendor withdraws. Agreeing replaces a term in force. */
  async function decide(
    projectId: string,
    who: { kind: 'customer'; userId: string } | { kind: 'vendor'; orgId: string },
    decision: 'agreed' | 'declined' | 'withdrawn',
    actor: Actor,
  ) {
    if (!settings.at(PRICE_VARIATION_ENABLED)) throw termsOff();
    await projectFor(projectId, who);
    return db.transaction(async (tx) => {
      const [open] = await tx
        .select()
        .from(t)
        .where(and(eq(t.projectId, projectId), eq(t.status, 'proposed')))
        .for('update');
      if (!open) throw new AppError('NO_TERM_OPEN', 409, 'No term waits for a decision.');
      const now = clock.now();
      if (decision === 'agreed') {
        await tx
          .update(t)
          .set({ status: 'replaced' })
          .where(and(eq(t.projectId, projectId), eq(t.status, 'agreed')));
      }
      await tx
        .update(t)
        .set({ status: decision, decidedBy: actor.id, decidedAt: now })
        .where(eq(t.id, open.id));
      await store.audit(
        tx,
        actor,
        `commerce.price_term.${decision}`,
        { type: 'price_term', id: open.id },
        {
          projectId,
        },
      );
    });
  }

  return {
    history,
    watch,
    stop,
    sweep,
    watchesOf,
    alertsOf,
    markRead,
    termsOf,
    propose,
    decide,
  };
}

export type PriceWatchService = ReturnType<typeof createPriceWatch>;
