// The warranty wallet (docs/design/warranties.md, R2-40): warranties registered once per source
// (W1) from deliveries, handovers and quick jobs, in their transactions; their dates (W2); a line
// returned in full voids its warranty (W5); the customer's own documents; the reminder before the
// end and the expiry, by a sweep. Every change is audited in its transaction; no money moves.
import {
  WarrantyExpiringV1,
  WarrantyRegisteredV1,
  type EventDefinition,
} from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, istDate, istHour, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { SettingsReader } from '../settings';
import {
  addDays,
  expiredOn,
  fullyReturned,
  MAX_TITLE,
  remindFrom,
  startsOnOf,
  SWEEP_BATCH,
  WARRANTY,
  warrantyEnd,
  type SourceKind,
  type Terms,
  type VoidReason,
  type WarrantyKind,
  type WarrantyStatus,
} from './rules';
import { aftersalesWarranties, type Warranty } from './schema';
import { MAX_DOCUMENTS, RECONCILE_DAYS, REMINDER_DAYS, REMINDER_HOUR } from './settings';

const DAY_MS = 86_400_000;

export interface Actor {
  type: 'user' | 'staff' | 'system';
  id?: string | undefined;
  requestId?: string | undefined;
}

/** Keyset paging for the reconciliation's reads: after this time and id. */
export interface Cursor {
  at: Date;
  id: string;
}

export interface ClaimedLine {
  lineNo: number;
  quantity: number;
}

/** An order as Commerce hands it over at delivery and at a return's refund (structural). */
export interface DeliveredOrder {
  id: string;
  sample: boolean;
  customerId: string;
  sellerOrgId: string;
  addressId: string;
  deliveredAt: Date | null;
  lines: readonly {
    lineNo: number;
    variantId: string;
    description: string;
    quantity: number;
    sample?: true | undefined;
  }[];
}

/** A handed-over project or a released quick job, as Projects holds it. */
export interface ServiceSource {
  customerId: string;
  vendorOrgId: string;
  addressId: string;
  serviceCode: string;
  /** The handover milestone's or the job's completion (W2). */
  completedAt: Date | null;
}

/** An invoice of the source, as its own page lists it. */
export interface SourceInvoice {
  id: string;
  number: string;
  kind: string;
  totalPaise: string;
  issuedAt: string;
  document: { id: string; url: string | null } | null;
}

/** What Aftersales reads of other modules, wired in app.ts (§6). Reads take the caller's tx. */
export interface AftersalesPorts {
  /** Catalogue's terms by variant: its product and title, with terms or none. */
  productTerms(
    tx: Tx,
    variantIds: readonly string[],
  ): Promise<Map<string, { productId: string; title: string; terms: Terms | null }>>;
  /** Catalogue's terms of a service, and its name. */
  serviceTerms(tx: Tx, code: string): Promise<{ name: string; terms: Terms | null } | undefined>;
  /** The project of a handover milestone; undefined for any other milestone. */
  handover(
    tx: Tx,
    milestoneId: string,
  ): Promise<(ServiceSource & { projectId: string }) | undefined>;
  quickJob(tx: Tx, jobId: string): Promise<ServiceSource | undefined>;
  /** Which of `ids` are this user's own live `attachment` uploads (media.md); claims nothing. */
  attachments(userId: string, ids: readonly string[]): Promise<Set<string>>;
  /** Keeps these (already checked) uploads past Media's unclaimed-upload expiry. */
  claimAttachments(userId: string, ids: readonly string[]): Promise<void>;
  /**
   * For the daily reconciliation (W1): what was delivered or released since `since`, a page at a
   * time after the cursor (oldest first); and returns whose refund started since then.
   */
  recentDeliveries(since: Date, after: Cursor | null, limit: number): Promise<DeliveredOrder[]>;
  recentReleases(
    kind: 'project' | 'quick_job',
    since: Date,
    after: Cursor | null,
    limit: number,
  ): Promise<{ id: string; at: Date }[]>;
  recentReturns(
    since: Date,
    after: Cursor | null,
    limit: number,
  ): Promise<{ id: string; at: Date; order: DeliveredOrder; lines: ClaimedLine[] }[]>;
  /** Links to files after Aftersales' own access check. */
  fileLinks(ids: readonly string[]): Promise<Map<string, { status: string; url: string | null }>>;
  /**
   * The source's invoices (an order's, from Payments; none for a project or a quick job yet) and,
   * for a marketplace order, its checkout: the customer's order page is the checkout's.
   */
  sourceFacts(source: {
    kind: SourceKind;
    id: string;
  }): Promise<{ invoices: SourceInvoice[]; checkoutId: string | null }>;
  /** Sellers' and vendors' display names. */
  partyNames(orgIds: readonly string[]): Promise<Map<string, string>>;
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such warranty.');
const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);

const STATUS_ORDER = sql`case ${aftersalesWarranties.status} when 'active' then 0 when 'expired' then 1 else 2 end`;

export function createAftersales(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: AftersalesPorts;
  /** A registration that failed leaves the delivery or release standing; the log says why. */
  onError?: ((err: unknown, step: string) => void) | undefined;
  /** The daily reconciliation repaired what a failed hook missed: log it and count it. */
  onRepaired?: ((repaired: { registered: number; voided: number }) => void) | undefined;
}) {
  const { db, clock, settings, ports } = deps;
  /** The IST day this process last reconciled (W1 makes a rerun elsewhere harmless). */
  let reconciledOn: string | null = null;

  const audit = (tx: Tx, actor: Actor, action: string, id: string, after: unknown = {}) =>
    writeAudit(
      tx,
      {
        actor: actor.id ? { type: actor.type, id: actor.id } : { type: actor.type },
        action,
        aggregate: { type: 'warranty', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  const publish = <T extends string, S extends z.ZodObject>(
    tx: Tx,
    event: EventDefinition<T, S>,
    data: z.input<S>,
  ) => enqueueEvent(tx, event, { data, producer: 'core-api' }, clock);

  /** In a savepoint: a failed registration never undoes the delivery or release around it. */
  async function guarded<T>(tx: Tx, step: string, work: (sp: Tx) => Promise<T>) {
    try {
      return await tx.transaction((sp) => work(sp as Tx));
    } catch (err) {
      deps.onError?.(err, step);
      return undefined;
    }
  }

  interface NewWarranty {
    customerId: string;
    kind: WarrantyKind;
    sourceKind: SourceKind;
    sourceId: string;
    lineNo?: number;
    variantId?: string;
    productId?: string;
    serviceCode?: string;
    title: string;
    partyOrgId: string;
    addressId: string;
    terms: Terms;
    startsOn: string;
  }

  /**
   * W1: once per source, by the unique index; a replay inserts nothing and says nothing. A cover
   * already over when it registers (a late release) lands `expired`, with no message.
   */
  async function register(tx: Tx, input: NewWarranty): Promise<Warranty | undefined> {
    const now = clock.now();
    const { terms, ...rest } = input;
    const endsOn = warrantyEnd(input.startsOn, terms.months);
    const over = expiredOn(endsOn, istDate(now));
    const [row] = await tx
      .insert(aftersalesWarranties)
      .values({
        id: newId('wty'),
        ...rest,
        title: input.title.slice(0, MAX_TITLE),
        months: terms.months,
        terms: terms.terms,
        endsOn,
        status: over ? 'expired' : 'active',
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return undefined;
    await audit(tx, { type: 'system' }, `aftersales.warranty.${row.status}`, row.id, {
      sourceKind: row.sourceKind,
      sourceId: row.sourceId,
      lineNo: row.lineNo,
      months: row.months,
      startsOn: row.startsOn,
      endsOn: row.endsOn,
    });
    if (over) return row;
    await publish(tx, WarrantyRegisteredV1, {
      warrantyId: row.id,
      customerId: row.customerId,
      kind: row.kind,
      title: row.title,
      endsOn: row.endsOn,
    });
    return row;
  }

  async function orderDelivered(tx: Tx, order: DeliveredOrder): Promise<number> {
    // W1: sample orders and sample lines register none.
    if (order.sample) return 0;
    const lines = order.lines.filter((l) => !l.sample);
    if (lines.length === 0) return 0;
    let made = 0;
    const terms = await ports.productTerms(tx, [...new Set(lines.map((l) => l.variantId))]);
    const startsOn = startsOnOf(order.deliveredAt ?? clock.now());
    for (const line of lines) {
      const product = terms.get(line.variantId);
      if (!product?.terms) continue;
      const row = await register(tx, {
        customerId: order.customerId,
        kind: 'product',
        sourceKind: 'order_line',
        sourceId: order.id,
        lineNo: line.lineNo,
        variantId: line.variantId,
        productId: product.productId,
        title: product.title,
        partyOrgId: order.sellerOrgId,
        addressId: order.addressId,
        terms: product.terms,
        startsOn,
      });
      if (row) made += 1;
    }
    return made;
  }

  async function serviceDone(
    tx: Tx,
    kind: 'project' | 'quick_job',
    id: string,
    src: ServiceSource,
  ): Promise<number> {
    const service = await ports.serviceTerms(tx, src.serviceCode);
    if (!service?.terms) return 0;
    const row = await register(tx, {
      customerId: src.customerId,
      kind: 'service',
      sourceKind: kind,
      sourceId: id,
      serviceCode: src.serviceCode,
      title: service.name,
      partyOrgId: src.vendorOrgId,
      addressId: src.addressId,
      terms: service.terms,
      startsOn: startsOnOf(src.completedAt ?? clock.now()),
    });
    return row ? 1 : 0;
  }

  const handoverDone = async (tx: Tx, milestoneId: string) => {
    const src = await ports.handover(tx, milestoneId);
    return src ? serviceDone(tx, 'project', src.projectId, src) : 0;
  };

  const jobDone = async (tx: Tx, jobId: string) => {
    const src = await ports.quickJob(tx, jobId);
    return src ? serviceDone(tx, 'quick_job', jobId, src) : 0;
  };

  async function move(
    tx: Tx,
    row: Warranty,
    to: WarrantyStatus,
    actor: Actor,
    patch: Partial<typeof aftersalesWarranties.$inferInsert> = {},
  ): Promise<Warranty> {
    WARRANTY.assert(row.status, to);
    const [moved] = await tx
      .update(aftersalesWarranties)
      .set({ ...patch, status: to, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(aftersalesWarranties.id, row.id))
      .returning();
    await audit(tx, actor, `aftersales.warranty.${to}`, row.id, { from: row.status, ...patch });
    return moved!;
  }

  const voidWith = (tx: Tx, row: Warranty, reason: VoidReason, actor: Actor, note?: string) =>
    move(tx, row, 'void', actor, { voidReason: reason, voidNote: note ?? null });

  /** W5: the lines returned in full lose their warranties. */
  async function orderReturned(
    tx: Tx,
    order: DeliveredOrder,
    lines: readonly ClaimedLine[],
  ): Promise<number> {
    const full = fullyReturned(order.lines, lines);
    if (full.length === 0) return 0;
    const rows = await tx
      .select()
      .from(aftersalesWarranties)
      .where(
        and(
          eq(aftersalesWarranties.sourceKind, 'order_line'),
          eq(aftersalesWarranties.sourceId, order.id),
          inArray(aftersalesWarranties.lineNo, full),
          eq(aftersalesWarranties.status, 'active'),
        ),
      )
      .for('update');
    for (const row of rows) await voidWith(tx, row, 'returned', { type: 'system' });
    return rows.length;
  }

  /** Each page of a keyset read, oldest first, until a short page. */
  async function eachPage<T extends { at: Date; id: string }>(
    read: (after: Cursor | null) => Promise<T[]>,
    apply: (item: T) => Promise<number>,
  ): Promise<number> {
    let after: Cursor | null = null;
    let total = 0;
    for (;;) {
      const page = await read(after);
      for (const item of page) total += await apply(item);
      if (page.length < SWEEP_BATCH) return total;
      const last = page.at(-1)!;
      after = { at: last.at, id: last.id };
    }
  }

  /** One reconciled item in its own transaction and savepoint: a failure is logged, others go on. */
  const reconciled = async (step: string, work: (tx: Tx) => Promise<number>) =>
    (await db.transaction((tx) => guarded(tx, step, work))) ?? 0;

  /**
   * W1 and W5 made good: what the last `reconcile_days` delivered, released or returned, applied
   * again; the unique index makes a rerun register nothing new, so only what a failed hook missed
   * is repaired.
   */
  async function reconcile(now: Date): Promise<{ registered: number; voided: number }> {
    const since = new Date(now.getTime() - settings.at(RECONCILE_DAYS, now) * DAY_MS);
    const deliveries = await eachPage(
      async (after) =>
        (await ports.recentDeliveries(since, after, SWEEP_BATCH)).map((order) => ({
          order,
          id: order.id,
          at: order.deliveredAt ?? now,
        })),
      (item) => reconciled('reconcile delivery', (tx) => orderDelivered(tx, item.order)),
    );
    const handovers = await eachPage(
      (after) => ports.recentReleases('project', since, after, SWEEP_BATCH),
      (m) => reconciled('reconcile handover', (tx) => handoverDone(tx, m.id)),
    );
    const jobs = await eachPage(
      (after) => ports.recentReleases('quick_job', since, after, SWEEP_BATCH),
      (job) => reconciled('reconcile quick job', (tx) => jobDone(tx, job.id)),
    );
    const voided = await eachPage(
      (after) => ports.recentReturns(since, after, SWEEP_BATCH),
      (r) => reconciled('reconcile return', (tx) => orderReturned(tx, r.order, r.lines)),
    );
    const registered = deliveries + handovers + jobs;
    if (registered + voided > 0) deps.onRepaired?.({ registered, voided });
    return { registered, voided };
  }

  async function own(customerId: string, id: string): Promise<Warranty> {
    const [row] = await db
      .select()
      .from(aftersalesWarranties)
      .where(and(eq(aftersalesWarranties.id, id), eq(aftersalesWarranties.customerId, customerId)));
    if (!row) throw notFound();
    return row;
  }

  async function lock(tx: Tx, id: string): Promise<Warranty> {
    const [row] = await tx
      .select()
      .from(aftersalesWarranties)
      .where(eq(aftersalesWarranties.id, id))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  /** Active first by the nearest end, then the rest by the latest end. */
  const listOf = (where: ReturnType<typeof and>, limit = 200) =>
    db
      .select()
      .from(aftersalesWarranties)
      .where(where)
      .orderBy(
        STATUS_ORDER,
        sql`case when ${aftersalesWarranties.status} = 'active' then ${aftersalesWarranties.endsOn} end asc`,
        desc(aftersalesWarranties.endsOn),
        asc(aftersalesWarranties.id),
      )
      .limit(limit);

  /** One warranty with what its page shows: the party, documents and the source's invoices. */
  async function detail(row: Warranty) {
    const [names, links, facts] = await Promise.all([
      ports.partyNames([row.partyOrgId]),
      ports.fileLinks(row.documentIds),
      ports.sourceFacts({ kind: row.sourceKind, id: row.sourceId }),
    ]);
    return {
      warranty: row,
      partyName: names.get(row.partyOrgId) ?? null,
      documents: row.documentIds.map((id) => ({
        id,
        status: links.get(id)?.status ?? 'deleted',
        url: links.get(id)?.url ?? null,
      })),
      invoices: facts.invoices,
      checkoutId: facts.checkoutId,
    };
  }

  /** Q8: the day's reminders, `reminder_days` before the end, once each. */
  async function remindDue(today: string, leadDays: number): Promise<number> {
    return db.transaction(async (tx) => {
      const due = await tx
        .select()
        .from(aftersalesWarranties)
        .where(
          and(
            eq(aftersalesWarranties.status, 'active'),
            isNull(aftersalesWarranties.remindedAt),
            gte(aftersalesWarranties.endsOn, today),
            lte(aftersalesWarranties.endsOn, addDays(today, leadDays)),
          ),
        )
        .orderBy(asc(aftersalesWarranties.endsOn))
        .limit(SWEEP_BATCH)
        .for('update', { skipLocked: true });
      const now = clock.now();
      for (const row of due) {
        // A cover shorter than the lead time is not reminded the day it starts.
        const remind = remindFrom(row.endsOn, leadDays) > row.startsOn;
        await tx
          .update(aftersalesWarranties)
          .set({ remindedAt: now, updatedAt: now })
          .where(eq(aftersalesWarranties.id, row.id));
        if (!remind) continue;
        await publish(tx, WarrantyExpiringV1, {
          warrantyId: row.id,
          customerId: row.customerId,
          kind: row.kind,
          title: row.title,
          endsOn: row.endsOn,
        });
      }
      return due.length;
    });
  }

  /** §3: warranties past their end expire, from the day after `ends_on`. */
  async function expireDue(today: string): Promise<number> {
    return db.transaction(async (tx) => {
      const ended = await tx
        .select()
        .from(aftersalesWarranties)
        .where(
          and(eq(aftersalesWarranties.status, 'active'), lt(aftersalesWarranties.endsOn, today)),
        )
        .limit(SWEEP_BATCH)
        .for('update', { skipLocked: true });
      for (const row of ended) await move(tx, row, 'expired', { type: 'system' });
      return ended.length;
    });
  }

  /** §3: Ops void a warranty with a reason (it was registered in error). */
  async function voidByOps(id: string, note: string, actor: Actor) {
    await db.transaction(async (tx) => voidWith(tx, await lock(tx, id), 'ops', actor, note));
  }

  async function staffDetail(id: string) {
    const [row] = await db
      .select()
      .from(aftersalesWarranties)
      .where(eq(aftersalesWarranties.id, id));
    if (!row) throw notFound();
    return detail(row);
  }

  return {
    /** Today's IST date on the module's clock: what `covered` is read against. */
    today: () => istDate(clock.now()),

    /** Commerce's delivery hook (W1), in the delivery's transaction. */
    delivered: async (tx: Tx, order: DeliveredOrder) => {
      await guarded(tx, 'order delivered', (sp) => orderDelivered(sp, order));
    },

    /** Commerce's return hook (W5), in the refund's transaction. */
    returned: async (tx: Tx, order: DeliveredOrder, lines: readonly ClaimedLine[]) => {
      await guarded(tx, 'order returned', (sp) => orderReturned(sp, order, lines));
    },

    /** Projects' release hook: a handover milestone paid out registers the project's warranty. */
    milestoneReleased: async (tx: Tx, milestoneId: string) => {
      await guarded(tx, 'handover released', (sp) => handoverDone(sp, milestoneId));
    },

    /** Projects' release hook: a quick job paid out registers its warranty (Q1). */
    jobReleased: async (tx: Tx, jobId: string) => {
      await guarded(tx, 'quick job released', (sp) => jobDone(sp, jobId));
    },

    /** The wallet (§4). */
    list: (customerId: string) => listOf(and(eq(aftersalesWarranties.customerId, customerId))),

    async get(customerId: string, id: string) {
      return detail(await own(customerId, id));
    },

    /**
     * The customer's own documents, at most `max_documents`, each their own live `attachment`.
     * A file already on the warranty whose upload has since gone is dropped, not refused; new
     * ones are checked before anything is claimed, and claimed once the list is saved. `version`,
     * when given, refuses a list saved from a stale page.
     */
    async setDocuments(
      customerId: string,
      id: string,
      input: { documentIds: string[]; version?: number | undefined },
      actor: Actor,
    ) {
      const current = await own(customerId, id);
      const wanted = [...new Set(input.documentIds)];
      const live = await ports.attachments(customerId, wanted);
      const kept = current.documentIds;
      if (wanted.some((d) => !live.has(d) && !kept.includes(d))) {
        throw refused('DOCUMENTS_INVALID', 422, 'Add your own uploaded files.');
      }
      const ids = wanted.filter((d) => live.has(d));
      const max = settings.at(MAX_DOCUMENTS);
      if (ids.length > max) {
        throw refused('DOCUMENTS_INVALID', 422, `Keep at most ${max} documents on a warranty.`);
      }
      await db.transaction(async (tx) => {
        const row = await lock(tx, id);
        if (row.customerId !== customerId) throw notFound();
        if (row.status === 'void') {
          throw refused('WARRANTY_VOID', 409, 'This warranty no longer applies.');
        }
        if (input.version !== undefined && input.version !== row.version) {
          throw new AppError(
            'VERSION_CONFLICT',
            409,
            'This warranty changed meanwhile; reload it.',
            {
              version: row.version,
            },
          );
        }
        await tx
          .update(aftersalesWarranties)
          .set({ documentIds: ids, version: row.version + 1, updatedAt: clock.now() })
          .where(eq(aftersalesWarranties.id, id));
        await audit(tx, actor, 'aftersales.warranty.documents_set', id, { documentIds: ids });
      });
      // Removed files are not released: Media keeps a claimed attachment until its owner deletes it.
      await ports.claimAttachments(
        customerId,
        ids.filter((d) => !kept.includes(d)),
      );
      return detail(await own(customerId, id));
    },

    /** Ops: a customer's warranties, or the latest of everyone's. */
    adminList: (filter: { customerId?: string | undefined; status?: WarrantyStatus | undefined }) =>
      listOf(
        and(
          filter.customerId ? eq(aftersalesWarranties.customerId, filter.customerId) : undefined,
          filter.status ? eq(aftersalesWarranties.status, filter.status) : undefined,
        ),
      ),

    adminGet: staffDetail,

    /** §3: Ops void a warranty with a reason (it was registered in error); answers it. */
    async void(id: string, note: string, actor: Actor) {
      await voidByOps(id, note, actor);
      return staffDetail(id);
    },

    /**
     * From the reminder hour (IST): expire what ended, remind what ends soon, and once a day per
     * process reconcile what a failed hook missed (reruns are harmless: W1).
     */
    async sweep(): Promise<number> {
      const now = clock.now();
      if (istHour(now) < settings.at(REMINDER_HOUR, now)) return 0;
      const today = istDate(now);
      const expired = await expireDue(today);
      const reminded = await remindDue(today, settings.at(REMINDER_DAYS, now));
      if (reconciledOn === today) return expired + reminded;
      reconciledOn = today;
      const { registered, voided } = await reconcile(now);
      return expired + reminded + registered + voided;
    },

    /** The reconciliation on its own, at the module's clock. */
    reconcile: () => reconcile(clock.now()),
  };
}

export type Aftersales = ReturnType<typeof createAftersales>;
