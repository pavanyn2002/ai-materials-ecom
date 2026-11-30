// A business's orders to outside suppliers (docs/design/off-platform-purchases.md O-P1 to O-P5,
// O-B1; FG-23): drafted from typed lines or a BOQ's rows, edited whole while a draft, approved
// under the business's TD-05 policy through the same requests as its platform purchases, issued
// with a number of the outside series and committed to the site's budgets in the issuing
// transaction, then closed or cancelled. Nothing moves money: issuing is the business's letter to
// a dealer. Every change runs under the order's row lock with its audit row, never with words.
import { createHash } from 'node:crypto';
import { AppError, financialYear, istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { BudgetLedger, ChargeLine } from './budget-ledger';
import { outsideLineTotals, receiptsOf } from './outside-reads';
import {
  OUTSIDE_MAX_LINES,
  OUTSIDE_NUMBER_DIGITS,
  OUTSIDE_NUMBER_FORMAT,
} from './outside-purchase-settings';
import {
  invalid,
  issueProblem,
  lineFromBoqRow,
  OUTSIDE_PO,
  outsideLinesOf,
  outsidePlacementLines,
  outsideTotalsOf,
  TERMS_MAX,
  type OutsideLine,
  type OutsideLineInput,
  type OutsidePoStatus,
} from './outside-purchase-rules';
import { assertOutsideEnabled, type OutsideSuppliers } from './outside-suppliers';
import type { CommercePorts } from './ports';
import type { PurchaseApprovals } from './purchase-approvals';
import type { Placement } from './purchase-approval-rules';
import { purchaseOrderNumber, seriesPeriod } from './purchase-order-rules';
import { commerceBoqImports } from './schema-boqs';
import {
  commerceOutsidePayments,
  commerceOutsidePoSeries,
  commerceOutsidePurchaseOrders,
  commerceOutsideSuppliers,
  type OutsidePurchaseOrder,
  type OutsideSupplier,
} from './schema-outside-purchases';
import { commerceProcurementContexts } from './schema-procurement';
import { orderStore, type Actor } from './store';

const po = commerceOutsidePurchaseOrders;
const series = commerceOutsidePoSeries;
const pc = commerceProcurementContexts;
const UNIQUE = '23505';
const NUMBER_TRIES = 20;
const LIST_LIMIT = 200;

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pgCode = (error: unknown): string | undefined => {
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  return typeof e?.code === 'string'
    ? e.code
    : typeof e?.cause?.code === 'string'
      ? e.cause.code
      : undefined;
};
const words = (value: string | null | undefined) => {
  const t = value?.trim();
  return t ? t : null;
};
export const outsideNotFound = () => new AppError('NOT_FOUND', 404, 'No such outside order.');
const changed = () =>
  new AppError('OUTSIDE_PO_CHANGED', 409, 'The order changed since you read it; read it again.');
const mismatch = () =>
  new AppError('IDEMPOTENCY_MISMATCH', 409, 'This Idempotency-Key was used for another order.');

/** What a draft is made of, as the routes take it. */
export interface DraftInput {
  supplierId: string;
  contextId: string;
  /** Typed lines; or, instead, a BOQ's rows. */
  lines?: OutsideLineInput[] | undefined;
  fromBoq?: { boqId: string; rowNos: number[] } | undefined;
  freightPaise?: string | undefined;
  freightGstRateBps?: number | undefined;
  wantedBy?: string | null | undefined;
  termsNote?: string | null | undefined;
}

export function createOutsidePurchases(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: Pick<CommercePorts, 'variants'>;
  suppliers: OutsideSuppliers;
  approvals: Pick<
    PurchaseApprovals,
    'request' | 'check' | 'unneeded' | 'consume' | 'consumeIfStanding' | 'closeFor'
  >;
  budgets: Pick<BudgetLedger, 'outsideIssued'>;
}) {
  const { db, clock, settings, ports, suppliers, approvals, budgets } = deps;
  const { audit } = orderStore(db, clock);
  const target = (id: string) => ({ type: 'outside_po', id });
  const subject = (id: string) => ({ kind: 'outside_po' as const, id, revision: null });

  async function get(orgId: string, id: string, exec: Db | Tx = db) {
    const [row] = await exec
      .select()
      .from(po)
      .where(and(eq(po.id, id), eq(po.buyerOrgId, orgId)));
    if (!row) throw outsideNotFound();
    return row;
  }

  async function lock(tx: Tx, orgId: string, id: string, version?: number) {
    const [row] = await tx
      .select()
      .from(po)
      .where(and(eq(po.id, id), eq(po.buyerOrgId, orgId)))
      .for('update');
    if (!row) throw outsideNotFound();
    if (version !== undefined && row.version !== version) throw changed();
    return row;
  }

  /** The business's own site, open for a new order (422 `SITE_CLOSED`); another's is 404. */
  async function siteOf(orgId: string, contextId: string, mustBeOpen = true) {
    const [row] = await db
      .select()
      .from(pc)
      .where(and(eq(pc.id, contextId), eq(pc.buyerOrgId, orgId)));
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such site.');
    if (mustBeOpen && row.status !== 'open') {
      throw new AppError('SITE_CLOSED', 422, 'The site is closed: it takes no new order.');
    }
    return row;
  }

  async function activeSupplier(orgId: string, supplierId: string): Promise<OutsideSupplier> {
    const supplier = await suppliers.get(orgId, supplierId);
    if (supplier.status !== 'active') {
      throw new AppError('SUPPLIER_ARCHIVED', 409, 'This supplier is archived.');
    }
    return supplier;
  }

  /** The supplier row shared-locked in the transaction; archived meanwhile is refused. */
  async function lockActiveSupplier(tx: Tx, orgId: string, supplierId: string) {
    const [row] = await tx
      .select({ status: commerceOutsideSuppliers.status })
      .from(commerceOutsideSuppliers)
      .where(
        and(
          eq(commerceOutsideSuppliers.id, supplierId),
          eq(commerceOutsideSuppliers.buyerOrgId, orgId),
        ),
      )
      .for('share');
    if (row?.status !== 'active') {
      throw new AppError('SUPPLIER_ARCHIVED', 409, 'This supplier is archived.');
    }
  }

  /** O-P2: a BOQ's rows as lines; the BOQ must be the business's and not discarded. */
  async function boqLines(orgId: string, from: NonNullable<DraftInput['fromBoq']>) {
    const [boq] = await db
      .select()
      .from(commerceBoqImports)
      .where(and(eq(commerceBoqImports.id, from.boqId), eq(commerceBoqImports.buyerOrgId, orgId)));
    if (!boq || boq.status === 'discarded') throw new AppError('NOT_FOUND', 404, 'No such BOQ.');
    const wanted = new Set(from.rowNos);
    const rows = boq.rows.filter((r) => wanted.has(r.rowNo));
    if (rows.length !== wanted.size) {
      throw invalid('OUTSIDE_PO_INVALID', ['rows of this BOQ']);
    }
    return { boqId: boq.id, lines: rows.map(lineFromBoqRow) };
  }

  /** O-P1: the lines priced and checked, unknown products refused. */
  async function linesOf(input: readonly OutsideLineInput[]) {
    const ids = [...new Set(input.map((l) => l.variantId).filter((v): v is string => !!v))];
    const known = new Set((await ports.variants(ids)).map((v) => v.id));
    const { lines, problems } = outsideLinesOf(input, settings.at(OUTSIDE_MAX_LINES), (id) =>
      known.has(id),
    );
    if (problems.length > 0) throw invalid('OUTSIDE_PO_INVALID', problems);
    return lines;
  }

  function freightOf(input: Pick<DraftInput, 'freightPaise' | 'freightGstRateBps'>) {
    const freight = input.freightPaise ?? '0';
    const rate = input.freightGstRateBps ?? 0;
    if (
      !/^(0|[1-9][0-9]{0,13})$/.test(freight) ||
      !Number.isInteger(rate) ||
      rate < 0 ||
      rate > 10_000
    ) {
      throw invalid('OUTSIDE_PO_INVALID', ['freight in whole paise and its GST rate']);
    }
    return { freightPaise: BigInt(freight), freightGstRateBps: rate };
  }

  function termsOf(input: Pick<DraftInput, 'wantedBy' | 'termsNote'>) {
    const termsNote = words(input.termsNote);
    if (termsNote !== null && termsNote.length > TERMS_MAX) {
      throw invalid('OUTSIDE_PO_INVALID', [`terms of at most ${TERMS_MAX} characters`]);
    }
    const wantedBy = input.wantedBy ?? null;
    if (wantedBy !== null && wantedBy < istDate(clock.now())) {
      throw invalid('OUTSIDE_PO_INVALID', ['a date wanted of today or later']);
    }
    return { wantedBy, termsNote };
  }

  /** The order's fields from a draft's input (lines priced, totals added). */
  async function fieldsOf(orgId: string, input: DraftInput) {
    await activeSupplier(orgId, input.supplierId);
    await siteOf(orgId, input.contextId);
    let typed = input.lines;
    let boqId: string | null = null;
    if (input.fromBoq) {
      const made = await boqLines(orgId, input.fromBoq);
      typed = made.lines;
      boqId = made.boqId;
    }
    if (!typed) throw invalid('OUTSIDE_PO_INVALID', ['the lines, or a BOQ’s rows']);
    const lines = await linesOf(typed);
    const freight = freightOf(input);
    const totals = outsideTotalsOf(lines, freight.freightPaise, freight.freightGstRateBps);
    return {
      supplierId: input.supplierId,
      procurementContextId: input.contextId,
      boqImportId: boqId,
      lines,
      ...freight,
      freightGstPaise: totals.freightGstPaise,
      taxablePaise: totals.taxablePaise,
      gstPaise: totals.gstPaise,
      totalPaise: totals.totalPaise,
      ...termsOf(input),
    };
  }

  /** O-P4: the placement an approval of the order is asked for and checked against. */
  function placementOf(order: OutsidePurchaseOrder, supplier: OutsideSupplier): Placement {
    return {
      contextId: order.procurementContextId,
      city: supplier.city,
      pincode: supplier.pincode,
      lines: outsidePlacementLines(order.supplierId, order.lines),
    };
  }

  /** O-B1: the order's lines as budgets count them: its own GST, Catalogue's categories. */
  async function chargedOf(
    lines: readonly OutsideLine[],
  ): Promise<(ChargeLine & { lineNo: number })[]> {
    const ids = [...new Set(lines.map((l) => l.variantId).filter((v): v is string => !!v))];
    const facts = new Map((await ports.variants(ids)).map((v) => [v.id, v]));
    return lines.map((l) => ({
      lineNo: l.lineNo,
      variantId: l.itemKey,
      quantity: l.quantity,
      amountPaise: BigInt(l.taxablePaise),
      taxPaise: BigInt(l.gstPaise),
      categoryPath: l.variantId ? (facts.get(l.variantId)?.categoryPath ?? []) : [],
    }));
  }

  /** O-P5: the business's next free outside number, under its series' row lock. */
  async function takeNumber(tx: Tx, orgId: string): Promise<string> {
    const at = clock.now();
    const format = settings.at(OUTSIDE_NUMBER_FORMAT, at);
    const digits = settings.at(OUTSIDE_NUMBER_DIGITS, at);
    const fy = financialYear(at);
    const period = seriesPeriod(format, fy);
    for (let tries = 0; tries < NUMBER_TRIES; tries += 1) {
      const [row] = await tx
        .insert(series)
        .values({ buyerOrgId: orgId, period, nextNumber: 2 })
        .onConflictDoUpdate({
          target: [series.buyerOrgId, series.period],
          set: { nextNumber: sql`${series.nextNumber} + 1` },
        })
        .returning();
      const number = purchaseOrderNumber(format, digits, fy, row!.nextNumber - 1);
      const [taken] = await tx
        .select({ id: po.id })
        .from(po)
        .where(and(eq(po.buyerOrgId, orgId), eq(po.number, number)));
      if (!taken) return number;
    }
    throw new Error(`no free outside order number for ${orgId} in ${NUMBER_TRIES} tries`);
  }

  async function move(
    tx: Tx,
    current: OutsidePurchaseOrder,
    to: OutsidePoStatus,
    set: Partial<OutsidePurchaseOrder>,
    actor: Actor,
    after: Record<string, unknown> = {},
  ) {
    OUTSIDE_PO.assert(current.status, to);
    const [row] = await tx
      .update(po)
      .set({ ...set, status: to, version: current.version + 1, updatedAt: clock.now() })
      .where(eq(po.id, current.id))
      .returning();
    await audit(tx, actor, `commerce.outside_po.${to}`, target(current.id), {
      from: current.status,
      ...after,
    });
    return row!;
  }

  /** The units accepted so far on the order (its current receipts). */
  async function acceptedOn(exec: Db | Tx, order: OutsidePurchaseOrder): Promise<number> {
    const totals = outsideLineTotals(order, await receiptsOf(exec, [order.id]));
    return totals.reduce((sum, t) => sum + t.accepted, 0);
  }

  return {
    get,
    lock,
    siteOf,
    placementOf,

    /** The business's outside orders, the latest changed first. */
    list: (
      orgId: string,
      filter: {
        status?: OutsidePoStatus | undefined;
        contextId?: string;
        supplierId?: string;
      } = {},
    ) =>
      db
        .select()
        .from(po)
        .where(
          and(
            eq(po.buyerOrgId, orgId),
            filter.status ? eq(po.status, filter.status) : undefined,
            filter.contextId ? eq(po.procurementContextId, filter.contextId) : undefined,
            filter.supplierId ? eq(po.supplierId, filter.supplierId) : undefined,
          ),
        )
        .orderBy(desc(po.updatedAt), desc(po.id))
        .limit(LIST_LIMIT),

    /**
     * O-P1, O-P2: a draft, from typed lines or a BOQ's rows, with the member's Idempotency-Key:
     * the same key answers the first draft; another body under it is refused.
     */
    async draft(orgId: string, input: DraftInput, key: string, actor: Actor) {
      assertOutsideEnabled(settings, clock, orgId);
      const hash = digest(input);
      const replay = async () => {
        const [row] = await db
          .select()
          .from(po)
          .where(and(eq(po.buyerOrgId, orgId), eq(po.requestKey, key)));
        if (row && row.requestHash !== hash) throw mismatch();
        return row;
      };
      const before = await replay();
      if (before) return before;
      const fields = await fieldsOf(orgId, input);
      try {
        return await db.transaction(async (tx) => {
          // Review L3: the supplier stays active while the draft is written (archive locks it).
          await lockActiveSupplier(tx, orgId, fields.supplierId);
          const now = clock.now();
          const [row] = await tx
            .insert(po)
            .values({
              id: newId('opo'),
              buyerOrgId: orgId,
              ...fields,
              status: 'draft',
              requestKey: key,
              requestHash: hash,
              createdBy: actor.id,
              version: 1,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(tx, actor, 'commerce.outside_po.drafted', target(row!.id), {
            lines: row!.lines.length,
            fromBoq: row!.boqImportId !== null,
            taxablePaise: String(row!.taxablePaise),
          });
          return row!;
        });
      } catch (error) {
        if (pgCode(error) === UNIQUE) {
          const again = await replay();
          if (again) return again;
        }
        throw error;
      }
    },

    /** O-P3: a draft written again whole, on the version seen; its requests become stale. */
    async revise(orgId: string, id: string, input: DraftInput & { version: number }, actor: Actor) {
      assertOutsideEnabled(settings, clock, orgId);
      const fields = await fieldsOf(orgId, input);
      return db.transaction(async (tx) => {
        const current = await lock(tx, orgId, id, input.version);
        if (current.status !== 'draft') {
          throw new AppError('OUTSIDE_PO_NOT_DRAFT', 409, 'Only a draft is edited.');
        }
        await approvals.closeFor(tx, subject(id), actor);
        const [row] = await tx
          .update(po)
          .set({
            ...fields,
            // A BOQ the draft came from stays its source unless a BOQ is named again.
            boqImportId: input.fromBoq ? fields.boqImportId : current.boqImportId,
            version: current.version + 1,
            updatedAt: clock.now(),
          })
          .where(eq(po.id, id))
          .returning();
        await audit(tx, actor, 'commerce.outside_po.changed', target(id), {
          lines: row!.lines.length,
          taxablePaise: String(row!.taxablePaise),
        });
        return row!;
      });
    },

    /** O-P4: asks for approval of the draft as it would be issued (TD-05's request). */
    async askApproval(
      orgId: string,
      id: string,
      version: number,
      note: string | undefined,
      actor: Actor,
    ) {
      assertOutsideEnabled(settings, clock, orgId);
      const order = await get(orgId, id);
      if (order.status !== 'draft') {
        throw new AppError('OUTSIDE_PO_NOT_DRAFT', 409, 'Only a draft is asked for approval.');
      }
      if (order.version !== version) throw changed();
      const supplier = await activeSupplier(orgId, order.supplierId);
      return approvals.request(
        orgId,
        {
          subject: subject(id),
          placement: placementOf(order, supplier),
          note,
          charged: await chargedOf(order.lines),
          within: async (tx) => {
            const row = await lock(tx, orgId, id);
            if (row.status !== 'draft' || row.version !== version) throw changed();
          },
        },
        actor,
      );
    },

    /**
     * O-P3 to O-P5, O-B1: the draft issued: the policy's check (an approval in time for exactly
     * this, by one who may still give it) asked before the transaction; in it, the approval used
     * up under its lock, the number taken, and the lines committed to the site's budgets under the
     * site's lock (409 `BUDGET_EXCEEDED` refuses the whole issue).
     */
    async issue(orgId: string, id: string, version: number, actor: Actor) {
      assertOutsideEnabled(settings, clock, orgId);
      const order = await get(orgId, id);
      if (order.status !== 'draft') {
        throw new AppError('OUTSIDE_PO_NOT_DRAFT', 409, 'Only a draft is issued.');
      }
      if (order.version !== version) throw changed();
      const problem = issueProblem(order.lines);
      if (problem) throw invalid('OUTSIDE_PO_INVALID', [problem]);
      const supplier = await activeSupplier(orgId, order.supplierId);
      await siteOf(orgId, order.procurementContextId);
      const placement = placementOf(order, supplier);
      const approvalId = await approvals.check(orgId, placement, subject(id));
      const spare = approvalId ? null : await approvals.unneeded(orgId, placement, subject(id));
      const charged = await chargedOf(order.lines);
      return db.transaction(async (tx) => {
        const current = await lock(tx, orgId, id, version);
        if (current.status !== 'draft') {
          throw new AppError('OUTSIDE_PO_NOT_DRAFT', 409, 'Only a draft is issued.');
        }
        // Review L4: the site still open, and the supplier active, under the transaction.
        const [site] = await tx
          .select({ status: pc.status })
          .from(pc)
          .where(and(eq(pc.id, current.procurementContextId), eq(pc.buyerOrgId, orgId)))
          .for('share');
        if (site?.status !== 'open') {
          throw new AppError('SITE_CLOSED', 422, 'The site is closed: it takes no new order.');
        }
        await lockActiveSupplier(tx, orgId, current.supplierId);
        if (approvalId) await approvals.consume(tx, approvalId, id, actor);
        if (spare) await approvals.consumeIfStanding(tx, spare, id, actor);
        const number = await takeNumber(tx, orgId);
        const now = clock.now();
        const row = await move(
          tx,
          current,
          'issued',
          { number, issuedAt: now, issuedBy: actor.id, approvalId: approvalId ?? spare },
          actor,
          { number, approvalId: approvalId ?? spare, totalPaise: String(current.totalPaise) },
        );
        await budgets.outsideIssued(
          tx,
          {
            buyerOrgId: orgId,
            purchaseOrderId: id,
            procurementContextId: current.procurementContextId,
            approvalId: approvalId ?? spare,
            lines: charged,
          },
          actor,
        );
        return row;
      });
    },

    /**
     * O-P3: a draft, or an issued order nothing was accepted of and nothing paid against, ended
     * with a reason. Its budget commitment then counts nothing (O-B1); its requests are stale.
     */
    cancel: (orgId: string, id: string, version: number, reason: string, actor: Actor) =>
      db.transaction(async (tx) => {
        const current = await lock(tx, orgId, id, version);
        if (current.status === 'cancelled') return current;
        if (current.status !== 'draft' && current.status !== 'issued') {
          throw new AppError('OUTSIDE_PO_CLOSED', 409, 'A closed order is not cancelled.');
        }
        if (current.status === 'issued' && (await acceptedOn(tx, current)) > 0) {
          throw new AppError(
            'OUTSIDE_RECEIVED',
            409,
            'Goods were received against this order: close the rest instead.',
          );
        }
        const [paid] = await tx
          .select({ id: commerceOutsidePayments.id })
          .from(commerceOutsidePayments)
          .where(
            and(
              eq(commerceOutsidePayments.purchaseOrderId, id),
              eq(commerceOutsidePayments.status, 'recorded'),
            ),
          )
          .limit(1);
        if (paid) {
          throw new AppError(
            'OUTSIDE_PAID',
            409,
            'A payment is recorded against this order: void it first, or close the rest.',
          );
        }
        if (current.status === 'draft') await approvals.closeFor(tx, subject(id), actor);
        return move(
          tx,
          current,
          'cancelled',
          { cancelledAt: clock.now(), cancelledBy: actor.id, cancelReason: reason.trim() },
          actor,
        );
      }),

    /** O-P3: an issued order's rest closed, with a reason, once something was received. */
    close: (orgId: string, id: string, version: number, reason: string, actor: Actor) =>
      db.transaction(async (tx) => {
        const current = await lock(tx, orgId, id, version);
        if (current.status === 'closed') return current;
        if (current.status !== 'issued') {
          throw new AppError('OUTSIDE_PO_NOT_ISSUED', 409, 'Only an issued order is closed.');
        }
        if ((await acceptedOn(tx, current)) === 0) {
          throw new AppError(
            'OUTSIDE_NOTHING_RECEIVED',
            409,
            'Nothing was received against this order: cancel it instead.',
          );
        }
        return move(
          tx,
          current,
          'closed',
          { closedAt: clock.now(), closedBy: actor.id, closeReason: reason.trim() },
          actor,
        );
      }),

    /** Several orders' suppliers and sites, for lists. */
    async namesFor(orgId: string, rows: readonly OutsidePurchaseOrder[]) {
      const [sups, sites] = await Promise.all([
        suppliers.many(
          orgId,
          rows.map((r) => r.supplierId),
        ),
        rows.length === 0
          ? Promise.resolve([])
          : db
              .select({ id: pc.id, name: pc.name })
              .from(pc)
              .where(inArray(pc.id, [...new Set(rows.map((r) => r.procurementContextId))])),
      ]);
      return {
        suppliers: new Map(sups.map((x) => [x.id, x])),
        sites: new Map(sites.map((x) => [x.id, x.name])),
      };
    },
  };
}

export type OutsidePurchases = ReturnType<typeof createOutsidePurchases>;
