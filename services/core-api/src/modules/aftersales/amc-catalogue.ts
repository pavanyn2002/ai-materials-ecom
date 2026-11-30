// The AMC plan catalogue (docs/design/amc-plans.md §2, §4): Ops publish plans of a quick-job
// package and set a yearly price per city; customers see the active plans priced in their city
// with each visit's share and the total (A1). Every change is audited in its transaction.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { FeeRule } from '../pricing';
import {
  AMC_PLAN,
  MIN_VISIT_TAXABLE,
  paidOf,
  visitShares,
  type PlanStatus,
  type VisitShare,
} from './amc-rules';
import { aftersalesAmcPlans, aftersalesAmcPrices, type AmcPlan, type AmcPrice } from './amc-schema';
import type { Actor } from './service';

/** A quick-job package as Catalogue holds it: `jobMinutes` null when it is not a quick job. */
export interface AmcPackage {
  name: string;
  serviceCode: string;
  jobMinutes: number | null;
  active: boolean;
}

/** A service's terms now: sold or not, its GST rate (null: none on the register) and fee rule. */
export interface AmcServiceTerms {
  name: string;
  active: boolean;
  sacRateBps: bigint | null;
  fee: FeeRule | undefined;
  feeGstBps: bigint;
  /**
   * A levy besides GST falls on its SAC, or cannot be priced (adaptability.md §4.2, R3-16): AMC
   * plans charge GST alone, so the plan is not sold rather than sold without it (fail closed).
   */
  levied?: boolean | undefined;
}

/** What the catalogue reads of Catalogue and Pricing, wired in app.ts. */
export interface AmcCataloguePorts {
  quickJobPackage(id: string): Promise<AmcPackage | undefined>;
  serviceTerms(code: string, at: Date): Promise<AmcServiceTerms | undefined>;
}

export interface PlanInput {
  name: string;
  summary: string;
  serviceCode: string;
  packageId: string;
  visitsPerYear: number;
}

export interface PlanChange {
  version: number;
  name?: string | undefined;
  summary?: string | undefined;
  packageId?: string | undefined;
  visitsPerYear?: number | undefined;
  status?: PlanStatus | undefined;
}

/** A plan's price in a city as the customer pays it: the visits' shares and their total. */
export interface AmcQuote {
  shares: VisitShare[];
  paidPaise: bigint;
}

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const planNotFound = () => new AppError('NOT_FOUND', 404, 'No such plan.');
const sameCity = sql`lower(trim(${aftersalesAmcPrices.city}))`;
const cityKey = (city: string) => city.trim().toLowerCase();

export function createAmcCatalogue(deps: { db: Db; clock: Clock; ports: AmcCataloguePorts }) {
  const { db, clock, ports } = deps;

  const audit = (tx: Tx, actor: Actor, action: string, id: string, after: unknown) =>
    writeAudit(
      tx,
      {
        actor: actor.id ? { type: actor.type, id: actor.id } : { type: actor.type },
        action,
        aggregate: { type: 'amc_plan', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  async function plan(id: string, exec: Pick<Db, 'select'> = db): Promise<AmcPlan> {
    const [row] = await exec.select().from(aftersalesAmcPlans).where(eq(aftersalesAmcPlans.id, id));
    if (!row) throw planNotFound();
    return row;
  }

  async function lock(tx: Tx, id: string): Promise<AmcPlan> {
    const [row] = await tx
      .select()
      .from(aftersalesAmcPlans)
      .where(eq(aftersalesAmcPlans.id, id))
      .for('update');
    if (!row) throw planNotFound();
    return row;
  }

  /** §4: a plan's package is a quick job of its service, else 422 `PACKAGE_INVALID`. */
  async function checkPackage(packageId: string, serviceCode: string) {
    const pkg = await ports.quickJobPackage(packageId);
    if (!pkg || pkg.serviceCode !== serviceCode || !pkg.jobMinutes) {
      throw refused(
        'PACKAGE_INVALID',
        422,
        'Choose a package of this service that is booked as a quick job.',
      );
    }
    return pkg;
  }

  const priceTooLow = (visits: number) =>
    refused(
      'PRICE_TOO_LOW',
      422,
      `The year's price is at least ₹1 a visit (${MIN_VISIT_TAXABLE * BigInt(visits)} paise).`,
    );

  async function pricesOf(planIds: readonly string[], exec: Pick<Db, 'select'> = db) {
    const out = new Map<string, AmcPrice[]>();
    if (planIds.length === 0) return out;
    const rows = await exec
      .select()
      .from(aftersalesAmcPrices)
      .where(inArray(aftersalesAmcPrices.planId, [...planIds]))
      .orderBy(asc(aftersalesAmcPrices.city));
    for (const r of rows) out.set(r.planId, [...(out.get(r.planId) ?? []), r]);
    return out;
  }

  /** A plan's price in the city, whatever its case and spaces. */
  async function priceIn(planId: string, city: string, exec: Pick<Db, 'select'> = db) {
    const [row] = await exec
      .select()
      .from(aftersalesAmcPrices)
      .where(and(eq(aftersalesAmcPrices.planId, planId), eq(sameCity, cityKey(city))));
    return row;
  }

  /** A1: the visits' shares of the year's price at today's GST rate and fee; none if unsold. */
  async function quote(
    p: { serviceCode: string; visits: number },
    taxablePaise: bigint,
    at: Date,
  ): Promise<AmcQuote | undefined> {
    const terms = await ports.serviceTerms(p.serviceCode, at);
    if (!terms?.active || terms.sacRateBps === null || terms.levied) return undefined;
    const shares = visitShares(
      taxablePaise,
      p.visits,
      terms.sacRateBps,
      terms.fee,
      terms.feeGstBps,
    );
    return { shares, paidPaise: paidOf(shares) };
  }

  return {
    plan,
    priceIn,
    quote,
    /** The plan's quick-job package as Catalogue holds it now. */
    package: (id: string) => ports.quickJobPackage(id),

    /** Ops' catalogue: every plan with its prices, the active first. */
    async list() {
      const plans = await db
        .select()
        .from(aftersalesAmcPlans)
        .orderBy(
          sql`case ${aftersalesAmcPlans.status} when 'active' then 0 when 'draft' then 1 else 2 end`,
          asc(aftersalesAmcPlans.name),
        );
      const prices = await pricesOf(plans.map((p) => p.id));
      return plans.map((p) => ({ plan: p, prices: prices.get(p.id) ?? [] }));
    },

    async get(id: string) {
      const p = await plan(id);
      return { plan: p, prices: (await pricesOf([id])).get(id) ?? [] };
    },

    /** §4: a new plan, a draft until published; its package a quick job of its service. */
    async create(input: PlanInput, actor: Actor) {
      await checkPackage(input.packageId, input.serviceCode);
      const id = newId('amp');
      const now = clock.now();
      await db.transaction(async (tx) => {
        await tx.insert(aftersalesAmcPlans).values({
          id,
          ...input,
          name: input.name.trim(),
          summary: input.summary.trim(),
          status: 'draft',
          version: 1,
          createdBy: actor.id ?? 'system',
          updatedBy: actor.id ?? 'system',
          createdAt: now,
          updatedAt: now,
        });
        await audit(tx, actor, 'aftersales.amc_plan.created', id, input);
      });
      return { plan: await plan(id), prices: [] as AmcPrice[] };
    },

    /**
     * §4: a plan's text, package, visits or status, against the version Ops read (409
     * `VERSION_CONFLICT`). Subscriptions keep what they froze (A1); the prices stay at least ₹1
     * a visit.
     */
    async update(id: string, change: PlanChange, actor: Actor) {
      const current = await plan(id);
      if (change.packageId !== undefined) {
        await checkPackage(change.packageId, current.serviceCode);
      }
      await db.transaction(async (tx) => {
        const row = await lock(tx, id);
        if (row.version !== change.version) {
          throw refused('VERSION_CONFLICT', 409, 'This plan changed meanwhile; reload it.');
        }
        if (change.status !== undefined && change.status !== row.status) {
          AMC_PLAN.assert(row.status, change.status);
        }
        const visits = change.visitsPerYear ?? row.visitsPerYear;
        const prices = (await pricesOf([id], tx)).get(id) ?? [];
        if (prices.some((p) => p.taxablePaise < MIN_VISIT_TAXABLE * BigInt(visits))) {
          throw priceTooLow(visits);
        }
        const set = {
          ...(change.name !== undefined ? { name: change.name.trim() } : {}),
          ...(change.summary !== undefined ? { summary: change.summary.trim() } : {}),
          ...(change.packageId !== undefined ? { packageId: change.packageId } : {}),
          ...(change.visitsPerYear !== undefined ? { visitsPerYear: change.visitsPerYear } : {}),
          ...(change.status !== undefined ? { status: change.status } : {}),
        };
        await tx
          .update(aftersalesAmcPlans)
          .set({
            ...set,
            version: row.version + 1,
            updatedBy: actor.id ?? 'system',
            updatedAt: clock.now(),
          })
          .where(eq(aftersalesAmcPlans.id, id));
        await audit(tx, actor, 'aftersales.amc_plan.updated', id, {
          from: { status: row.status, visitsPerYear: row.visitsPerYear },
          ...set,
        });
      });
      return { plan: await plan(id), prices: (await pricesOf([id])).get(id) ?? [] };
    },

    /** §4: the year's taxable price in a city, at least ₹1 a visit; an archived plan has none. */
    async setPrice(id: string, city: string, taxablePaise: bigint, actor: Actor) {
      await db.transaction(async (tx) => {
        const row = await lock(tx, id);
        if (row.status === 'archived') {
          throw refused('PLAN_ARCHIVED', 409, 'An archived plan is no longer sold.');
        }
        if (taxablePaise < MIN_VISIT_TAXABLE * BigInt(row.visitsPerYear)) {
          throw priceTooLow(row.visitsPerYear);
        }
        const existing = await priceIn(id, city, tx);
        const now = clock.now();
        if (existing) {
          await tx
            .update(aftersalesAmcPrices)
            .set({ taxablePaise, updatedBy: actor.id ?? 'system', updatedAt: now })
            .where(
              and(eq(aftersalesAmcPrices.planId, id), eq(aftersalesAmcPrices.city, existing.city)),
            );
        } else {
          await tx.insert(aftersalesAmcPrices).values({
            planId: id,
            city: city.trim(),
            taxablePaise,
            updatedBy: actor.id ?? 'system',
            updatedAt: now,
          });
        }
        await audit(tx, actor, 'aftersales.amc_plan.price_set', id, {
          city: existing?.city ?? city.trim(),
          taxablePaise: taxablePaise.toString(),
          previousPaise: existing?.taxablePaise.toString() ?? null,
        });
      });
      return { plan: await plan(id), prices: (await pricesOf([id])).get(id) ?? [] };
    },

    /** §4: the active plans priced in the city, each with its visits' shares and total. */
    async offered(city: string) {
      const rows = await db
        .select({ plan: aftersalesAmcPlans, price: aftersalesAmcPrices })
        .from(aftersalesAmcPlans)
        .innerJoin(aftersalesAmcPrices, eq(aftersalesAmcPrices.planId, aftersalesAmcPlans.id))
        .where(and(eq(aftersalesAmcPlans.status, 'active'), eq(sameCity, cityKey(city))))
        .orderBy(asc(aftersalesAmcPlans.name));
      const now = clock.now();
      const out: { plan: AmcPlan; price: AmcPrice; quote: AmcQuote }[] = [];
      for (const { plan: p, price } of rows) {
        const q = await quote(
          { serviceCode: p.serviceCode, visits: p.visitsPerYear },
          price.taxablePaise,
          now,
        );
        // A service no longer sold, or without a GST rate now, is not offered.
        if (q) out.push({ plan: p, price, quote: q });
      }
      return out;
    },
  };
}

export type AmcCatalogue = ReturnType<typeof createAmcCatalogue>;
