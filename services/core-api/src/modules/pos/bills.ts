// Counter bills (docs/design/seller-pos.md §3, §4): a tablet's bills synced once per number (P1,
// P3), each with its stock moved in its own transaction (P4); returns against a credit note from
// the seller's own series (P8); the seller's credit book settled. No money moves (D26).
import { PosBillRecordedV1 } from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { assertNoLevies } from '../pricing';
import { shippedSettings, type SettingsReader } from '../settings';
import type { PosDevices } from './devices';
import type { Actor, PosItem, PosPorts } from './ports';
import {
  BILL_CREDIT,
  BILL_RETURN,
  checkCustomer,
  checkTenders,
  CLOCK_SKEW_MS,
  creditNoteNumber,
  financialYear,
  istStart,
  parseBillNumber,
  priceBill,
  priceReturn,
  returnStatusAfter,
  sameTotals,
  type BillFlag,
  type BillTotals,
  type Customer,
  type LineInput,
  type SettleMethod,
  type Tender,
  type TenderMethod,
} from './rules';
import { POS_MAX_BILL_LINES } from './settings';
import {
  posBills,
  posDevices,
  posNumberBlocks,
  posReturns,
  type PosBill,
  type PosDevice,
  type PosReturn,
  type StoredBillLine,
} from './schema';
import { isUniqueViolation, posStore } from './store';

export interface BillInput {
  /** The tablet's own id for the bill, kept for life (P3). */
  clientId: string;
  number: string;
  billedAt: Date;
  lines: LineInput[];
  customer: Customer;
  tenders: Tender[];
  /** What the tablet printed (P6). */
  totals: BillTotals;
}

export type SyncOutcome =
  | { clientId: string; number: string; outcome: 'recorded' | 'replayed'; billId: string }
  | { clientId: string; number: string; outcome: 'refused'; code: string; message: string };

export interface ReturnInput {
  clientId: string;
  lines: { lineNo: number; quantity: number; restock: boolean }[];
  refundMethod: TenderMethod;
  reason: string;
}

const DAY_MS = 86_400_000;
const LISTED = 500;

const str = (v: bigint) => v.toString();
const refused = (code: string, message: string) => new AppError(code, 409, message);

export function createPosBills(deps: {
  db: Db;
  clock: Clock;
  ports: PosPorts;
  devices: PosDevices;
  settings?: SettingsReader | undefined;
}) {
  const { db, clock, ports, devices } = deps;
  const settings = deps.settings ?? shippedSettings;
  const store = posStore(db, clock);

  const byNumber = async (sellerOrgId: string, number: string, exec: Db | Tx = db) =>
    (
      await exec
        .select()
        .from(posBills)
        .where(and(eq(posBills.sellerOrgId, sellerOrgId), eq(posBills.number, number)))
    )[0];

  /** P3: the bill already recorded for this number, or why the number is someone else's. */
  function replayOf(existing: PosBill, device: PosDevice, input: BillInput): SyncOutcome {
    if (existing.deviceId !== device.id || existing.clientId !== input.clientId) {
      throw refused('NUMBER_TAKEN', `${input.number} is another bill.`);
    }
    return {
      clientId: input.clientId,
      number: input.number,
      outcome: 'replayed',
      billId: existing.id,
    };
  }

  /** P1, P2: the device's block holding the number, open or used, and the bill's year in it. */
  async function blockFor(tx: Tx, device: PosDevice, input: BillInput) {
    const parsed = parseBillNumber(input.number);
    if (!parsed) throw refused('NUMBER_NOT_ISSUED', `${input.number} is not one of your numbers.`);
    const [block] = await tx
      .select()
      .from(posNumberBlocks)
      .where(
        and(
          eq(posNumberBlocks.deviceId, device.id),
          eq(posNumberBlocks.prefix, parsed.prefix),
          eq(posNumberBlocks.financialYear, parsed.financialYear),
          sql`${posNumberBlocks.firstNumber} <= ${parsed.seq} and ${posNumberBlocks.lastNumber} >= ${parsed.seq}`,
        ),
      )
      .for('update');
    if (!block) throw refused('NUMBER_NOT_ISSUED', `${input.number} was not given to this tablet.`);
    if (block.voidedFrom !== null && parsed.seq >= block.voidedFrom) {
      throw refused('NUMBER_VOIDED', `${input.number} was voided when its block closed.`);
    }
    const now = clock.now().getTime();
    const at = input.billedAt.getTime();
    if (at > now + CLOCK_SKEW_MS || at < block.createdAt.getTime() - CLOCK_SKEW_MS) {
      throw refused('BILLED_AT_INVALID', 'The bill’s time is before its numbers or in the future.');
    }
    if (financialYear(input.billedAt) !== block.financialYear) {
      throw refused('FINANCIAL_YEAR_MISMATCH', 'A bill is numbered in its own financial year.');
    }
    return { block, seq: parsed.seq };
  }

  /** The lines as stored, with the catalogue's facts for each offer at the device's shop. */
  async function linesOf(device: PosDevice, input: BillInput, items: Map<string, PosItem>) {
    // The limit in force when the bill was rung up: a bill printed offline stays valid (P3).
    const { lines, totals } = priceBill(
      input.lines,
      settings.at(POS_MAX_BILL_LINES, input.billedAt),
    );
    if (!sameTotals(totals, input.totals)) {
      throw new AppError('BILL_TOTALS_MISMATCH', 422, 'The bill’s totals do not match its lines.');
    }
    const stored: StoredBillLine[] = [];
    for (const [i, line] of input.lines.entries()) {
      const item = items.get(line.offerId);
      if (!item || item.locationId !== device.locationId) {
        throw new AppError('OFFER_NOT_AT_LOCATION', 422, `Line ${i + 1} is not sold at this shop.`);
      }
      const p = lines[i]!;
      const rate = await ports.gstRateBps(item.hsn, input.billedAt);
      // R3-16: the counter charges GST alone; a line a levy besides GST falls on is refused
      // rather than sold without it (fail closed). None in force: never refuses.
      if (ports.levyCharges) {
        assertNoLevies(
          await ports.levyCharges(item.hsn, item.unit, input.billedAt),
          `Line ${i + 1}: the counter`,
        );
      }
      stored.push({
        lineNo: i + 1,
        offerId: item.offerId,
        variantId: item.variantId,
        sku: item.sku,
        description: item.description,
        hsn: item.hsn,
        unit: item.unit,
        quantity: p.quantity,
        unitPricePaise: str(p.unitPricePaise),
        mrpPaise: line.mrpPaise === null ? null : str(line.mrpPaise),
        gstRateBps: p.gstRateBps,
        taxablePaise: str(p.taxablePaise),
        cgstPaise: str(p.cgstPaise),
        sgstPaise: str(p.sgstPaise),
        totalPaise: str(p.totalPaise),
        short: 0,
        rateDiffers: rate !== p.gstRateBps,
      });
    }
    return { stored, totals };
  }

  /** One bill in its own transaction (P3, P4); refusals come back as AppErrors. */
  async function recordOne(
    sellerOrgId: string,
    device: PosDevice,
    input: BillInput,
    items: Map<string, PosItem>,
    placeOfSupply: string,
    actor: Actor,
  ): Promise<SyncOutcome> {
    const earlier = await byNumber(sellerOrgId, input.number);
    if (earlier) return replayOf(earlier, device, input);
    if (device.status !== 'active') throw refused('DEVICE_RETIRED', 'This tablet is retired.');
    checkCustomer(input.customer);
    const { stored, totals } = await linesOf(device, input, items);
    const creditPaise = checkTenders(input.tenders, totals.totalPaise, input.customer);
    const billId = newId('pbl');
    try {
      return await db.transaction(async (tx) => {
        const { block, seq } = await blockFor(tx, device, input);
        // Offers locked in one order, so two bills never wait on each other (P4).
        const order = [...stored].sort(
          (a, b) => a.offerId.localeCompare(b.offerId) || a.lineNo - b.lineNo,
        );
        const shorts = new Map<number, number>();
        for (const line of order) {
          const { shortBy } = await ports.stock.sell(
            tx,
            {
              offerId: line.offerId,
              quantity: line.quantity,
              ref: `${billId}:${line.lineNo}`,
              at: input.billedAt,
            },
            actor,
          );
          if (shortBy > 0) shorts.set(line.lineNo, shortBy);
        }
        const lines = stored.map((l) => ({ ...l, short: shorts.get(l.lineNo) ?? 0 }));
        const flags: BillFlag[] = [
          ...(shorts.size > 0 ? (['stock_short'] as const) : []),
          ...(lines.some((l) => l.rateDiffers) ? (['rate_differs'] as const) : []),
        ];
        const now = clock.now();
        const c = input.customer;
        await tx.insert(posBills).values({
          id: billId,
          sellerOrgId,
          locationId: device.locationId,
          deviceId: device.id,
          blockId: block.id,
          number: input.number,
          financialYear: block.financialYear,
          seq,
          clientId: input.clientId,
          billedAt: input.billedAt,
          billedBy: actor.id,
          customerName: c.name?.trim() || null,
          customerPhone: c.phone || null,
          customerGstin: c.gstin || null,
          customerLegalName: c.gstin ? c.legalName?.trim() || null : null,
          placeOfSupply,
          lines,
          taxablePaise: totals.taxablePaise,
          cgstPaise: totals.cgstPaise,
          sgstPaise: totals.sgstPaise,
          totalPaise: totals.totalPaise,
          tenders: input.tenders.map((t) => ({
            method: t.method,
            amountPaise: str(t.amountPaise),
            receivedPaise: t.receivedPaise == null ? null : str(t.receivedPaise),
            reference: t.reference?.trim() || null,
          })),
          creditPaise,
          creditOutstandingPaise: creditPaise,
          creditStatus: creditPaise > 0n ? 'open' : 'none',
          returnStatus: 'none',
          flags,
          syncedBy: actor.id,
          syncedAt: now,
          updatedAt: now,
        });
        await store.audit(
          tx,
          actor,
          'pos.bill.issued',
          { type: 'pos_bill', id: billId },
          {
            number: input.number,
            deviceId: device.id,
            totalPaise: str(totals.totalPaise),
            flags,
          },
        );
        // POS adoption (kpis.md §1.1): once per bill, never on a replay; no customer data.
        await enqueueEvent(
          tx,
          PosBillRecordedV1,
          {
            data: {
              billId,
              sellerOrgId,
              locationId: device.locationId,
              deviceId: device.id,
              billedAt: input.billedAt.toISOString(),
              totalPaise: str(totals.totalPaise),
              lines: lines.length,
            },
            producer: 'core-api',
          },
          clock,
        );
        // §3: the block's last number synced closes it as used.
        const [{ synced }] = (await tx
          .select({ synced: sql<number>`count(*)::int` })
          .from(posBills)
          .where(eq(posBills.blockId, block.id))) as [{ synced: number }];
        if (block.status === 'open' && synced === block.lastNumber - block.firstNumber + 1) {
          await devices.closeIn(tx, block, 'used', actor);
        }
        return {
          clientId: input.clientId,
          number: input.number,
          outcome: 'recorded' as const,
          billId,
        };
      });
    } catch (error) {
      // The same number or client id recorded at the same moment (two tabs): that one stands.
      if (!isUniqueViolation(error)) throw error;
      const again = await byNumber(sellerOrgId, input.number);
      if (again) return replayOf(again, device, input);
      throw refused('CLIENT_ID_TAKEN', 'This tablet used that bill id for another number.');
    }
  }

  async function returnsOf(billIds: readonly string[], exec: Db | Tx = db): Promise<PosReturn[]> {
    if (billIds.length === 0) return [];
    return exec
      .select()
      .from(posReturns)
      .where(inArray(posReturns.billId, [...billIds]))
      .orderBy(asc(posReturns.createdAt), asc(posReturns.seq));
  }

  return {
    returnsOf,

    /**
     * §4: up to 50 bills from one tablet, each recorded once in its own transaction; the answer
     * per bill, and the tablet's open blocks as they stand after.
     */
    async sync(sellerOrgId: string, deviceId: string, bills: readonly BillInput[], actor: Actor) {
      const device = await store.device(sellerOrgId, deviceId);
      const location = await ports.location(sellerOrgId, device.locationId);
      if (!location) throw new AppError('LOCATION_NOT_FOUND', 404, 'No such location.');
      const placeOfSupply = ports.gstStateCode(location.stateCode) ?? location.stateCode;
      const items = new Map(
        (await ports.items(sellerOrgId, device.locationId, clock.now())).map((i) => [i.offerId, i]),
      );
      const results: SyncOutcome[] = [];
      for (const input of bills) {
        try {
          results.push(await recordOne(sellerOrgId, device, input, items, placeOfSupply, actor));
        } catch (error) {
          if (!(error instanceof AppError) || error.status >= 500) throw error;
          results.push({
            clientId: input.clientId,
            number: input.number,
            outcome: 'refused',
            code: error.code,
            message: error.message,
          });
        }
      }
      await db
        .update(posDevices)
        .set({ lastSyncedAt: clock.now() })
        .where(eq(posDevices.id, device.id));
      // offers.md §3.1: the counter's run, as Seller Hub's integrations pages show it.
      const refused = results.find((r) => r.outcome === 'refused');
      await ports.syncs.record(
        sellerOrgId,
        refused && refused.outcome === 'refused' ? { code: refused.code } : null,
      );
      return { results, ...(await devices.get(sellerOrgId, device.id)) };
    },

    get: (sellerOrgId: string, billId: string) => store.bill(sellerOrgId, billId),

    /** A day's bills (IST) or one by number, newest first, at most 500. */
    async list(
      sellerOrgId: string,
      query: { date?: string; locationId?: string; number?: string },
    ) {
      const where = [eq(posBills.sellerOrgId, sellerOrgId)];
      if (query.number) where.push(eq(posBills.number, query.number));
      if (query.locationId) where.push(eq(posBills.locationId, query.locationId));
      if (query.date) {
        const from = istStart(query.date);
        where.push(
          gte(posBills.billedAt, from),
          lt(posBills.billedAt, new Date(from.getTime() + DAY_MS)),
        );
      }
      return db
        .select()
        .from(posBills)
        .where(and(...where))
        .orderBy(desc(posBills.billedAt), desc(posBills.seq))
        .limit(LISTED);
    },

    /** The credit book: open credit bills, oldest first (§4). */
    credit: (sellerOrgId: string) =>
      db
        .select()
        .from(posBills)
        .where(and(eq(posBills.sellerOrgId, sellerOrgId), eq(posBills.creditStatus, 'open')))
        .orderBy(asc(posBills.billedAt), asc(posBills.number))
        .limit(LISTED),

    /** §3: the customer paid what was on the book. */
    async settleCredit(
      sellerOrgId: string,
      billId: string,
      input: { method: SettleMethod; reference?: string | null | undefined },
      actor: Actor,
    ): Promise<PosBill> {
      return db.transaction(async (tx) => {
        const bill = await store.lockBill(tx, sellerOrgId, billId);
        BILL_CREDIT.assert(bill.creditStatus, 'settled');
        const now = clock.now();
        const [row] = await tx
          .update(posBills)
          .set({
            creditStatus: 'settled',
            creditOutstandingPaise: 0n,
            creditSettledAt: now,
            creditSettledBy: actor.id,
            creditSettledMethod: input.method,
            creditSettledReference: input.reference?.trim() || null,
            creditSettledPaise: bill.creditOutstandingPaise,
            updatedAt: now,
          })
          .where(eq(posBills.id, bill.id))
          .returning();
        await store.audit(
          tx,
          actor,
          'pos.bill.credit_settled',
          { type: 'pos_bill', id: bill.id },
          {
            method: input.method,
            amountPaise: str(bill.creditOutstandingPaise),
          },
        );
        return row!;
      });
    },

    /** P8: a return at the counter against a credit note; a retry with its id is the same return. */
    async returnGoods(
      sellerOrgId: string,
      billId: string,
      input: ReturnInput,
      actor: Actor,
    ): Promise<{ bill: PosBill; return: PosReturn }> {
      const reason = input.reason.trim();
      if (reason.length < 3 || reason.length > 200) {
        throw new AppError('RETURN_INVALID', 422, 'Say why in 3 to 200 characters.');
      }
      try {
        return await db.transaction(async (tx) => {
          const bill = await store.lockBill(tx, sellerOrgId, billId);
          const earlier = await returnsOf([bill.id], tx);
          const same = earlier.find((r) => r.clientId === input.clientId);
          if (same) return { bill, return: same };
          const sold = bill.lines.map((l) => ({
            lineNo: l.lineNo,
            quantity: l.quantity,
            unitPricePaise: BigInt(l.unitPricePaise),
            gstRateBps: l.gstRateBps,
            taxablePaise: BigInt(l.taxablePaise),
            cgstPaise: BigInt(l.cgstPaise),
            sgstPaise: BigInt(l.sgstPaise),
            totalPaise: BigInt(l.totalPaise),
          }));
          const before = earlier.flatMap((r) =>
            r.lines.map((l) => ({
              lineNo: l.lineNo,
              quantity: l.quantity,
              taxablePaise: BigInt(l.taxablePaise),
              cgstPaise: BigInt(l.cgstPaise),
              sgstPaise: BigInt(l.sgstPaise),
              totalPaise: BigInt(l.totalPaise),
            })),
          );
          const priced = priceReturn(sold, before, input.lines);
          const total = priced.reduce((acc, l) => acc + l.totalPaise, 0n);
          if (total < 1n) throw new AppError('RETURN_INVALID', 422, 'Nothing is left to credit.');
          if (
            input.refundMethod === 'credit' &&
            (bill.creditStatus !== 'open' || total > bill.creditOutstandingPaise)
          ) {
            throw new AppError('RETURN_INVALID', 422, 'Only what is on the book can come off it.');
          }
          // Money back never beyond money in: the bill less what is still owed and what every
          // earlier return gave back (a credit return took its part off what was owed).
          const refunded = earlier.reduce((acc, r) => acc + BigInt(r.totalPaise), 0n);
          const paid = BigInt(bill.totalPaise) - BigInt(bill.creditOutstandingPaise) - refunded;
          if (input.refundMethod !== 'credit' && total > paid) {
            throw new AppError(
              'RETURN_INVALID',
              422,
              'Only what was paid can be paid back; take the rest off the credit book.',
            );
          }
          const prefix = parseBillNumber(bill.number)!.prefix;
          const fy = financialYear(clock.now());
          const { first: seq } = await store.take(
            tx,
            { sellerOrgId, financialYear: fy, prefix, kind: 'credit_note' },
            1,
          );
          const returnId = newId('pbr');
          const restock = new Map(input.lines.map((l) => [l.lineNo, l.restock]));
          const lines = priced.map((l) => ({
            lineNo: l.lineNo,
            quantity: l.quantity,
            taxablePaise: str(l.taxablePaise),
            cgstPaise: str(l.cgstPaise),
            sgstPaise: str(l.sgstPaise),
            totalPaise: str(l.totalPaise),
            restock: restock.get(l.lineNo) ?? false,
          }));
          const byOffer = [...lines]
            .filter((l) => l.restock)
            .map((l) => ({ ...l, offerId: bill.lines.find((b) => b.lineNo === l.lineNo)!.offerId }))
            .sort((a, b) => a.offerId.localeCompare(b.offerId) || a.lineNo - b.lineNo);
          for (const l of byOffer) {
            await ports.stock.restock(
              tx,
              { offerId: l.offerId, quantity: l.quantity, ref: `${returnId}:${l.lineNo}` },
              actor,
            );
          }
          const sum = (key: 'taxablePaise' | 'cgstPaise' | 'sgstPaise') =>
            priced.reduce((acc, l) => acc + l[key], 0n);
          const [row] = await tx
            .insert(posReturns)
            .values({
              id: returnId,
              sellerOrgId,
              billId: bill.id,
              number: creditNoteNumber(prefix, fy, seq),
              financialYear: fy,
              prefix,
              seq,
              clientId: input.clientId,
              lines,
              taxablePaise: sum('taxablePaise'),
              cgstPaise: sum('cgstPaise'),
              sgstPaise: sum('sgstPaise'),
              totalPaise: total,
              refundMethod: input.refundMethod,
              reason,
              createdBy: actor.id,
              createdAt: clock.now(),
            })
            .returning();
          const status = returnStatusAfter(bill.lines, [...before, ...priced]);
          BILL_RETURN.assert(bill.returnStatus, status);
          const outstanding =
            input.refundMethod === 'credit'
              ? bill.creditOutstandingPaise - total
              : bill.creditOutstandingPaise;
          const creditStatus =
            bill.creditStatus === 'open' && outstanding === 0n ? 'settled' : bill.creditStatus;
          if (creditStatus !== bill.creditStatus)
            BILL_CREDIT.assert(bill.creditStatus, creditStatus);
          const [updated] = await tx
            .update(posBills)
            .set({
              returnStatus: status,
              creditOutstandingPaise: outstanding,
              creditStatus,
              ...(creditStatus === 'settled' && bill.creditStatus === 'open'
                ? {
                    creditSettledAt: clock.now(),
                    creditSettledBy: actor.id,
                    creditSettledMethod: null,
                    creditSettledPaise: 0n,
                  }
                : {}),
              updatedAt: clock.now(),
            })
            .where(eq(posBills.id, bill.id))
            .returning();
          await store.audit(
            tx,
            actor,
            'pos.bill.returned',
            { type: 'pos_bill', id: bill.id },
            {
              returnId,
              creditNote: row!.number,
              totalPaise: str(total),
              refundMethod: input.refundMethod,
              returnStatus: status,
            },
          );
          return { bill: updated!, return: row! };
        });
      } catch (error) {
        // The same return sent twice at once: the first stands.
        if (!isUniqueViolation(error)) throw error;
        const bill = await store.bill(sellerOrgId, billId);
        const same = (await returnsOf([bill.id])).find((r) => r.clientId === input.clientId);
        if (!same) throw error;
        return { bill, return: same };
      }
    },
  };
}

export type PosBills = ReturnType<typeof createPosBills>;
