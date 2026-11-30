// Goods received against an outside order (docs/design/off-platform-purchases.md O-R1, O-R2;
// FG-23): TD-10's receipt rules line by line (counted, accepted, damaged and rejected adding up,
// the delivery note's quantity, never more accepted than ordered), a correction as a new version
// naming the one it replaces, and, in the same transaction under the site's lock, the site's stock
// fed with only the difference from what it already took of each line and lot (S3), so a replay
// or a second read adds nothing and a correction never takes back goods already used.
import { createHash } from 'node:crypto';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, eq, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { currentReceipts, outsideLineTotals, receiptsOf } from './outside-reads';
import type { OutsidePurchases } from './outside-purchases';
import { BATCH_MAX, receiptLinesOf, type ReceiptLineInput } from './receiving-rules';
import { RECEIPT_VERSIONS } from './receiving-settings';
import { commerceSiteStock, commerceSiteStockMovements } from './schema-site-stock';
import {
  commerceOutsideReceipts,
  type OutsidePurchaseOrder,
  type OutsideReceipt,
} from './schema-outside-purchases';
import type { SiteStockLedger } from './site-stock-ledger';
import { acceptedByLot, CLOCK_SKEW_MS, pathOf, splitLotKey } from './site-stock-rules';
import { SITE_STOCK_ENABLED } from './site-stock-settings';
import { orderStore, type Actor } from './store';

const rc = commerceOutsideReceipts;
const b = commerceSiteStock;
const m = commerceSiteStockMovements;
const UNIQUE = '23505';
const MINUTE_MS = 60_000;

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pgCode = (error: unknown): string | undefined => {
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  return typeof e?.code === 'string'
    ? e.code
    : typeof e?.cause?.code === 'string'
      ? e.cause.code
      : undefined;
};
const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);

/** A line of what arrived, as a receiver states it; `delivered` is the delivery note's. */
export interface OutsideReceiptLineInput {
  lineNo: number;
  delivered?: number | null | undefined;
  counted: number;
  accepted: number;
  damaged: number;
  rejected: number;
  batch?: string | null | undefined;
  shade?: string | null | undefined;
  calibre?: string | null | undefined;
}

export interface OutsideReceiptInput {
  receivedAt: string;
  deliveryNote?: string | null | undefined;
  vehicleNumber?: string | null | undefined;
  lines: OutsideReceiptLineInput[];
}

export function createOutsideReceipts(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  orders: Pick<OutsidePurchases, 'get' | 'lock'>;
  ledger: SiteStockLedger;
}) {
  const { db, clock, settings, orders, ledger } = deps;
  const { audit } = orderStore(db, clock);
  const target = (id: string) => ({ type: 'outside_receipt', id });

  async function replayed(orgId: string, key: string, hash: string, exec: Db | Tx = db) {
    const [row] = await exec
      .select()
      .from(rc)
      .where(and(eq(rc.buyerOrgId, orgId), eq(rc.requestKey, key)));
    if (!row) return undefined;
    if (row.requestHash !== hash) {
      throw refused(
        'IDEMPOTENCY_MISMATCH',
        409,
        'This Idempotency-Key was used for another receipt.',
      );
    }
    return row;
  }

  function when(order: OutsidePurchaseOrder, at: string): Date {
    const received = new Date(at);
    const now = clock.now();
    // The form gives minutes: goods that came in the minute the order was issued arrived after it.
    const issuedMinute = order.issuedAt
      ? Math.floor(order.issuedAt.getTime() / MINUTE_MS) * MINUTE_MS
      : null;
    if (
      Number.isNaN(received.getTime()) ||
      received.getTime() > now.getTime() + CLOCK_SKEW_MS ||
      (issuedMinute !== null && received.getTime() < issuedMinute)
    ) {
      throw refused(
        'RECEIVED_AT_INVALID',
        422,
        'Say when the goods arrived: after the order was issued, and not in the future.',
      );
    }
    return received;
  }

  const shortText = (value: string | null | undefined, max: number, what: string) => {
    const t = value?.trim() || null;
    if (t !== null && t.length > max) {
      throw refused('RECEIPT_INVALID', 422, `The ${what} has at most ${max} characters.`);
    }
    return t;
  };

  /** O-R1: TD-10's rules over the stated lines, against the other receipts' accepted units. */
  function linesOf(
    order: OutsidePurchaseOrder,
    input: readonly OutsideReceiptLineInput[],
    others: readonly OutsideReceipt[],
  ) {
    if (input.length === 0) {
      throw refused('RECEIPT_INVALID', 422, 'State at least one line that arrived.');
    }
    const elsewhere = outsideLineTotals(order, others);
    const shipped = new Map(input.map((l) => [l.lineNo, l.delivered ?? l.counted]));
    const typed: ReceiptLineInput[] = input.map((l) => ({
      lineNo: l.lineNo,
      counted: l.counted,
      accepted: l.accepted,
      damaged: l.damaged,
      rejected: l.rejected,
      held: 0,
      batch: l.batch,
      shade: l.shade,
      calibre: l.calibre,
    }));
    return receiptLinesOf(typed, {
      lines: order.lines.map((l) => ({
        lineNo: l.lineNo,
        quantity: l.quantity,
        unit: l.unit,
        categoryId: '',
      })),
      shipped,
      profileOf: () => 'count',
      toleranceBpsOf: () => 0,
      acceptedElsewhere: (lineNo) => elsewhere.find((t) => t.lineNo === lineNo)?.accepted ?? 0,
      decidedFromHeld: () => 0,
      specMismatch: () => false,
      window: { notBefore: order.issuedAt, notAfter: clock.now() },
    });
  }

  /**
   * O-R2 (S3): the site's stock brought to what the order's current receipts accepted, per line
   * and lot, posting only the difference; under the site's lock, in the receipt's transaction.
   */
  async function feed(tx: Tx, order: OutsidePurchaseOrder, actor: Actor) {
    if (!settings.at(SITE_STOCK_ENABLED, clock.now(), `party:${order.buyerOrgId}`)) return;
    const contextId = order.procurementContextId;
    await ledger.lockSite(tx, contextId);
    const current = currentReceipts(await receiptsOf(tx, [order.id]));
    const target = acceptedByLot(
      current.map((r) => ({ rootId: r.rootId, lines: r.lines })),
      [],
    );
    const fed = await tx
      .select({
        lineNo: m.lineNo,
        lot: b.lot,
        kind: m.kind,
        quantity: sql<string>`sum(${m.quantity})`,
      })
      .from(m)
      .innerJoin(b, eq(b.id, m.balanceId))
      .where(eq(m.outsidePoId, order.id))
      .groupBy(m.lineNo, b.lot, m.kind);
    const took = new Map<string, number>();
    for (const f of fed) {
      const sign = f.kind === 'receipt' ? 1 : f.kind === 'receipt_correction' ? -1 : 0;
      const key = `${f.lineNo}|${f.lot}`;
      took.set(key, (took.get(key) ?? 0) + sign * Number(f.quantity));
    }
    const keys = new Set([...target.keys(), ...took.keys()]);
    for (const key of [...keys].sort()) {
      const diff = (target.get(key) ?? 0) - (took.get(key) ?? 0);
      if (diff === 0) continue;
      const { lineNo, lot } = splitLotKey(key);
      const line = order.lines.find((l) => l.lineNo === lineNo);
      if (!line) continue;
      const balance = await ledger.balanceFor(tx, {
        orgId: order.buyerOrgId,
        contextId,
        variantId: line.itemKey,
        unit: line.unit,
        lot,
        name: line.description,
      });
      const kind = diff > 0 ? 'receipt' : 'receipt_correction';
      await ledger.post(
        tx,
        balance,
        {
          kind,
          ...pathOf(kind),
          quantity: Math.abs(diff),
          outsidePoId: order.id,
          lineNo,
          recordedBy: actor.id,
        },
        refused(
          'SITE_STOCK_IN_USE',
          409,
          'Those goods are no longer in the site’s store: they were issued, sent or used. Return them to the store or count it first.',
        ),
      );
    }
  }

  async function write(
    orgId: string,
    poId: string,
    input: OutsideReceiptInput,
    key: string,
    actor: Actor,
    correction: { receiptId: string; reason: string } | null,
  ): Promise<OutsideReceipt> {
    const hash = digest({ poId, correction, ...input });
    const before = await replayed(orgId, key, hash);
    if (before) return before;
    const deliveryNote = shortText(input.deliveryNote, BATCH_MAX, 'delivery note');
    const vehicleNumber = shortText(input.vehicleNumber, 20, 'vehicle number');
    try {
      return await db.transaction(async (tx) => {
        const order = await orders.lock(tx, orgId, poId);
        const raced = await replayed(orgId, key, hash, tx);
        if (raced) return raced;
        const allowed = correction ? ['issued', 'closed'] : ['issued'];
        if (!allowed.includes(order.status)) {
          throw refused(
            'OUTSIDE_PO_NOT_ISSUED',
            409,
            correction
              ? 'A receipt of a cancelled or draft order is not corrected.'
              : 'Goods are received against an issued order only.',
          );
        }
        const all = await receiptsOf(tx, [poId]);
        let replaced: OutsideReceipt | null = null;
        if (correction) {
          replaced = all.find((r) => r.id === correction.receiptId) ?? null;
          if (!replaced) throw refused('NOT_FOUND', 404, 'No such receipt of this order.');
          if (all.some((r) => r.supersedesId === replaced!.id)) {
            throw refused(
              'RECEIPT_SUPERSEDED',
              409,
              'This version was corrected already; correct the latest one.',
            );
          }
          const most = settings.at(RECEIPT_VERSIONS);
          if (replaced.version >= most) {
            throw refused('RECEIPT_VERSIONS', 409, `A receipt has at most ${most} versions.`);
          }
        }
        const others = currentReceipts(all).filter((r) => r.id !== replaced?.id);
        const lines = linesOf(order, input.lines, others);
        if (!correction && lines.every((l) => l.counted === 0)) {
          throw refused(
            'RECEIPT_INVALID',
            422,
            'Nothing was counted: there is nothing to receive.',
          );
        }
        const id = newId('ogr');
        const [row] = await tx
          .insert(rc)
          .values({
            id,
            purchaseOrderId: poId,
            buyerOrgId: orgId,
            rootId: replaced?.rootId ?? id,
            version: (replaced?.version ?? 0) + 1,
            supersedesId: replaced?.id ?? null,
            receivedAt: when(order, input.receivedAt),
            recordedBy: actor.id,
            recordedAt: clock.now(),
            deliveryNote,
            vehicleNumber,
            lines,
            correctionReason: correction?.reason.trim() ?? null,
            requestKey: key,
            requestHash: hash,
          })
          .returning();
        await audit(
          tx,
          actor,
          correction ? 'commerce.outside_receipt.corrected' : 'commerce.outside_receipt.recorded',
          target(row!.id),
          {
            purchaseOrderId: poId,
            version: row!.version,
            lines: lines.length,
            accepted: lines.reduce((s, l) => s + l.accepted, 0),
          },
        );
        await feed(tx, order, actor);
        return row!;
      });
    } catch (error) {
      if (pgCode(error) === UNIQUE) {
        const again = await replayed(orgId, key, hash);
        if (again) return again;
        throw refused('RECEIPT_SUPERSEDED', 409, 'This version was corrected already.');
      }
      throw error;
    }
  }

  return {
    /** O-R1, O-R2: what arrived, line by line; fed to the site's stock. */
    record: (orgId: string, poId: string, input: OutsideReceiptInput, key: string, actor: Actor) =>
      write(orgId, poId, input, key, actor, null),

    /** R4: a receipt corrected as its next version, with a reason. */
    correct: (
      orgId: string,
      poId: string,
      receiptId: string,
      input: OutsideReceiptInput & { reason: string },
      key: string,
      actor: Actor,
    ) => write(orgId, poId, input, key, actor, { receiptId, reason: input.reason }),
  };
}

export type OutsideReceipts = ReturnType<typeof createOutsideReceipts>;
