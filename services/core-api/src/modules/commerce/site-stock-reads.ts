// A business's site stock, read (docs/design/site-inventory.md §4, S2, S12; plan TD-26): its
// sites with what each holds; one site's balances with what TD-10 still holds for inspection
// there, the issues still with crews, transfers in and out and its custodians; a site's latest
// movements; and the usable surplus at the business's other sites.
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, desc, eq, gt, inArray, ne, or, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { Receiving } from './receiving';
import { materialsOrders } from './schema';
import { commerceOrderExceptions } from './schema-fulfilment';
import { commerceCheckouts } from './schema-marketplace';
import { commerceProcurementContexts } from './schema-procurement';
import { commerceRfqs } from './schema-rfqs';
import {
  commerceSiteStock,
  commerceSiteStockMovements,
  commerceSiteStockTransfers,
  type SiteStock,
  type SiteStockMovement,
  type SiteStockTransfer,
} from './schema-site-stock';
import { SURPLUS_SCOPE } from './site-stock-settings';

const b = commerceSiteStock;
const m = commerceSiteStockMovements;
const tr = commerceSiteStockTransfers;
const pc = commerceProcurementContexts;

/** Most movements, issues, transfers and orders on hold one read lists. */
export const READ_LIMIT = 200;

/** S5: an issue still out with its crew. */
export interface OpenIssue {
  id: string;
  balanceId: string;
  crew: string;
  workPackage: string | null;
  quantity: number;
  outstanding: number;
  occurredAt: Date;
  recordedBy: string;
}

/** S12: one variant's usable surplus, by site. */
export interface Surplus {
  variantId: string;
  unit: string;
  name: string;
  available: number;
  sites: { contextId: string; name: string; status: string; available: number }[];
}

export function createSiteStockReads(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  receiving: Pick<Receiving, 'lineTotals'>;
}) {
  const { db, clock, settings, receiving } = deps;

  /** The business's sites with what each holds and the transfers under way. */
  async function sites(orgId: string) {
    const contexts = await db
      .select()
      .from(pc)
      .where(eq(pc.buyerOrgId, orgId))
      .orderBy(desc(sql`${pc.status} = 'open'`), desc(pc.createdAt), asc(pc.id))
      .limit(500);
    const sums = await db
      .select({
        contextId: b.contextId,
        lines: sql<string>`count(*) filter (where ${b.available} + ${b.issued} + ${b.inTransit} > 0)`,
        available: sql<string>`coalesce(sum(${b.available}), 0)`,
        issued: sql<string>`coalesce(sum(${b.issued}), 0)`,
        inTransit: sql<string>`coalesce(sum(${b.inTransit}), 0)`,
      })
      .from(b)
      .where(eq(b.buyerOrgId, orgId))
      .groupBy(b.contextId);
    const moving = await db
      .select({ from: tr.fromContextId, to: tr.toContextId })
      .from(tr)
      .where(and(eq(tr.buyerOrgId, orgId), eq(tr.status, 'in_transit')));
    const byId = new Map(sums.map((s) => [s.contextId, s]));
    return contexts.map((c) => {
      const s = byId.get(c.id);
      return {
        context: c,
        lines: Number(s?.lines ?? 0),
        available: Number(s?.available ?? 0),
        issued: Number(s?.issued ?? 0),
        inTransit: Number(s?.inTransit ?? 0),
        transfersIn: moving.filter((x) => x.to === c.id).length,
        transfersOut: moving.filter((x) => x.from === c.id).length,
      };
    });
  }

  /**
   * S2: what TD-10 still holds for inspection at the site, per variant and unit (`variant|unit`):
   * read from the site's orders with a quality hold open, never from the ledger.
   */
  async function heldAt(orgId: string, contextId: string): Promise<Map<string, number>> {
    const rows = await db
      .select({ id: materialsOrders.id })
      .from(materialsOrders)
      .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
      .leftJoin(commerceRfqs, eq(commerceRfqs.id, commerceCheckouts.rfqId))
      .where(
        and(
          eq(commerceCheckouts.buyerOrgId, orgId),
          or(
            eq(commerceCheckouts.procurementContextId, contextId),
            and(
              sql`${commerceCheckouts.procurementContextId} is null`,
              eq(commerceRfqs.procurementContextId, contextId),
            ),
          ),
          sql`exists (select 1 from ${commerceOrderExceptions} where ${commerceOrderExceptions.orderId} = ${materialsOrders.id} and ${commerceOrderExceptions.kind} = 'quality_hold' and ${commerceOrderExceptions.status} = 'open')`,
        ),
      )
      .limit(READ_LIMIT);
    const out = new Map<string, number>();
    const totals = await receiving.lineTotals(rows.map((r) => r.id));
    for (const lines of totals.values()) {
      for (const l of lines) {
        if (l.held <= 0) continue;
        const key = `${l.variantId}|${l.unit}`;
        out.set(key, (out.get(key) ?? 0) + l.held);
      }
    }
    return out;
  }

  /** S5: the site's issues still out, newest first. */
  async function openIssues(contextId: string): Promise<OpenIssue[]> {
    // Review 5b: what each issue still has out, worked out in the database by its own movements
    // (the issue index), and only the newest READ_LIMIT still out are read.
    const settled = sql<string>`(select coalesce(sum(case when s.to_bucket = 'issued' then s.quantity when s.from_bucket = 'issued' then -s.quantity else 0 end), 0) from commerce_site_stock_movements s where s.issue_id = ${m.id})`;
    const outstanding = sql<string>`${m.quantity} + ${settled}`;
    const rows = await db
      .select({
        id: m.id,
        balanceId: m.balanceId,
        crew: m.crew,
        workPackage: m.workPackage,
        quantity: m.quantity,
        occurredAt: m.occurredAt,
        recordedBy: m.recordedBy,
        outstanding,
      })
      .from(m)
      .where(and(eq(m.contextId, contextId), eq(m.kind, 'issue'), sql`${outstanding} > 0`))
      .orderBy(desc(m.occurredAt))
      .limit(READ_LIMIT);
    return rows.map((i) => ({ ...i, crew: i.crew ?? '', outstanding: Number(i.outstanding) }));
  }

  /** S10: the site's transfers: under way first, then the latest done. */
  async function transfersAt(contextId: string): Promise<SiteStockTransfer[]> {
    return db
      .select()
      .from(tr)
      .where(or(eq(tr.fromContextId, contextId), eq(tr.toContextId, contextId)))
      .orderBy(desc(sql`${tr.status} = 'in_transit'`), desc(tr.dispatchedAt))
      .limit(50);
  }

  return {
    sites,
    heldAt,
    openIssues,
    transfersAt,

    /** S2: the site's balances, by name and lot. */
    balances: (contextId: string): Promise<SiteStock[]> =>
      db.select().from(b).where(eq(b.contextId, contextId)).orderBy(asc(b.name), asc(b.lot)),

    /** The site's latest movements (of one balance when named), with whether each was reversed. */
    async movements(
      contextId: string,
      balanceId?: string,
    ): Promise<(SiteStockMovement & { reversed: boolean })[]> {
      const rows = await db
        .select()
        .from(m)
        .where(and(eq(m.contextId, contextId), balanceId ? eq(m.balanceId, balanceId) : undefined))
        .orderBy(desc(m.recordedAt), desc(m.id))
        .limit(READ_LIMIT);
      const ids = rows.map((r) => r.id);
      const reversals =
        ids.length === 0
          ? []
          : await db.select({ reversesId: m.reversesId }).from(m).where(inArray(m.reversesId, ids));
      const reversed = new Set(reversals.map((r) => r.reversesId));
      return rows.map((r) => ({ ...r, reversed: reversed.has(r.id) }));
    },

    /**
     * S12: per variant and unit, what the business's other sites have available (not held,
     * issued or in transit); every site or closed ones only, as the business chose.
     */
    async surplus(
      orgId: string,
      opts: { variantIds?: readonly string[] | undefined; exceptContextId?: string | undefined },
    ): Promise<Surplus[]> {
      const from = settings.at(SURPLUS_SCOPE, clock.now(), `party:${orgId}`);
      const rows = await db
        .select({
          variantId: b.variantId,
          unit: b.unit,
          name: b.name,
          available: b.available,
          contextId: pc.id,
          site: pc.name,
          status: pc.status,
        })
        .from(b)
        .innerJoin(pc, eq(pc.id, b.contextId))
        .where(
          and(
            eq(b.buyerOrgId, orgId),
            eq(pc.buyerOrgId, orgId),
            gt(b.available, 0),
            opts.exceptContextId ? ne(b.contextId, opts.exceptContextId) : undefined,
            opts.variantIds && opts.variantIds.length > 0
              ? inArray(b.variantId, [...opts.variantIds])
              : undefined,
            from === 'closed_sites' ? eq(pc.status, 'closed') : undefined,
          ),
        )
        .orderBy(asc(b.name), asc(pc.name))
        .limit(1000);
      const out = new Map<string, Surplus>();
      for (const r of rows) {
        const key = `${r.variantId}|${r.unit}`;
        const s = out.get(key) ?? {
          variantId: r.variantId,
          unit: r.unit,
          name: r.name,
          available: 0,
          sites: [],
        };
        s.available += r.available;
        const site = s.sites.find((x) => x.contextId === r.contextId);
        if (site) site.available += r.available;
        else
          s.sites.push({
            contextId: r.contextId,
            name: r.site,
            status: r.status,
            available: r.available,
          });
        out.set(key, s);
      }
      return [...out.values()];
    },
  };
}

export type SiteStockReads = ReturnType<typeof createSiteStockReads>;
