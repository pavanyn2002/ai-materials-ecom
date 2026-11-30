// The Pro subscription in Network (docs/design/pro-subscription.md, R3-07, W7): a vendor business's
// plan and what it entitles; the trial once (P2); subscribing through Payments at the price Ops set
// (P3); Payments' events moving the plan (§3); cancelling, which deletes nothing (P6). Whether a
// business is Pro is decided at every read by the Clock (P1), never by a sweep.
import type { KnownEvent } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { desc, eq, inArray } from 'drizzle-orm';
import { GST_ON_FEES, gstStates } from '../pricing';
import type { SettingsActor, SettingsEditor, SettingsReader } from '../settings';
import {
  billingKey,
  type BillingGateway,
  type BillingRecipient,
  type BillingSubscription,
} from './billing';
import {
  entitlementsOf,
  paidThroughAfter,
  priceOf,
  PRO_SUBSCRIPTION,
  proBasis,
  startAtOf,
  SUBSCRIBED,
  trialEndOf,
  type Entitlements,
  type ProBasis,
  type ProStatus,
} from './pro-rules';
import {
  networkProCharges,
  networkProSubscriptions,
  type ProCharge,
  type ProSubscription,
} from './pro-schema';
import {
  FREE_SEATS,
  PRO_GRACE_DAYS,
  PRO_PRICE,
  PRO_SEATS,
  PRO_TRIAL_DAYS,
  proPlanSettings,
} from './pro-settings';
import { formatAddress } from './rules';
import { networkParties } from './schema';

/** A member of the business acting, or Payments' event. */
export interface ProActor {
  userId: string;
  requestId?: string | undefined;
}

/** What Network reads elsewhere (wired in app.ts). */
export interface ProPlanPorts {
  /** Identity's kind of the organisation (`vendor`, `seller`, …); null when unknown. */
  orgKind(orgId: string): Promise<string | null>;
}

export interface PlanSettings {
  monthlyPricePaise: bigint;
  trialDays: number;
  graceDays: number;
  freeSeats: number;
  proSeats: number;
}

export interface PlanState {
  plan: 'free' | 'pro';
  /** `included`: the deployment gives every vendor Pro, unbilled (platform-mode.md §2, company). */
  basis: ProBasis | 'included' | null;
  status: ProStatus | null;
  trialAvailable: boolean;
  trialEndsAt: Date | null;
  paidThrough: Date | null;
  authUrl: string | null;
  /** On sale now, with its GST; null while Ops have not set a price. */
  price: { taxablePaise: bigint; gstRateBps: number; gstPaise: bigint; totalPaise: bigint } | null;
  /** What the business's latest subscription froze. */
  subscribedTotalPaise: bigint | null;
  entitlements: Entitlements;
  charges: ProCharge[];
}

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);

/** Rounds of "stop what is running at Payments, then write" before giving up (§7). */
const ATTEMPTS = 3;
/** A round's end, or Payments' subscription to stop before the next round. */
type Round<T extends string> = T | { stop: string };
const busy = () => refused('PLAN_BUSY', 409, 'The plan changed meanwhile; try again.');

/**
 * Payments' subscription a row still has at the aggregator, other than `except`: one that may
 * charge again (a halted one can go back to active), so it is stopped before it is replaced or
 * the plan is cancelled. A trial has none; a cancelled row's was stopped.
 */
function runningOf(row: ProSubscription | undefined, except?: string): string | null {
  if (!row?.paymentsSubscriptionId || row.paymentsSubscriptionId === except) return null;
  if (row.status === 'trialing' || row.status === 'cancelled') return null;
  return row.paymentsSubscriptionId;
}

export function createProPlan(deps: {
  db: Db;
  clock: Clock;
  register: SettingsReader;
  editor?: Pick<SettingsEditor, 'changes' | 'createAll'> | undefined;
  billing: BillingGateway;
  ports: ProPlanPorts;
  /**
   * Whether vendors buy Pro on this deployment (platform-mode.md, `proPlans`); unset, they do.
   * Off: every vendor has Pro's entitlements, the trial and subscribing are refused (FEATURE_OFF),
   * and a subscription made before the switch keeps running until it is cancelled (M3).
   */
  plansOn?: boolean | undefined;
}) {
  const { db, clock, register, billing, ports } = deps;
  const plansOn = deps.plansOn ?? true;
  const plansOff = () =>
    new AppError('FEATURE_OFF', 403, 'Pro is included for every business here.', {
      feature: 'proPlans',
    });

  const plan = (): PlanSettings => ({
    monthlyPricePaise: BigInt(register.at(PRO_PRICE)),
    trialDays: register.at(PRO_TRIAL_DAYS),
    graceDays: register.at(PRO_GRACE_DAYS),
    freeSeats: register.at(FREE_SEATS),
    proSeats: register.at(PRO_SEATS),
  });

  const gstRate = () => register.at(GST_ON_FEES);

  const priceNow = () => {
    const rate = gstRate();
    const price = priceOf(plan().monthlyPricePaise, BigInt(rate));
    return price ? { ...price, gstRateBps: rate } : null;
  };

  async function rowOf(exec: Db | Tx, orgId: string, lock = false) {
    const query = exec
      .select()
      .from(networkProSubscriptions)
      .where(eq(networkProSubscriptions.orgId, orgId));
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  const basisOf = (row: ProSubscription | undefined) =>
    proBasis(row ?? null, clock.now(), plan().graceDays);

  const entitled = (row: ProSubscription | undefined) =>
    entitlementsOf(!plansOn || basisOf(row) !== null, plan());

  async function audit(
    tx: Tx,
    actor: ProActor | null,
    row: Pick<ProSubscription, 'id' | 'orgId'>,
    status: ProStatus,
    after: Record<string, unknown> = {},
  ) {
    await writeAudit(
      tx,
      {
        actor: actor ? { type: 'user', id: actor.userId } : { type: 'system' },
        action: `network.pro.${status}`,
        aggregate: { type: 'network_pro_subscription', id: row.id },
        after: { orgId: row.orgId, ...after },
        ...(actor?.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );
  }

  /** Moves a locked row, checking the machine (409 `INVALID_TRANSITION`). */
  async function move(
    tx: Tx,
    row: ProSubscription,
    to: ProStatus,
    patch: Partial<ProSubscription>,
  ): Promise<ProSubscription> {
    PRO_SUBSCRIPTION.assert(row.status, to);
    const [moved] = await tx
      .update(networkProSubscriptions)
      .set({ ...patch, status: to, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(networkProSubscriptions.id, row.id))
      .returning();
    return moved as ProSubscription;
  }

  async function state(orgId: string): Promise<PlanState> {
    const row = await rowOf(db, orgId);
    const basis = plansOn ? basisOf(row) : 'included';
    const charges = row
      ? await db
          .select()
          .from(networkProCharges)
          .where(eq(networkProCharges.orgId, orgId))
          .orderBy(desc(networkProCharges.chargedAt))
          .limit(24)
      : [];
    return {
      plan: basis ? 'pro' : 'free',
      basis,
      status: row?.status ?? null,
      trialAvailable: plansOn && !row,
      trialEndsAt: row?.trialEndsAt ?? null,
      paidThrough: row?.paidThrough ?? null,
      authUrl: row?.status === 'pending' ? row.authUrl : null,
      price: plansOn ? priceNow() : null,
      subscribedTotalPaise: row?.totalPaise ?? null,
      entitlements: entitlementsOf(basis !== null, plan()),
      charges,
    };
  }

  /** The invoice's recipient from the business's application (Rule 46). */
  async function recipientOf(orgId: string): Promise<BillingRecipient> {
    const [party] = await db.select().from(networkParties).where(eq(networkParties.orgId, orgId));
    if (!party || party.kind !== 'vendor') {
      throw refused(
        'BUSINESS_DETAILS_REQUIRED',
        409,
        'Apply as a vendor first: the invoice needs your business’s legal name.',
      );
    }
    const address = party.registeredAddress ? formatAddress(party.registeredAddress) : null;
    const fromAddress = party.registeredAddress
      ? (gstStates(register).gstCode(party.registeredAddress.state) ?? null)
      : null;
    return {
      name: party.legalName,
      gstin: party.gstin,
      stateCode: party.gstin ? party.gstin.slice(0, 2) : (party.gstStateCode ?? fromAddress),
      address,
    };
  }

  /** Writes Payments' new subscription on the locked row (or the business's first row). */
  async function record(
    tx: Tx,
    row: ProSubscription | undefined,
    input: {
      orgId: string;
      key: string;
      actor: ProActor;
      made: BillingSubscription;
      price: { taxablePaise: bigint; gstPaise: bigint; totalPaise: bigint };
      startAt: Date;
    },
  ): Promise<void> {
    const { orgId, key, actor, made, price, startAt } = input;
    const patch = {
      paymentsSubscriptionId: made.id,
      subscribeKey: key,
      taxablePaise: price.taxablePaise,
      gstPaise: price.gstPaise,
      totalPaise: price.totalPaise,
      authUrl: made.authUrl,
    };
    const now = clock.now();
    const saved = row
      ? await move(tx, row, 'pending', patch)
      : (
          await tx
            .insert(networkProSubscriptions)
            .values({
              id: newId('nps'),
              orgId,
              status: 'pending',
              ...patch,
              createdBy: actor.userId,
              createdAt: now,
              updatedAt: now,
            })
            .returning()
        )[0]!;
    await audit(tx, actor, saved, 'pending', {
      paymentsSubscriptionId: made.id,
      totalPaise: price.totalPaise.toString(),
      startAt: startAt.toISOString(),
    });
  }

  return {
    plan,
    state,
    /** The invoice's recipient (Rule 46), for a project's workspace fee too (project-billing.md §6). */
    recipient: recipientOf,

    /** P1 now, for Identity's invitations, templates, the toolkit and matching. */
    async entitlements(orgId: string): Promise<Entitlements> {
      return entitled(await rowOf(db, orgId));
    },

    /** P7: of `orgIds`, those Pro now (priority among equal matches). */
    async priorityFor(orgIds: readonly string[]): Promise<Set<string>> {
      // Every vendor has Pro when no one buys it, so it gives no one priority.
      if (orgIds.length === 0 || !plansOn) return new Set();
      const rows = await db
        .select()
        .from(networkProSubscriptions)
        .where(inArray(networkProSubscriptions.orgId, [...orgIds]));
      return new Set(rows.filter((r) => basisOf(r) !== null).map((r) => r.orgId));
    },

    /** P2: a vendor business's 30 days, once. */
    async startTrial(orgId: string, actor: ProActor): Promise<PlanState> {
      if (!plansOn) throw plansOff();
      if ((await ports.orgKind(orgId)) !== 'vendor') {
        throw refused('NOT_A_VENDOR', 422, 'Pro is for vendor businesses.');
      }
      const now = clock.now();
      const { trialDays } = plan();
      await db.transaction(async (tx) => {
        if (await rowOf(tx, orgId, true)) {
          throw refused('TRIAL_USED', 409, 'This business has had its trial.');
        }
        const [row] = await tx
          .insert(networkProSubscriptions)
          .values({
            id: newId('nps'),
            orgId,
            status: 'trialing',
            trialStartedAt: now,
            trialEndsAt: trialEndOf(now, trialDays),
            createdBy: actor.userId,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (!row) throw refused('TRIAL_USED', 409, 'This business has had its trial.');
        await audit(tx, actor, row, 'trialing', { trialDays });
      });
      return state(orgId);
    },

    /**
     * P3: a subscription at the price on sale, confirmed by the total the vendor saw, starting
     * after the trial and what was paid. The same key answers again; another is refused while a
     * subscription stands.
     */
    async subscribe(
      orgId: string,
      input: { expectedTotalPaise: bigint },
      key: string,
      actor: ProActor,
    ): Promise<PlanState> {
      if (!plansOn) throw plansOff();
      const current = await rowOf(db, orgId);
      // The same key answers again, whatever happened since (§7).
      if (current?.subscribeKey === key) return state(orgId);
      if (current && SUBSCRIBED.includes(current.status)) {
        throw refused('ALREADY_SUBSCRIBED', 409, 'This business already has a subscription.');
      }
      const price = priceNow();
      if (!price) throw refused('PRICE_NOT_SET', 409, 'Pro is not on sale yet.');
      if (price.totalPaise !== input.expectedTotalPaise) {
        throw refused('PRICE_CHANGED', 409, 'The price has changed; look again before paying.');
      }
      const recipient = await recipientOf(orgId);
      // A halted subscription can charge again: stopped first, so two never charge (U16).
      const stopped = new Set<string>();
      const previous = runningOf(current);
      if (previous) {
        await billing.cancel(previous);
        stopped.add(previous);
      }
      const startAt = startAtOf(current ?? null, clock.now());
      const made = await billing.create(
        {
          partyRef: orgId,
          taxablePaise: price.taxablePaise,
          gstRateBps: price.gstRateBps,
          gstPaise: price.gstPaise,
          startAt,
          recipient,
        },
        billingKey(orgId, key),
      );
      for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
        const outcome = await db.transaction(async (tx): Promise<Round<'saved' | 'lost'>> => {
          const row = await rowOf(tx, orgId, true);
          if (row && SUBSCRIBED.includes(row.status)) {
            return row.paymentsSubscriptionId === made.id ? 'saved' : 'lost';
          }
          // One written since the row was read (and halted since): stopped before it is replaced.
          const other = runningOf(row, made.id);
          if (other && !stopped.has(other)) return { stop: other };
          await record(tx, row, { orgId, key, actor, made, price, startAt });
          return 'saved';
        });
        if (outcome === 'saved') return state(orgId);
        if (outcome === 'lost') {
          // Another owner subscribed meanwhile: this one is stopped before anyone authorises it.
          await billing.cancel(made.id);
          throw refused('ALREADY_SUBSCRIBED', 409, 'This business already has a subscription.');
        }
        await billing.cancel(outcome.stop);
        stopped.add(outcome.stop);
      }
      throw busy();
    },

    /**
     * §3: the trial ends now; a paid month runs out; Payments stops the charges. Nothing deleted.
     * The subscription stopped is the one the locked row has: one that a subscribe wrote meanwhile
     * is stopped in another round before the row is cancelled.
     */
    async cancel(orgId: string, reason: string | null, actor: ProActor): Promise<PlanState> {
      const stopped = new Set<string>();
      for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
        const outcome = await db.transaction(async (tx): Promise<Round<'done'>> => {
          const locked = await rowOf(tx, orgId, true);
          if (!locked) throw refused('NOT_SUBSCRIBED', 409, 'This business is on the Free plan.');
          if (locked.status === 'cancelled') return 'done';
          const running = runningOf(locked);
          if (running && !stopped.has(running)) return { stop: running };
          const now = clock.now();
          const trialEndsAt =
            locked.trialEndsAt && locked.trialEndsAt > now ? now : locked.trialEndsAt;
          const moved = await move(tx, locked, 'cancelled', {
            trialEndsAt,
            cancelledAt: now,
            cancelledBy: actor.userId,
            cancelReason: reason,
          });
          await audit(tx, actor, moved, 'cancelled', { reason: reason !== null });
          return 'done';
        });
        if (outcome === 'done') return state(orgId);
        await billing.cancel(outcome.stop);
        stopped.add(outcome.stop);
      }
      throw busy();
    },

    /** Payments' subscription events, once each (the inbox), in the consumer's transaction. */
    async applyEvent(tx: Tx, event: KnownEvent): Promise<void> {
      if (!event.type.startsWith('payments.subscription.')) return;
      const data = event.data as { subscriptionId: string; partyRef: string; purpose?: string };
      // A project's workspace fee is Projects' (project-billing.md §5), never the Pro plan's.
      if (data.purpose === 'project_fee') return;
      const row = await rowOf(tx, data.partyRef, true);
      // A subscription Network never recorded is not this business's plan: dropped.
      if (!row) return;
      const latest = row.paymentsSubscriptionId === data.subscriptionId;
      if (event.type === 'payments.subscription.charged.v1') {
        const periodEnd = new Date(event.data.periodEnd);
        const [charge] = await tx
          .insert(networkProCharges)
          .values({
            chargeId: event.data.chargeId,
            orgId: row.orgId,
            paymentsSubscriptionId: data.subscriptionId,
            invoiceId: event.data.invoiceId,
            amountPaise: BigInt(event.data.amountPaise),
            periodStart: new Date(event.data.periodStart),
            periodEnd,
            chargedAt: clock.now(),
          })
          .onConflictDoNothing()
          .returning();
        if (!charge) return;
        const paidThrough = paidThroughAfter(row.paidThrough, periodEnd);
        if (latest && PRO_SUBSCRIPTION.can(row.status, 'active')) {
          await audit(tx, null, await move(tx, row, 'active', { paidThrough }), 'active', {
            chargeId: charge.chargeId,
          });
          return;
        }
        // Paid all the same (an older subscription, or one cancelled since): the money arrived.
        await tx
          .update(networkProSubscriptions)
          .set({ paidThrough, updatedAt: clock.now() })
          .where(eq(networkProSubscriptions.id, row.id));
        return;
      }
      if (!latest) return;
      const to: ProStatus | null =
        event.type === 'payments.subscription.authorised.v1'
          ? 'authorised'
          : event.type === 'payments.subscription.halted.v1'
            ? 'halted'
            : event.type === 'payments.subscription.cancelled.v1'
              ? 'cancelled'
              : null;
      if (!to || row.status === to || !PRO_SUBSCRIPTION.can(row.status, to)) return;
      const now = clock.now();
      const patch: Partial<ProSubscription> =
        to === 'cancelled' ? { cancelledAt: now, cancelledBy: 'payments' } : {};
      await audit(tx, null, await move(tx, row, to, patch), to);
    },

    /** Ops' page (§4): the plan with its version, counts by state, the newest subscriptions. */
    async admin(filter: { status?: ProStatus | undefined }) {
      const rows = await db
        .select()
        .from(networkProSubscriptions)
        .where(filter.status ? eq(networkProSubscriptions.status, filter.status) : undefined)
        .orderBy(desc(networkProSubscriptions.updatedAt))
        .limit(200);
      const all = await db
        .select({ status: networkProSubscriptions.status })
        .from(networkProSubscriptions);
      const counts: Record<string, number> = {};
      for (const { status } of all) counts[status] = (counts[status] ?? 0) + 1;
      return {
        settings: plan(),
        version: deps.editor?.changes(proPlanSettings) ?? 0,
        gstRateBps: gstRate(),
        counts,
        subscriptions: rows.map((row) => ({ row, basis: basisOf(row) })),
      };
    },

    /** S3 wrapper: Ops save the plan from the version they read (409 `STALE`). */
    async updatePlan(input: PlanSettings, version: number, actor: SettingsActor) {
      if (!deps.editor) {
        throw new AppError('SETTINGS_UNAVAILABLE', 503, 'Settings cannot be saved.');
      }
      const entries = [
        [PRO_PRICE, Number(input.monthlyPricePaise)],
        [PRO_TRIAL_DAYS, input.trialDays],
        [PRO_GRACE_DAYS, input.graceDays],
        [FREE_SEATS, input.freeSeats],
        [PRO_SEATS, input.proSeats],
      ] as const;
      try {
        await deps.editor.createAll(
          entries.map(([setting, value]) => ({ key: setting.key, value })),
          actor,
          { unchanged: { keys: proPlanSettings.map((d) => d.key), changes: version } },
        );
      } catch (error) {
        if (error instanceof AppError && error.code === 'STALE') {
          throw refused('STALE', 409, 'The plan changed since you opened it.');
        }
        throw error;
      }
    },
  };
}

export type ProPlan = ReturnType<typeof createProPlan>;
