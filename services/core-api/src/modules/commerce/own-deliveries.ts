// A supplier's own delivery (docs/design/own-delivery.md, FG-14): the buyer's delivery code for the
// whole order or each part, entered by the driver or the seller at the handover (D1–D5), and a
// delivery challan for each part, numbered per seller and financial year and printed from the
// `challan.delivery` document kind (C1–C4). An e-way bill per part is not made here: it waits for
// the CA (goods-receiving.md §8 item 5).
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import type { TemplateItem } from '@platform/templating/documents';
import { renderWithFallback } from '@platform/templating/documents';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { challanVariables, DELIVERY_CHALLAN_DOCUMENT } from './challan-document';
import { challanLines, challanNumber, financialYearOf } from './challan-rules';
import {
  codeNeeded,
  DELIVERY_CODE_MAX_ATTEMPTS,
  deliveryCode,
  deliveryCodeMatches,
  deliveryCodeState,
  deliveryCodeView,
  mayRenew,
  type DeliveryCodePolicy,
} from './delivery-code-rules';
import { CHALLAN_PREFIX, DELIVERY_CODE_POLICY } from './own-delivery-settings';
import { siteAddressOf, type CommercePorts } from './ports';
import type { OrderLine } from './rules';
import { commerceCheckouts } from './schema-marketplace';
import {
  commerceDeliveryChallans,
  commerceDeliveryCodes,
  type DeliveryChallan,
  type DeliveryCode,
} from './schema-own-delivery';
import { commerceOrderDispatches, type OrderDispatch } from './schema-receiving';
import type { MaterialsOrder } from './schema';
import type { Actor, OrderStore } from './store';

const refusal = (code: string, status: number, message: string, details?: object) =>
  new AppError(code, status, message, details as Record<string, unknown> | undefined);
const notOwn = () =>
  refusal('PLATFORM_DELIVERY', 409, 'Only a supplier’s own delivery has a delivery code.');
const notFound = () => refusal('NOT_FOUND', 404, 'No such delivery.');
const locked = () =>
  refusal('DELIVERY_CODE_LOCKED', 409, 'Too many wrong codes: the buyer asks for a new one.');

/** One delivery the buyer gives a code for: the whole order, or one part. */
export interface DeliveryTarget {
  targetId: string;
  dispatchId: string | null;
  seq: number | null;
  /** A part already delivered (its proof recorded). */
  delivered?: boolean | undefined;
}

export type ChallanTemplate = (
  kind: string,
  where: { state: string | null; language: string },
  at: Date,
) => TemplateItem<unknown> | null;

export function createOwnDeliveries(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  ports: Pick<
    CommercePorts,
    'seller' | 'project' | 'addresses' | 'orgAddresses' | 'checkoutSiteOwner'
  >;
  /** core-api's hash key (base64), as the store pickup's codes (pickup-rules.ts). */
  key: string | undefined;
  template?: ChallanTemplate | undefined;
}) {
  const { db, clock, settings, store } = deps;
  const c = commerceDeliveryCodes;

  function keyOf(): string {
    if (!deps.key)
      throw refusal('DELIVERY_CODES_UNAVAILABLE', 503, 'Delivery codes are unavailable.');
    return deps.key;
  }

  const ownDelivery = (order: MaterialsOrder) => {
    if (order.kind !== 'marketplace' || order.deliveryMode !== 'seller') throw notOwn();
    return order;
  };

  async function checkoutOf(order: MaterialsOrder) {
    if (!order.checkoutId) return null;
    const [row] = await db
      .select()
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, order.checkoutId));
    return row ?? null;
  }

  /** D4: the buying business's policy, else the default. */
  async function policyOf(order: MaterialsOrder): Promise<DeliveryCodePolicy> {
    const checkout = await checkoutOf(order);
    const scope = checkout?.buyerOrgId ? `party:${checkout.buyerOrgId}` : undefined;
    return settings.at(DELIVERY_CODE_POLICY, clock.now(), scope);
  }

  const partsOf = (orderId: string, exec: Db | Tx = db) =>
    exec
      .select()
      .from(commerceOrderDispatches)
      .where(eq(commerceOrderDispatches.orderId, orderId))
      .orderBy(asc(commerceOrderDispatches.seq));

  /** D1: the deliveries still to hand over: each part on the road, else the whole order. */
  async function pendingOf(order: MaterialsOrder): Promise<DeliveryTarget[]> {
    if (order.status !== 'dispatched') return [];
    const parts = (await partsOf(order.id)).filter((p) => p.kind === 'shipment');
    if (parts.length === 0) return [{ targetId: order.id, dispatchId: null, seq: null }];
    return parts
      .filter((p) => !p.deliveredAt)
      .map((p) => ({ targetId: p.id, dispatchId: p.id, seq: p.seq }));
  }

  /** A delivery's code row, made with its first issue when first needed. */
  async function rowOf(
    tx: Tx,
    order: MaterialsOrder,
    target: DeliveryTarget,
  ): Promise<DeliveryCode> {
    const now = clock.now();
    await tx
      .insert(c)
      .values({
        targetId: target.targetId,
        orderId: order.id,
        dispatchId: target.dispatchId,
        issue: 1,
        attempts: 0,
        confirmedAt: null,
        confirmedBy: null,
        createdAt: now,
        updatedAt: now,
        version: 1,
      })
      .onConflictDoNothing();
    const [row] = await tx.select().from(c).where(eq(c.targetId, target.targetId)).for('update');
    return row!;
  }

  /** The target named, of this order and still to hand over (a part of it, or the whole). */
  async function targetOf(order: MaterialsOrder, targetId: string): Promise<DeliveryTarget> {
    if (targetId === order.id) {
      const parts = (await partsOf(order.id)).filter((p) => p.kind === 'shipment');
      if (parts.length > 0) throw notFound();
      return { targetId, dispatchId: null, seq: null };
    }
    const [part] = (await partsOf(order.id)).filter(
      (p) => p.id === targetId && p.kind === 'shipment',
    );
    if (!part) throw notFound();
    return { targetId, dispatchId: part.id, seq: part.seq, delivered: part.deliveredAt !== null };
  }

  return {
    policyOf,

    /**
     * D1, D5: the buyer's codes, one per delivery still to hand over, shown on their order. A
     * locked code shows no digits: the buyer asks a new one. The route has checked the buyer.
     */
    async forBuyer(order: MaterialsOrder) {
      if (order.kind !== 'marketplace' || order.deliveryMode !== 'seller') {
        return { policy: 'off' as DeliveryCodePolicy, codes: [] };
      }
      const policy = await policyOf(order);
      if (policy === 'off') return { policy, codes: [] };
      const key = keyOf();
      const targets = await pendingOf(order);
      const codes = await db.transaction(async (tx) => {
        const out = [];
        for (const target of targets) {
          const row = await rowOf(tx, order, target);
          const view = deliveryCodeView(row);
          out.push({
            targetId: target.targetId,
            seq: target.seq,
            code: view.state === 'active' ? deliveryCode(key, row.targetId, row.issue) : null,
            ...view,
          });
        }
        return out;
      });
      return { policy, codes };
    },

    /** D3: a new code for a delivery whose code is locked or was not received; five at most. */
    async renew(order: MaterialsOrder, targetId: string, actor: Actor) {
      ownDelivery(order);
      keyOf();
      if (order.status !== 'dispatched') throw notFound();
      const target = await targetOf(order, targetId);
      if (target.delivered) throw notFound();
      return db.transaction(async (tx) => {
        await store.lock(tx, order.id);
        const row = await rowOf(tx, order, target);
        if (!mayRenew(row)) {
          throw refusal(
            'DELIVERY_CODE_LIMIT',
            409,
            'This delivery has had all its codes: ask the seller or support.',
          );
        }
        const [next] = await tx
          .update(c)
          .set({
            issue: row.issue + 1,
            attempts: 0,
            updatedAt: clock.now(),
            version: row.version + 1,
          })
          .where(eq(c.targetId, row.targetId))
          .returning();
        await store.audit(
          tx,
          actor,
          'commerce.seller_order.delivery_code_issued',
          { type: 'materials_order', id: order.id },
          {
            targetId: row.targetId,
            issue: next!.issue,
          },
        );
        return deliveryCodeView(next!);
      });
    },

    /** The seller's view of each pending delivery's code: its state, never the code. */
    async forSeller(order: MaterialsOrder) {
      const policy = order.deliveryMode === 'seller' ? await policyOf(order) : 'off';
      const targets = policy === 'off' ? [] : await pendingOf(order);
      const rows = targets.length ? await db.select().from(c).where(eq(c.orderId, order.id)) : [];
      return {
        policy,
        codes: targets.map((t) => ({
          targetId: t.targetId,
          seq: t.seq,
          ...deliveryCodeView(rows.find((r) => r.targetId === t.targetId) ?? null),
        })),
      };
    },

    /**
     * D2–D4, before a delivery or a part is recorded: the code the driver or seller entered,
     * checked as the buyer's policy asks. A wrong code is counted in a transaction that commits
     * before the refusal; a right one is confirmed once (the same code again is a replay).
     * Answers whether the delivery is proved by the code.
     */
    async verify(order: MaterialsOrder, targetId: string, code: string | undefined, actor: Actor) {
      ownDelivery(order);
      // A delivery recorded already, or an order not on the road, is the step's to answer: a
      // replay returns it as it is, anything else is refused there.
      if (order.status !== 'dispatched') return false;
      // An order sent in parts is not delivered whole: the step refuses it (DISPATCHED_IN_PARTS).
      if (targetId === order.id && (await partsOf(order.id)).some((p) => p.kind === 'shipment')) {
        return false;
      }
      const target = await targetOf(order, targetId);
      if (target.delivered) return false;
      const need = codeNeeded(await policyOf(order), code !== undefined);
      if (need === 'skip') return false;
      if (need === 'missing') {
        throw refusal(
          'DELIVERY_CODE_REQUIRED',
          422,
          'Ask the buyer’s site for their delivery code and enter it.',
        );
      }
      const key = keyOf();
      const outcome = await db.transaction(
        async (tx): Promise<{ refuse: AppError } | { ok: true }> => {
          const current = await store.lock(tx, order.id);
          const row = await rowOf(tx, current, target);
          const matches = deliveryCodeMatches(key, row, code!);
          if (row.confirmedAt) {
            return matches
              ? { ok: true }
              : {
                  refuse: refusal('DELIVERY_CODE_INVALID', 422, 'That is not the buyer’s code.', {
                    attemptsLeft: 0,
                  }),
                };
          }
          if (deliveryCodeState(row) === 'locked') return { refuse: locked() };
          const aggregate = { type: 'materials_order', id: order.id };
          if (!matches) {
            const attempts = row.attempts + 1;
            await tx
              .update(c)
              .set({ attempts, updatedAt: clock.now(), version: row.version + 1 })
              .where(eq(c.targetId, row.targetId));
            await store.audit(tx, actor, 'commerce.seller_order.delivery_code_refused', aggregate, {
              targetId: row.targetId,
              issue: row.issue,
              attempt: attempts,
              locked: attempts >= DELIVERY_CODE_MAX_ATTEMPTS,
            });
            return {
              refuse:
                attempts >= DELIVERY_CODE_MAX_ATTEMPTS
                  ? locked()
                  : refusal('DELIVERY_CODE_INVALID', 422, 'That is not the buyer’s code.', {
                      attemptsLeft: DELIVERY_CODE_MAX_ATTEMPTS - attempts,
                    }),
            };
          }
          await tx
            .update(c)
            .set({
              confirmedAt: clock.now(),
              confirmedBy: actor.id,
              updatedAt: clock.now(),
              version: row.version + 1,
            })
            .where(eq(c.targetId, row.targetId));
          await store.audit(tx, actor, 'commerce.seller_order.delivery_code_confirmed', aggregate, {
            targetId: row.targetId,
            issue: row.issue,
          });
          return { ok: true };
        },
      );
      // The refusal after the commit, so a wrong attempt is counted.
      if ('refuse' in outcome) throw outcome.refuse;
      return true;
    },

    /**
     * C1–C4: a part's delivery challan, issued on its first print with the next serial of the
     * seller's financial year (under the seller's lock for that year), then the same number always;
     * rendered with the company's template in force, else the shipped one.
     */
    async challan(order: MaterialsOrder, dispatchId: string, actor: Actor) {
      ownDelivery(order);
      const [part] = (await partsOf(order.id)).filter(
        (p) => p.id === dispatchId && p.kind === 'shipment',
      );
      if (!part) throw notFound();
      const issued = await issueChallan(order, part, actor);
      const facts = await factsOf(order, part, issued);
      const template = deps.template?.(
        DELIVERY_CHALLAN_DOCUMENT.kind,
        { state: order.siteStateCode, language: 'en' },
        clock.now(),
      );
      const document = renderWithFallback(DELIVERY_CHALLAN_DOCUMENT, template ?? null, {
        ...challanVariables(facts),
      });
      return { number: issued.number, issuedAt: issued.issuedAt, html: document.html };
    },
  };

  async function issueChallan(
    order: MaterialsOrder,
    part: OrderDispatch,
    actor: Actor,
  ): Promise<DeliveryChallan> {
    const d = commerceDeliveryChallans;
    const [existing] = await db.select().from(d).where(eq(d.dispatchId, part.id));
    if (existing) return existing;
    const issuedAt = clock.now();
    const year = financialYearOf(istDate(issuedAt));
    const prefix = settings.at(CHALLAN_PREFIX, issuedAt, `party:${order.sellerOrgId}`);
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`commerce.challan:${order.sellerOrgId}:${year}`}))`,
      );
      const [raced] = await tx.select().from(d).where(eq(d.dispatchId, part.id));
      if (raced) return raced;
      const [last] = await tx
        .select({ serial: sql<number>`coalesce(max(${d.serial}), 0)` })
        .from(d)
        .where(and(eq(d.sellerOrgId, order.sellerOrgId), eq(d.financialYear, year)));
      const serial = Number(last?.serial ?? 0) + 1;
      const number = challanNumber(prefix, year, serial);
      if (!number) {
        throw refusal('CHALLAN_NUMBER_INVALID', 409, 'The challan number prefix is not valid.');
      }
      const [row] = await tx
        .insert(d)
        .values({
          id: newId('dch'),
          orderId: order.id,
          dispatchId: part.id,
          sellerOrgId: order.sellerOrgId,
          financialYear: year,
          serial,
          number,
          issuedAt,
          issuedBy: actor.id,
        })
        .returning();
      await store.audit(
        tx,
        actor,
        'commerce.seller_order.challan_issued',
        { type: 'materials_order', id: order.id },
        {
          dispatchId: part.id,
          number,
        },
      );
      return row!;
    });
  }

  /** The challan's facts: the seller as Network keeps it, the buyer and site as the order has them. */
  async function factsOf(order: MaterialsOrder, part: OrderDispatch, issued: DeliveryChallan) {
    const [seller, checkout] = await Promise.all([
      deps.ports.seller(order.sellerOrgId),
      checkoutOf(order),
    ]);
    const site = checkout
      ? await siteAddressOf(deps.ports, order, checkout).catch(() => undefined)
      : undefined;
    const siteLine = site
      ? [site.line1, site.line2, site.landmark, `${site.city} ${site.pincode}`]
          .filter(Boolean)
          .join(', ')
      : null;
    const buyer = checkout?.buyer ?? null;
    return {
      number: issued.number,
      date: istDate(issued.issuedAt),
      orderId: order.id,
      invoiceNumber: order.invoiceNumber,
      partSeq: part.seq,
      consignor: {
        name: seller?.legalName ?? 'The seller',
        gstin: seller?.gstin ?? null,
        address: seller?.registeredAddress ?? null,
      },
      consignee: {
        name: buyer?.legalName ?? checkout?.delivery.contactName ?? 'The buyer',
        address: siteLine,
        gstin: buyer?.gstin ?? null,
      },
      placeOfSupply: order.siteStateCode,
      vehicleNumber: part.vehicleNumber,
      ewayBillNumber: part.ewayBillNumber,
      lines: challanLines(order.lines as OrderLine[], part.lines),
    };
  }
}

export type OwnDeliveries = ReturnType<typeof createOwnDeliveries>;
