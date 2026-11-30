// AMC subscriptions (docs/design/amc-plans.md §3, §4, D28): a plan bought for a site in one
// payment, a hold per visit (A2), each visit a quick job in Projects; Payments' events activate
// or lapse it; cancelling refunds every unused visit to source (D12: no balance); the daily sweep
// tells the customer when a visit opens, reminds them to renew, and ends plans past their last
// day, refunding visits never given a time (Q4). Each move is audited in its transaction.
import {
  AmcActivatedV1,
  AmcCancelledV1,
  AmcEndedV1,
  AmcRenewalDueV1,
  AmcVisitDueV1,
  type EventDefinition,
  type KnownEvent,
} from '@platform/contracts';
import { idempotent, storedResult, writeAudit } from '@platform/db-kit';
import { AppError, istDate, istHour, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, desc, eq, gte, inArray, lt, lte, ne, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { SettingsReader } from '../settings';
import type { AmcCatalogue } from './amc-catalogue';
import {
  AMC_SUBSCRIPTION,
  AMC_SWEEP_BATCH,
  dueDates,
  moneyOf,
  opensOn,
  planEnd,
  remindersDue,
  renewable,
  renewalStart,
  shareOf,
  type AmcStatus,
  type CancelledBy,
  type VisitMoney,
} from './amc-rules';
import { aftersalesAmcSubscriptions, type AmcSubscription } from './amc-schema';
import { addDays } from './rules';
import type { Actor } from './service';
import {
  AMC_RENEWAL_FIRST_DAYS,
  AMC_RENEWAL_LAST_DAYS,
  AMC_RENEWAL_WINDOW_DAYS,
  REMINDER_HOUR,
} from './settings';

/** The customer's site as Identity holds it, with its GST state (null when unknown). */
export interface AmcSite {
  addressId: string;
  city: string;
  pincode: string;
  siteStateCode: string | null;
}

/** A visit's job as Projects reports it. */
export interface AmcVisitRow extends VisitMoney {
  id: string;
  cancelReason: string | null;
  amcSubscriptionId: string | null;
  amcVisitNo: number | null;
  dueOn: string | null;
  startsAt: Date | null;
  holdId: string | null;
  completedAt: Date | null;
  releasedAt: Date | null;
}

/** The plan's payment as Payments answers it: a hold per visit, in visit order. */
export interface AmcIntent {
  intentId: string;
  status: 'created' | 'captured' | 'expired';
  expiresAt: Date;
  checkout: Record<string, unknown>;
  holds: { holdId: string; purposeRef: string }[];
}

/** Projects' AMC visits (quick-job-amc.ts), wired in app.ts. */
export interface AmcVisitsPort {
  openIntent(input: {
    subscriptionId: string;
    customerId: string;
    shares: readonly { jobId: string; amountPaise: bigint }[];
  }): Promise<AmcIntent>;
  commit(
    tx: Tx,
    batch: {
      subscriptionId: string;
      customerId: string;
      serviceCode: string;
      packageName: string;
      minutes: number;
      site: { addressId: string; city: string; pincode: string; siteStateCode: string };
      intentId: string;
      visits: readonly {
        jobId: string;
        visitNo: number;
        dueOn: string;
        taxablePaise: bigint;
        gstPaise: bigint;
        feePaise: bigint;
        feeGstPaise: bigint;
        holdId: string;
      }[];
    },
    actor: Actor,
  ): Promise<void>;
  cancelUnused(
    tx: Tx,
    subscriptionId: string,
    options: {
      by: CancelledBy | 'system';
      reason: string;
      actor: Actor;
      onlyUnscheduled?: boolean;
    },
  ): Promise<AmcVisitRow[]>;
  refund(
    visits: readonly {
      id: string;
      status: string;
      holdId: string | null;
      cancelReason: string | null;
    }[],
  ): Promise<number>;
  /** Payments' intent as it stands: the sweep's check on a plan still unpaid. */
  intent(
    intentId: string,
  ): Promise<{ status: 'created' | 'captured' | 'expired'; expiresAt: Date }>;
  lapse(tx: Tx, intentId: string): Promise<number>;
  of(subscriptionIds: readonly string[], exec?: Tx): Promise<AmcVisitRow[]>;
}

export interface AmcPorts {
  /** Identity: the customer's own address. */
  site(customerId: string, addressId: string): Promise<AmcSite | undefined>;
  /** Scheduling: days ahead a quick job may be given a time (the visit's window, A3). */
  horizonDays(): number;
  visits: AmcVisitsPort;
}

const SYSTEM: Actor = { type: 'system' };
/** Projects' `AMC_PLAN_ENDED`: its visits' refunds go under the plan end's own key and reason. */
const PLAN_ENDED = 'amc_plan_ended';
/** A plan still unpaid this long after it last changed is checked against Payments by the sweep. */
const UNPAID_CHECK_MS = 15 * 60_000;
const notFound = () => new AppError('NOT_FOUND', 404, 'No such plan.');
const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const isUnique = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';
const rupees = (paise: bigint) => `₹${(Number(paise) / 100).toFixed(2)}`;

interface Prepared {
  subscription: typeof aftersalesAmcSubscriptions.$inferInsert;
  batch: Parameters<AmcVisitsPort['commit']>[1];
  intent: AmcIntent;
}

export function createAmc(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  catalogue: AmcCatalogue;
  ports: AmcPorts;
}) {
  const { db, clock, settings, catalogue, ports } = deps;

  const audit = (tx: Tx, actor: Actor, action: string, id: string, after: unknown = {}) =>
    writeAudit(
      tx,
      {
        actor: actor.id ? { type: actor.type, id: actor.id } : { type: actor.type },
        action,
        aggregate: { type: 'amc_subscription', id },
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

  async function lock(tx: Tx, id: string): Promise<AmcSubscription> {
    const [row] = await tx
      .select()
      .from(aftersalesAmcSubscriptions)
      .where(eq(aftersalesAmcSubscriptions.id, id))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  /** §3: one step of the machine with its audit row, in the caller's transaction. */
  async function move(
    tx: Tx,
    row: AmcSubscription,
    to: AmcStatus,
    actor: Actor,
    set: Partial<AmcSubscription> = {},
  ): Promise<AmcSubscription> {
    AMC_SUBSCRIPTION.assert(row.status, to);
    const [moved] = await tx
      .update(aftersalesAmcSubscriptions)
      .set({ ...set, status: to, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(aftersalesAmcSubscriptions.id, row.id))
      .returning();
    await audit(tx, actor, `aftersales.amc.${to}`, row.id, { from: row.status, ...set });
    return moved!;
  }

  /** §3: paid, the plan is active; Analytics hears once (the AMC renewal KPI, kpis.md §1.1). */
  async function activate(tx: Tx, row: AmcSubscription): Promise<void> {
    await move(tx, row, 'active', SYSTEM, { notifyOn: row.startsOn });
    await publish(tx, AmcActivatedV1, {
      subscriptionId: row.id,
      customerId: row.customerId,
      planId: row.planId,
      visits: row.visits,
      paidPaise: String(row.paidPaise),
      startsOn: row.startsOn,
      endsOn: row.endsOn,
      renewedFrom: row.renewedFrom,
    });
  }

  async function own(customerId: string, id: string): Promise<AmcSubscription> {
    const [row] = await db
      .select()
      .from(aftersalesAmcSubscriptions)
      .where(eq(aftersalesAmcSubscriptions.id, id));
    // Another customer's plan looks absent.
    if (!row || row.customerId !== customerId) throw notFound();
    return row;
  }

  /** The live renewal of a plan, if any (A5). */
  async function renewalOf(id: string, exec: Pick<Db, 'select'> = db) {
    const [row] = await exec
      .select({ id: aftersalesAmcSubscriptions.id })
      .from(aftersalesAmcSubscriptions)
      .where(
        and(
          eq(aftersalesAmcSubscriptions.renewedFrom, id),
          ne(aftersalesAmcSubscriptions.status, 'lapsed'),
        ),
      );
    return row?.id ?? null;
  }

  /**
   * The purchase before its transaction (ADR-0023): the plan priced in the site's city, the
   * price the customer saw (A1), the visits' due dates and shares, and the payment's intent with
   * a hold per visit (A2).
   */
  async function prepare(
    customerId: string,
    input: { planId: string; addressId: string; expectedPaise: bigint; planVersion: number },
    from?: { startsOn: string; renewedFrom: string },
  ): Promise<Prepared> {
    const plan = await catalogue.plan(input.planId);
    if (plan.status !== 'active') {
      throw refused('PLAN_UNAVAILABLE', 422, 'This plan is not sold now.');
    }
    // A1: the plan as the customer saw it, not only its total.
    if (plan.version !== input.planVersion) {
      throw refused('PLAN_CHANGED', 409, 'This plan changed while you were choosing; review it.');
    }
    const site = await ports.site(customerId, input.addressId);
    if (!site) throw refused('ADDRESS_NOT_FOUND', 422, 'Choose one of your addresses.');
    if (!site.siteStateCode) {
      throw refused('SITE_STATE_UNKNOWN', 422, 'The site’s state is unknown.');
    }
    const price = await catalogue.priceIn(plan.id, site.city);
    if (!price) {
      throw refused('NOT_OFFERED', 422, `This plan is not offered in ${site.city}.`);
    }
    const now = clock.now();
    const quote = await catalogue.quote(
      { serviceCode: plan.serviceCode, visits: plan.visitsPerYear },
      price.taxablePaise,
      now,
    );
    const pkg = await catalogue.package(plan.packageId);
    if (!quote || !pkg?.active || !pkg.jobMinutes) {
      throw refused('PLAN_UNAVAILABLE', 422, 'This plan is not sold now.');
    }
    if (quote.paidPaise !== input.expectedPaise) {
      throw refused(
        'PRICE_CHANGED',
        409,
        `The plan now costs ${rupees(quote.paidPaise)} for the year; review it and buy again.`,
      );
    }
    const startsOn = from?.startsOn ?? istDate(now);
    const dues = dueDates(startsOn, plan.visitsPerYear);
    const subscriptionId = newId('amc');
    const visits = quote.shares.map((s, i) => ({ ...s, jobId: newId('qjb'), dueOn: dues[i]! }));
    const intent = await ports.visits.openIntent({
      subscriptionId,
      customerId,
      shares: visits.map((v) => ({ jobId: v.jobId, amountPaise: v.sharePaise })),
    });
    const holdOf = new Map(intent.holds.map((h) => [h.purposeRef, h.holdId]));
    const timestamp = clock.now();
    return {
      intent,
      subscription: {
        id: subscriptionId,
        customerId,
        planId: plan.id,
        planVersion: plan.version,
        name: plan.name,
        serviceCode: plan.serviceCode,
        packageId: plan.packageId,
        visits: plan.visitsPerYear,
        taxablePaise: price.taxablePaise,
        paidPaise: quote.paidPaise,
        addressId: site.addressId,
        city: site.city,
        pincode: site.pincode,
        siteStateCode: site.siteStateCode,
        startsOn,
        endsOn: planEnd(startsOn),
        intentId: intent.intentId,
        renewedFrom: from?.renewedFrom ?? null,
        status: 'pending_payment',
        version: 1,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      batch: {
        subscriptionId,
        customerId,
        serviceCode: plan.serviceCode,
        packageName: pkg.name,
        minutes: pkg.jobMinutes,
        site: { ...site, siteStateCode: site.siteStateCode },
        intentId: intent.intentId,
        visits: visits.map((v) => {
          const holdId = holdOf.get(v.jobId);
          if (!holdId) throw new Error(`no hold for visit ${v.visitNo}`);
          return {
            jobId: v.jobId,
            visitNo: v.visitNo,
            dueOn: v.dueOn,
            taxablePaise: v.taxablePaise,
            gstPaise: v.gstPaise,
            feePaise: v.feePaise,
            feeGstPaise: v.feeGstPaise,
            holdId,
          };
        }),
      },
    };
  }

  async function commit(tx: Tx, prepared: Prepared, actor: Actor) {
    const s = prepared.subscription;
    const t = aftersalesAmcSubscriptions;
    // One live plan of a service per site at a time: two would book the same work twice.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`aftersales.amc:${s.customerId}:${s.addressId}`}))`,
    );
    const [clash] = await tx
      .select({ id: t.id })
      .from(t)
      .where(
        and(
          eq(t.customerId, s.customerId),
          eq(t.addressId, s.addressId),
          eq(t.serviceCode, s.serviceCode),
          inArray(t.status, ['pending_payment', 'active']),
          lte(t.startsOn, s.endsOn),
          gte(t.endsOn, s.startsOn),
        ),
      )
      .limit(1);
    if (clash) {
      throw refused(
        'PLAN_OVERLAPS',
        409,
        'This address already has a plan for this service for those dates.',
      );
    }
    try {
      await tx.insert(aftersalesAmcSubscriptions).values(prepared.subscription);
    } catch (error) {
      if (isUnique(error)) {
        throw refused('RENEWAL_EXISTS', 409, 'This plan has already been renewed.');
      }
      throw error;
    }
    await ports.visits.commit(tx, prepared.batch, actor);
    await audit(tx, actor, 'aftersales.amc.pending_payment', s.id, {
      planId: s.planId,
      visits: s.visits,
      paidPaise: String(s.paidPaise),
      startsOn: s.startsOn,
      endsOn: s.endsOn,
      renewedFrom: s.renewedFrom,
    });
  }

  type Opened = { subscriptionId: string; intentId: string; checkout: Record<string, unknown> };

  async function purchase(
    scope: string,
    key: string | undefined,
    request: unknown,
    build: () => Promise<Prepared>,
    actor: Actor,
  ): Promise<Opened> {
    const replayed = await storedResult<Opened>(db, { scope, key, request });
    if (replayed) return replayed.body;
    const prepared = await build();
    const result = await idempotent<Opened>(db, { scope, key, request, clock }, async (tx) => {
      await commit(tx as unknown as Tx, prepared, actor);
      return {
        status: 201,
        body: {
          subscriptionId: prepared.subscription.id,
          intentId: prepared.intent.intentId,
          checkout: prepared.intent.checkout,
        },
      };
    });
    return result.body;
  }

  /** Many plans' details with two reads, not two per plan (a list's page). */
  async function details(rows: readonly AmcSubscription[]) {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [visits, renewals] = await Promise.all([
      ports.visits.of(ids),
      db
        .select({ id: aftersalesAmcSubscriptions.id, from: aftersalesAmcSubscriptions.renewedFrom })
        .from(aftersalesAmcSubscriptions)
        .where(
          and(
            inArray(aftersalesAmcSubscriptions.renewedFrom, ids),
            ne(aftersalesAmcSubscriptions.status, 'lapsed'),
          ),
        ),
    ]);
    const renewalOfRow = new Map(renewals.map((r) => [r.from!, r.id]));
    return rows.map((row) =>
      detailOf(
        row,
        visits.filter((v) => v.amcSubscriptionId === row.id),
        renewalOfRow.get(row.id) ?? null,
      ),
    );
  }

  /** The plan's visits with their windows, and its money (A4). */
  const detail = async (row: AmcSubscription) => (await details([row]))[0]!;

  function detailOf(
    row: AmcSubscription,
    visits: readonly AmcVisitRow[],
    renewalId: string | null,
  ) {
    const { released, refunded } = moneyOf(visits);
    const paid = row.status === 'pending_payment' || row.status === 'lapsed' ? 0n : row.paidPaise;
    const horizon = ports.horizonDays();
    const window = settings.at(AMC_RENEWAL_WINDOW_DAYS);
    return {
      subscription: row,
      money: { paid, released, refunded, held: paid - released - refunded },
      visits: visits.map((v) => ({
        jobId: v.id,
        visitNo: v.amcVisitNo!,
        dueOn: v.dueOn!,
        opensOn: opensOn(v.dueOn!, row.startsOn, horizon),
        status: v.status,
        startsAt: v.startsAt,
        completedAt: v.completedAt,
        releasedAt: v.releasedAt,
        sharePaise: shareOf(v),
        // CP7 (consumer-protection-2026.md): the share in its lines.
        workPaise: v.amountPaise,
        platformFeePaise: v.feePaise + v.feeGstPaise,
      })),
      renewal: {
        from: addDays(row.endsOn, -window),
        until: addDays(row.endsOn, window),
        renewalId,
      },
    };
  }

  /** §3: active → cancelled; the visits not done are refunded to source after the commit. */
  async function cancel(
    id: string,
    reason: string,
    actor: Actor,
    by: CancelledBy,
    customerId?: string,
  ) {
    const { row, refunding } = await db.transaction(async (tx) => {
      const current = await lock(tx, id);
      if (customerId !== undefined && current.customerId !== customerId) throw notFound();
      if (current.status === 'pending_payment') {
        throw refused('PAYMENT_IN_PROGRESS', 409, 'The payment is open; it lapses if not made.');
      }
      if (current.status !== 'active') {
        throw refused('NOT_CANCELLABLE', 409, `A ${current.status} plan cannot be cancelled.`);
      }
      const moved = await ports.visits.cancelUnused(tx, id, { by, reason, actor });
      const next = await move(tx, current, 'cancelled', actor, {
        cancelReason: reason,
        cancelledBy: by,
        notifyOn: null,
      });
      const refundPaise = moved.reduce((sum, v) => sum + shareOf(v), 0n);
      await publish(tx, AmcCancelledV1, {
        subscriptionId: id,
        customerId: current.customerId,
        planName: current.name,
        by,
        visitsRefunded: moved.length,
        refundPaise: String(refundPaise),
      });
      return { row: next, refunding: moved };
    });
    await ports.visits.refund(refunding);
    return {
      ...(await detail(row)),
      cancelled: {
        visitsRefunded: refunding.length,
        refundPaise: refunding.reduce((sum, v) => sum + shareOf(v), 0n),
      },
    };
  }

  /** The sweep: tell customers of each visit whose window opened (A3). */
  async function notifyVisits(today: string, batch: number): Promise<number> {
    const horizon = ports.horizonDays();
    return db.transaction(async (tx) => {
      const due = await tx
        .select()
        .from(aftersalesAmcSubscriptions)
        .where(
          and(
            eq(aftersalesAmcSubscriptions.status, 'active'),
            lte(aftersalesAmcSubscriptions.notifyOn, today),
          ),
        )
        .orderBy(asc(aftersalesAmcSubscriptions.notifyOn))
        .limit(batch)
        .for('update', { skipLocked: true });
      const visits = await ports.visits.of(
        due.map((s) => s.id),
        tx,
      );
      for (const sub of due) {
        const dues = dueDates(sub.startsOn, sub.visits);
        let opened = sub.notifiedVisitNo;
        while (opened < sub.visits && opensOn(dues[opened]!, sub.startsOn, horizon) <= today) {
          opened += 1;
        }
        // Told once per window, of the latest visit opened, while it still has no time.
        const visit = visits.find((v) => v.amcSubscriptionId === sub.id && v.amcVisitNo === opened);
        if (opened > sub.notifiedVisitNo && visit?.status === 'unscheduled') {
          await publish(tx, AmcVisitDueV1, {
            subscriptionId: sub.id,
            customerId: sub.customerId,
            planName: sub.name,
            visitNo: opened,
            dueOn: dues[opened - 1]!,
          });
        }
        await tx
          .update(aftersalesAmcSubscriptions)
          .set({
            notifiedVisitNo: opened,
            notifyOn: opened < sub.visits ? opensOn(dues[opened]!, sub.startsOn, horizon) : null,
          })
          .where(eq(aftersalesAmcSubscriptions.id, sub.id));
      }
      return due.length;
    });
  }

  /** The sweep: Q7's renewal reminders, the first and the last, unless already renewed. */
  async function remindRenewals(today: string, batch: number): Promise<number> {
    const first = settings.at(AMC_RENEWAL_FIRST_DAYS);
    const last = settings.at(AMC_RENEWAL_LAST_DAYS);
    const [early, late] = first >= last ? [first, last] : [last, first];
    const t = aftersalesAmcSubscriptions;
    return db.transaction(async (tx) => {
      // Only plans owed a reminder now, the nearest end first: a batch never fills with plans
      // reminded once and not yet owed the last, which would keep the rest from being reached.
      const due = await tx
        .select()
        .from(t)
        .where(
          and(
            eq(t.status, 'active'),
            or(
              and(eq(t.renewalReminders, 0), lte(t.endsOn, addDays(today, early))),
              and(lt(t.renewalReminders, 2), lte(t.endsOn, addDays(today, late))),
            ),
          ),
        )
        .orderBy(asc(t.endsOn), asc(t.id))
        .limit(batch)
        .for('update', { skipLocked: true });
      let sent = 0;
      for (const sub of due) {
        const owed = remindersDue(sub.endsOn, today, first, last);
        if (owed <= sub.renewalReminders) continue;
        if ((await renewalOf(sub.id, tx)) === null) {
          await publish(tx, AmcRenewalDueV1, {
            subscriptionId: sub.id,
            customerId: sub.customerId,
            planName: sub.name,
            endsOn: sub.endsOn,
          });
          sent += 1;
        }
        await tx
          .update(aftersalesAmcSubscriptions)
          .set({ renewalReminders: owed })
          .where(eq(aftersalesAmcSubscriptions.id, sub.id));
      }
      return sent;
    });
  }

  /** The sweep: §3 active → ended after the last day; visits never given a time refunded (Q4). */
  async function endPlans(today: string, batch: number): Promise<number> {
    const { ended, refunding } = await db.transaction(async (tx) => {
      const due = await tx
        .select()
        .from(aftersalesAmcSubscriptions)
        .where(
          and(
            eq(aftersalesAmcSubscriptions.status, 'active'),
            lt(aftersalesAmcSubscriptions.endsOn, today),
          ),
        )
        .orderBy(asc(aftersalesAmcSubscriptions.endsOn))
        .limit(batch)
        .for('update', { skipLocked: true });
      const moved: AmcVisitRow[] = [];
      for (const sub of due) {
        const untaken = await ports.visits.cancelUnused(tx, sub.id, {
          by: 'system',
          reason: PLAN_ENDED,
          actor: SYSTEM,
          onlyUnscheduled: true,
        });
        moved.push(...untaken);
        await move(tx, sub, 'ended', SYSTEM, { notifyOn: null });
        // Q4: the customer hears what goes back for the visits never taken.
        if (untaken.length > 0) {
          await publish(tx, AmcEndedV1, {
            subscriptionId: sub.id,
            customerId: sub.customerId,
            planName: sub.name,
            visitsRefunded: untaken.length,
            refundPaise: String(untaken.reduce((sum, v) => sum + shareOf(v), 0n)),
          });
        }
      }
      return { ended: due.length, refunding: moved };
    });
    await ports.visits.refund(refunding);
    return ended;
  }

  /**
   * §3 behind Payments' events: a plan still waiting for payment a while after it last changed is
   * read against Payments. Captured, it is active; expired, it lapses with its visits. An event an
   * older task took without acting on it (a rolling deploy) is so made good.
   */
  async function checkUnpaid(now: Date, batch: number): Promise<number> {
    const stale = await db
      .select()
      .from(aftersalesAmcSubscriptions)
      .where(
        and(
          eq(aftersalesAmcSubscriptions.status, 'pending_payment'),
          lte(aftersalesAmcSubscriptions.updatedAt, new Date(now.getTime() - UNPAID_CHECK_MS)),
        ),
      )
      .orderBy(asc(aftersalesAmcSubscriptions.updatedAt))
      .limit(batch);
    let settled = 0;
    for (const sub of stale) {
      const intent = await ports.visits.intent(sub.intentId).catch(() => undefined);
      if (!intent) continue;
      await db.transaction(async (tx) => {
        const row = await lock(tx, sub.id);
        if (row.status !== 'pending_payment') return;
        if (intent.status === 'captured') {
          await activate(tx, row);
          settled += 1;
        } else if (intent.status === 'expired' || intent.expiresAt <= now) {
          await move(tx, row, 'lapsed', SYSTEM);
          await ports.visits.lapse(tx, row.intentId);
          settled += 1;
        } else {
          // Still open: looked at again a while on.
          await tx
            .update(aftersalesAmcSubscriptions)
            .set({ updatedAt: now })
            .where(eq(aftersalesAmcSubscriptions.id, row.id));
        }
      });
    }
    return settled;
  }

  return {
    /** A3 for Projects: a visit's window, while its plan is active. */
    async visitWindow(subscriptionId: string, dueOn: string) {
      const [row] = await db
        .select()
        .from(aftersalesAmcSubscriptions)
        .where(eq(aftersalesAmcSubscriptions.id, subscriptionId));
      if (row?.status !== 'active') return undefined;
      return { opensOn: opensOn(dueOn, row.startsOn, ports.horizonDays()), endsOn: row.endsOn };
    },

    /** §4: buy a plan for one of the customer's sites, at the price they saw. */
    buy: (
      customerId: string,
      input: { planId: string; addressId: string; expectedPaise: bigint; planVersion: number },
      key: string | undefined,
      actor: Actor,
    ) =>
      purchase(
        `buyAmcPlan:${customerId}`,
        key,
        { ...input, expectedPaise: String(input.expectedPaise) },
        () => prepare(customerId, input),
        actor,
      ),

    /** Q7: the next year, from the day after the end (or today), at today's price. */
    async renew(
      customerId: string,
      id: string,
      expected: { expectedPaise: bigint; planVersion: number },
      key: string | undefined,
      actor: Actor,
    ) {
      const current = await own(customerId, id);
      const today = istDate(clock.now());
      const window = settings.at(AMC_RENEWAL_WINDOW_DAYS);
      if (current.status !== 'active' && current.status !== 'ended') {
        throw refused('NOT_RENEWABLE', 409, `A ${current.status} plan cannot be renewed.`);
      }
      if (!renewable(current.endsOn, today, window)) {
        throw refused(
          'RENEWAL_CLOSED',
          409,
          `Renew from ${addDays(current.endsOn, -window)} to ${addDays(current.endsOn, window)}.`,
        );
      }
      if ((await renewalOf(id)) !== null) {
        throw refused('RENEWAL_EXISTS', 409, 'This plan has already been renewed.');
      }
      return purchase(
        `renewAmcPlan:${customerId}`,
        key,
        { id, expectedPaise: String(expected.expectedPaise), planVersion: expected.planVersion },
        () =>
          prepare(
            customerId,
            { planId: current.planId, addressId: current.addressId, ...expected },
            { startsOn: renewalStart(current.endsOn, today), renewedFrom: id },
          ),
        actor,
      );
    },

    /** §4: the open checkout again, while unpaid (Payments replays the intent by its key). */
    async pay(customerId: string, id: string) {
      const row = await own(customerId, id);
      if (row.status !== 'pending_payment') {
        throw refused('NOT_PAYABLE', 409, 'This plan is not waiting for payment.');
      }
      const visits = await ports.visits.of([id]);
      const intent = await ports.visits.openIntent({
        subscriptionId: id,
        customerId,
        shares: visits.map((v) => ({ jobId: v.id, amountPaise: shareOf(v) })),
      });
      if (intent.status !== 'created' || intent.expiresAt <= clock.now()) {
        throw refused('PAYMENT_LAPSED', 409, 'The payment window closed; buy the plan again.');
      }
      return { intentId: intent.intentId, checkout: intent.checkout };
    },

    cancelByCustomer: (customerId: string, id: string, reason: string, actor: Actor) =>
      cancel(id, reason, actor, 'customer', customerId),
    cancelByStaff: (id: string, reason: string, actor: Actor) => cancel(id, reason, actor, 'staff'),

    async mine(customerId: string) {
      const rows = await db
        .select()
        .from(aftersalesAmcSubscriptions)
        .where(eq(aftersalesAmcSubscriptions.customerId, customerId))
        .orderBy(desc(aftersalesAmcSubscriptions.createdAt))
        .limit(100);
      return details(rows);
    },

    get: async (customerId: string, id: string) => detail(await own(customerId, id)),

    async adminList(filter: { status?: AmcStatus | undefined; customerId?: string | undefined }) {
      const rows = await db
        .select()
        .from(aftersalesAmcSubscriptions)
        .where(
          and(
            filter.status ? eq(aftersalesAmcSubscriptions.status, filter.status) : undefined,
            filter.customerId
              ? eq(aftersalesAmcSubscriptions.customerId, filter.customerId)
              : undefined,
          ),
        )
        .orderBy(desc(aftersalesAmcSubscriptions.createdAt))
        .limit(200);
      return details(rows);
    },

    async adminGet(id: string) {
      const [row] = await db
        .select()
        .from(aftersalesAmcSubscriptions)
        .where(eq(aftersalesAmcSubscriptions.id, id));
      if (!row) throw notFound();
      return detail(row);
    },

    /**
     * §3: Payments' events for the plan's intent, applied once by the inbox and guarded by
     * state. The capture's and the expiry's references are a visit's hold, so the plan is found
     * by its intent.
     */
    async applyEvent(tx: Tx, event: KnownEvent): Promise<void> {
      if (
        event.type !== 'payments.payment.captured.v1' &&
        event.type !== 'payments.intent.expired.v1'
      ) {
        return;
      }
      const [row] = await tx
        .select()
        .from(aftersalesAmcSubscriptions)
        .where(eq(aftersalesAmcSubscriptions.intentId, event.data.intentId))
        .for('update');
      if (!row) return;
      if (event.type === 'payments.payment.captured.v1') {
        if (row.status === 'pending_payment') {
          await activate(tx, row);
        } else {
          // Paid after it lapsed: its visits' holds are unmatched and Finance refunds them.
          await audit(tx, SYSTEM, 'aftersales.amc.paid_unmatched', row.id, {
            status: row.status,
          });
        }
        return;
      }
      if (row.status !== 'pending_payment') return;
      await move(tx, row, 'lapsed', SYSTEM);
      await ports.visits.lapse(tx, row.intentId);
    },

    /** From the reminder hour (IST): visits opened, renewal reminders, plans ended. */
    async sweep(batch = AMC_SWEEP_BATCH): Promise<number> {
      const now = clock.now();
      // Any hour: a plan whose payment event went unapplied (a rolling deploy) is set right.
      const checked = await checkUnpaid(now, batch);
      if (istHour(now) < settings.at(REMINDER_HOUR, now)) return checked;
      const today = istDate(now);
      return (
        checked +
        (await endPlans(today, batch)) +
        (await notifyVisits(today, batch)) +
        (await remindRenewals(today, batch))
      );
    },
  };
}

export type Amc = ReturnType<typeof createAmc>;
