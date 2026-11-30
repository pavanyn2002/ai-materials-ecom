// Call-off orders against a rate agreement (docs/design/rate-agreements.md A5 to A8; plan
// TD-27): a member who prepares the business's purchases drafts one for a site at the version in
// force (the agreed rate, the agreed minimums); one who places it opens an ordinary checkout at
// those rates (`unitPricePaise`, as an RFQ's accepted bid, rfqs.md R5), which the business's
// approval policy checks (purchasing.md P12), whose stock is held and whose freight and promise are
// quoted now, and whose paid orders get their purchase orders (P15). The agreed quantities and
// value are used under the agreement's row lock, so two call-offs never take the same units; a
// lapse frees them, a cancelled order gives its lines back once (call-off-hooks.ts). An agreement
// reserves neither stock nor credit, and its price is used only by its business while in force.
import type { IdempotencyTx } from '@platform/db-kit';
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { BuyBoxService } from './buy-box';
import { callOffTarget, type CallOffCheckoutHooks } from './call-off-hooks';
import type { CheckoutPricing, Site } from './checkout-pricing';
import type { CheckoutRequest, CheckoutSource, PreparedCheckout } from './checkouts';
import type { CommercePorts, TradePricing } from './ports';
import type { PriceList } from './price-list';
import type { ProcurementContexts } from './procurement-contexts';
import type { Placement } from './purchase-approval-rules';
import type { PurchaseApprovals } from './purchase-approvals';
import {
  agreedUnitPaise,
  agreementStanding,
  lineKeyOf,
  CALL_OFF_USING,
  callOffProblems,
  capacityProblem,
  usedOf,
  type CallOffAsk,
  type CallOffLine,
  type RateTerms,
} from './rate-agreement-rules';
import { CALL_OFF_DRAFTS, RATE_AGREEMENTS_ENABLED } from './rate-agreement-settings';
import { commercePriceItems, onSale, type MaterialsOrder } from './schema';
import type { Checkout } from './schema-marketplace';
import {
  commerceCallOffs,
  commerceRateAgreements,
  commerceRateAgreementVersions,
  type CallOff,
  type RateAgreement,
} from './schema-rate-agreements';
import { rateMrpCheck } from './rate-agreement-mrp';
import { rateAgreementsOff } from './supplier-links';
import type { Actor, OrderStore } from './store';

const c = commerceCallOffs;
const a = commerceRateAgreements;
const v = commerceRateAgreementVersions;
const versionWhere = (agreementId: string, version: number) =>
  and(eq(v.agreementId, agreementId), eq(v.version, version));
const LIST_LIMIT = 200;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const notFound = () => new AppError('NOT_FOUND', 404, 'No such call-off.');
const notDraft = () =>
  new AppError('CALL_OFF_NOT_DRAFT', 409, 'This call-off is placed or cancelled already.');

export interface NewCallOff {
  contextId: string;
  lines: CallOffAsk[];
  wantedBy?: string | undefined;
  note?: string | undefined;
}

/** What call-offs ask of checkouts: open one at the agreed rates, and commit it. */
export interface CallOffCheckouts {
  prepareFrom(source: CheckoutSource, actor: Actor): Promise<PreparedCheckout>;
  commit(
    tx: IdempotencyTx,
    prepared: PreparedCheckout,
    actor: Actor,
  ): Promise<{ checkout: Checkout; orders: MaterialsOrder[] }>;
}

/** A call-off's checkout, opened before its transaction, and the call-off as it was read. */
export interface PreparedCallOff {
  callOffId: string;
  version: number;
  checkout: PreparedCheckout;
}

/** A6: an agreement that may price a call-off today, with its version in force. */
function assertOpen(agreement: RateAgreement, terms: RateTerms | null, today: string): RateTerms {
  const standing = agreementStanding(agreement.status, terms, today);
  if (standing === 'expired' || standing === 'not_yet') {
    throw new AppError(
      'AGREEMENT_EXPIRED',
      409,
      'This agreement is not in force today; agree a new version with the supplier.',
      { standing },
    );
  }
  if (standing !== 'active' || terms === null) {
    throw new AppError(
      'AGREEMENT_NOT_OPEN',
      409,
      'This agreement is not in force: it ended, or the supplier has not confirmed it.',
      { standing },
    );
  }
  return terms;
}

export function createCallOffs(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: CommercePorts;
  store: Pick<OrderStore, 'audit'>;
  hooks: Pick<CallOffCheckoutHooks, 'lockCallOff' | 'moveCallOff'>;
  contexts: Pick<ProcurementContexts, 'siteOf'>;
  pricing: Pick<CheckoutPricing, 'siteAt'>;
  trade: TradePricing;
  priceList: Pick<PriceList, 'sellingSellers'>;
  checkouts: CallOffCheckouts;
  approvals: Pick<PurchaseApprovals, 'request' | 'closeFor' | 'lockLive'>;
  buyBox: Pick<BuyBoxService, 'forVariant'>;
}) {
  const { db, clock, settings, ports, hooks } = deps;
  const aboveMrp = rateMrpCheck(deps);
  const today = () => istDate(clock.now());
  const enabled = () => {
    if (!settings.at(RATE_AGREEMENTS_ENABLED)) throw rateAgreementsOff();
  };

  /** A version's terms, read with the caller's connection or transaction. */
  async function termsAt(agreementId: string, version: number | null) {
    if (version === null) return null;
    const [row] = await db
      .select({ terms: v.terms })
      .from(v)
      .where(versionWhere(agreementId, version));
    return row?.terms ?? null;
  }
  async function termsIn(tx: Tx, agreementId: string, version: number | null) {
    if (version === null) return null;
    const [row] = await tx
      .select({ terms: v.terms })
      .from(v)
      .where(versionWhere(agreementId, version));
    return row?.terms ?? null;
  }

  async function agreementOf(orgId: string, agreementId: string): Promise<RateAgreement> {
    const [row] = await db
      .select()
      .from(a)
      .where(and(eq(a.id, agreementId), eq(a.buyerOrgId, orgId)));
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such agreement.');
    return row;
  }

  async function get(orgId: string, agreementId: string, id: string): Promise<CallOff> {
    const [row] = await db
      .select()
      .from(c)
      .where(and(eq(c.id, id), eq(c.agreementId, agreementId), eq(c.buyerOrgId, orgId)));
    if (!row) throw notFound();
    return row;
  }

  /** The site a call-off goes to: the business's open site with its address (P6). */
  async function siteOf(orgId: string, contextId: string): Promise<Site> {
    const { address } = await deps.contexts.siteOf(orgId, contextId);
    return deps.pricing.siteAt(address);
  }

  /** A5: each line at the agreed rate, on the supplier's own offer on sale now. */
  async function priced(
    agreement: RateAgreement,
    terms: RateTerms,
    asked: readonly CallOffAsk[],
  ): Promise<CallOffLine[]> {
    const offerOf = (ask: CallOffAsk) => {
      const line = terms.lines.find((l) => l.lineNo === ask.lineNo)!;
      return line.kind === 'offer' ? line.offerId : ask.offerId!;
    };
    const ids = [...new Set(asked.map(offerOf))];
    const offers = new Map(
      (await db.select().from(commercePriceItems).where(inArray(commercePriceItems.id, ids))).map(
        (o) => [o.id, o],
      ),
    );
    const variants = new Map(
      (await ports.variants([...new Set([...offers.values()].map((o) => o.variantId))])).map(
        (x) => [x.id, x],
      ),
    );
    const problems: { lineNo: number; problem: string }[] = [];
    const lines: CallOffLine[] = [];
    const taken = new Set<string>();
    for (const ask of asked) {
      const line = terms.lines.find((l) => l.lineNo === ask.lineNo)!;
      const offer = offers.get(offerOf(ask));
      const variant = offer ? variants.get(offer.variantId) : undefined;
      const theirs =
        offer?.sellerOrgId === agreement.sellerOrgId &&
        variant !== undefined &&
        (line.kind === 'offer'
          ? offer.variantId === line.variantId
          : variant.categoryPath.includes(line.categoryId));
      if (!offer || !variant || !theirs) {
        problems.push({ lineNo: ask.lineNo, problem: 'offer_mismatch' });
        continue;
      }
      if (!onSale(offer) || !variant.sellable) {
        problems.push({ lineNo: ask.lineNo, problem: 'offer_unavailable' });
        continue;
      }
      // One offer once a call-off: an offer line and a category line covering it, or a parent
      // and a child category, would count its units twice and price it twice.
      if (taken.has(offer.id)) {
        problems.push({ lineNo: ask.lineNo, problem: 'offer_twice' });
        continue;
      }
      taken.add(offer.id);
      const unit = agreedUnitPaise(line, offer.pricePaise);
      lines.push({
        lineNo: ask.lineNo,
        key: lineKeyOf(line),
        offerId: offer.id,
        variantId: offer.variantId,
        sellerOrgId: offer.sellerOrgId,
        quantity: ask.quantity,
        unitPricePaise: String(unit),
        amountPaise: String(unit * BigInt(ask.quantity)),
        orderId: null,
        released: false,
      });
    }
    // Review M3: the agreed price with GST and levies, never above the offer's MRP now.
    const above = await aboveMrp(
      lines.map((l) => ({ offerId: l.offerId, unitPaise: BigInt(l.unitPricePaise) })),
    );
    for (const l of lines) {
      if (above.has(l.offerId)) problems.push({ lineNo: l.lineNo, problem: 'above_mrp' });
    }
    if (problems.length > 0) {
      throw new AppError('CALL_OFF_INVALID', 422, 'Some lines cannot be called off.', {
        problems,
      });
    }
    return lines;
  }

  /**
   * Review M2: a category line's price is the offer's price then, less the discount: read again
   * when placing, and a draft priced otherwise is drafted again (409 `CALL_OFF_PRICE_CHANGED`),
   * so neither the buyer nor an approval of the old amount passes a changed price.
   */
  const priceChanged = () =>
    new AppError(
      'CALL_OFF_PRICE_CHANGED',
      409,
      'The supplier’s price for a category line changed since this call-off was drafted; draft it again.',
    );
  function assertSamePrices(was: readonly CallOffLine[], now: readonly CallOffLine[]) {
    const nowOf = new Map(now.map((l) => [l.lineNo, l.unitPricePaise]));
    if (was.some((l) => nowOf.get(l.lineNo) !== l.unitPricePaise)) throw priceChanged();
  }

  /** The agreement's live call-offs, read under its lock when placing (A7). */
  async function useOf(tx: Tx, agreementId: string) {
    const rows = await tx
      .select({ status: c.status, lines: c.lines })
      .from(c)
      .where(and(eq(c.agreementId, agreementId), inArray(c.status, [...CALL_OFF_USING])));
    return usedOf(rows);
  }

  const capacityError = (problem: { lineNo: number | null; problem: string }) =>
    new AppError(
      'AGREEMENT_CAPACITY',
      409,
      problem.problem === 'below_minimum_order'
        ? 'This call-off comes to less than the agreement’s minimum order.'
        : 'This call-off is more than is left of what was agreed.',
      problem,
    );

  const versionChanged = () =>
    new AppError(
      'AGREEMENT_CHANGED',
      409,
      'A newer version of the agreement is in force; draft this call-off again.',
    );

  /**
   * A6: a draft may still be placed (or its approval asked): its agreement in force today at the
   * version that priced it, and (review M2, M3) each line still at that price on its offer on
   * sale, not above its MRP.
   */
  async function assertPlaceable(orgId: string, callOff: CallOff): Promise<RateAgreement> {
    const agreement = await agreementOf(orgId, callOff.agreementId);
    const terms = assertOpen(
      agreement,
      await termsAt(agreement.id, agreement.versionInForce),
      today(),
    );
    if (agreement.versionInForce !== callOff.agreementVersion) throw versionChanged();
    const now = await priced(
      agreement,
      terms,
      callOff.lines.map((l) => ({ lineNo: l.lineNo, quantity: l.quantity, offerId: l.offerId })),
    );
    assertSamePrices(callOff.lines, now);
    return agreement;
  }

  /** Review M2: a category line's agreed price, read again from its offer in this transaction. */
  async function assertCategoryPrices(tx: Tx, terms: RateTerms, lines: readonly CallOffLine[]) {
    const category = lines.filter(
      (l) => terms.lines.find((x) => x.lineNo === l.lineNo)?.kind === 'category',
    );
    if (category.length === 0) return;
    const offers = new Map(
      (
        await tx
          .select({ id: commercePriceItems.id, pricePaise: commercePriceItems.pricePaise })
          .from(commercePriceItems)
          .where(
            inArray(
              commercePriceItems.id,
              category.map((l) => l.offerId),
            ),
          )
      ).map((o) => [o.id, o.pricePaise]),
    );
    for (const l of category) {
      const line = terms.lines.find((x) => x.lineNo === l.lineNo)!;
      const price = offers.get(l.offerId);
      if (price === undefined || String(agreedUnitPaise(line, price)) !== l.unitPricePaise) {
        throw priceChanged();
      }
    }
  }

  /** The agreement read under a share lock: still in force today, at the version seen. */
  async function assertStillOpen(tx: Tx, agreementId: string, version: number | null) {
    const [row] = await tx.select().from(a).where(eq(a.id, agreementId)).for('share');
    assertOpen(row!, await termsIn(tx, agreementId, row!.versionInForce), today());
    if (row!.versionInForce !== version) throw versionChanged();
  }

  /** The placement a call-off makes: what its approval is for (purchasing.md P11). */
  const placementOf = (callOff: CallOff, site: Site): Placement => ({
    contextId: callOff.procurementContextId,
    city: site.city,
    pincode: site.pincode,
    payWith: 'checkout',
    lines: callOff.lines.map((l) => ({
      variantId: l.variantId,
      sellerOrgId: l.sellerOrgId,
      quantity: l.quantity,
      amountPaise: l.amountPaise,
    })),
  });

  return {
    get,

    /** The business's call-offs against one agreement, the latest first. */
    list: (orgId: string, agreementId: string) =>
      db
        .select()
        .from(c)
        .where(and(eq(c.agreementId, agreementId), eq(c.buyerOrgId, orgId)))
        .orderBy(desc(c.createdAt))
        .limit(LIST_LIMIT),

    /**
     * A6: a draft at the version in force: its lines, at the agreed rates, for a site the
     * agreement covers, each at its minimum, fitting what is left (checked again when placed).
     * 409 `AGREEMENT_NOT_OPEN`, `AGREEMENT_EXPIRED`, `AGREEMENT_CAPACITY`, `CALL_OFF_LIMIT`; 422
     * `CALL_OFF_INVALID`.
     */
    async draft(
      orgId: string,
      agreementId: string,
      input: NewCallOff,
      actor: Actor,
    ): Promise<CallOff> {
      enabled();
      const agreement = await agreementOf(orgId, agreementId);
      const terms = assertOpen(
        agreement,
        await termsAt(agreementId, agreement.versionInForce),
        today(),
      );
      if (
        input.wantedBy !== undefined &&
        (!DATE.test(input.wantedBy) || input.wantedBy < today())
      ) {
        throw new AppError('CALL_OFF_INVALID', 422, 'Choose a date wanted from today on.', {
          problems: [{ lineNo: null, problem: 'date_invalid' }],
        });
      }
      const problems = callOffProblems(terms, input.lines, input.contextId);
      if (problems.length > 0) {
        throw new AppError('CALL_OFF_INVALID', 422, 'Some lines cannot be called off.', {
          problems,
        });
      }
      await siteOf(orgId, input.contextId);
      const lines = await priced(agreement, terms, input.lines);
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.cof:${orgId}`}))`);
        // Ended or amended while this was read: an end, a confirm and a placing lock it first.
        await assertStillOpen(tx, agreementId, agreement.versionInForce);
        const problem = capacityProblem(terms, await useOf(tx, agreementId), lines);
        if (problem) throw capacityError(problem);
        const [drafts] = await tx
          .select({ n: count() })
          .from(c)
          .where(and(eq(c.buyerOrgId, orgId), eq(c.status, 'draft')));
        const most = settings.at(CALL_OFF_DRAFTS);
        if ((drafts?.n ?? 0) >= most) {
          throw new AppError(
            'CALL_OFF_LIMIT',
            409,
            `A business keeps at most ${most} call-offs drafted; place or cancel one first.`,
          );
        }
        const now = clock.now();
        const [row] = await tx
          .insert(c)
          .values({
            id: newId('cof'),
            agreementId,
            agreementVersion: agreement.versionInForce!,
            buyerOrgId: orgId,
            sellerOrgId: agreement.sellerOrgId,
            procurementContextId: input.contextId,
            status: 'draft',
            lines,
            amountPaise: lines.reduce((sum, l) => sum + BigInt(l.amountPaise), 0n),
            wantedBy: input.wantedBy ?? null,
            note: input.note?.trim() || null,
            checkoutId: null,
            createdBy: actor.id,
            createdAt: now,
            version: 1,
            updatedAt: now,
          })
          .returning();
        await deps.store.audit(tx, actor, 'commerce.call_off.drafted', callOffTarget(row!.id), {
          agreementId,
          agreementVersion: row!.agreementVersion,
          lines: lines.length,
        });
        return row!;
      });
    },

    /** A6: a draft cancelled; any request for its approval is stale at once (P13). */
    async cancel(orgId: string, agreementId: string, id: string, actor: Actor): Promise<CallOff> {
      await get(orgId, agreementId, id);
      return db.transaction(async (tx) => {
        const row = (await hooks.lockCallOff(tx, id))!;
        if (row.status === 'cancelled') return row;
        if (row.status !== 'draft') throw notDraft();
        await deps.approvals.closeFor(tx, { kind: 'call_off', id }, actor);
        return hooks.moveCallOff(tx, row, 'cancelled', actor);
      });
    },

    /** A2's end: an agreement ended takes its drafts with it, in its transaction. */
    async cancelDraftsOf(tx: Tx, agreementId: string, actor: Actor): Promise<void> {
      const drafts = await tx
        .select()
        .from(c)
        .where(and(eq(c.agreementId, agreementId), eq(c.status, 'draft')))
        .orderBy(asc(c.id))
        .for('update');
      for (const row of drafts) {
        await deps.approvals.closeFor(tx, { kind: 'call_off', id: row.id }, actor);
        await hooks.moveCallOff(tx, row, 'cancelled', actor, {}, { reason: 'agreement_ended' });
      }
    },

    /**
     * Batch 10 review L1: a version confirmed: the requests for approval of drafts priced on an
     * earlier one end (those drafts are drafted again before they are placed).
     */
    async closeSupersededApprovals(
      tx: Tx,
      agreementId: string,
      version: number,
      actor: Actor,
    ): Promise<void> {
      const drafts = await tx
        .select()
        .from(c)
        .where(and(eq(c.agreementId, agreementId), eq(c.status, 'draft')))
        .orderBy(asc(c.id))
        .for('update');
      for (const row of drafts.filter((d) => d.agreementVersion !== version)) {
        await deps.approvals.closeFor(tx, { kind: 'call_off', id: row.id }, actor);
      }
    },

    /**
     * purchasing.md P11: asks for approval of a draft as it would be placed (its site, paid at the
     * checkout, each product's units and agreed amount). The request is the call-off's own.
     */
    async askApproval(
      orgId: string,
      agreementId: string,
      id: string,
      note: string | undefined,
      actor: Actor,
    ) {
      enabled();
      const callOff = await get(orgId, agreementId, id);
      if (callOff.status !== 'draft') throw notDraft();
      await assertPlaceable(orgId, callOff);
      const site = await siteOf(orgId, callOff.procurementContextId);
      return deps.approvals.request(
        orgId,
        {
          subject: { kind: 'call_off', id, revision: null },
          placement: placementOf(callOff, site),
          note,
          within: async (tx) => {
            const row = await hooks.lockCallOff(tx, id);
            if (row?.status !== 'draft' || row.version !== callOff.version) throw notDraft();
          },
        },
        actor,
      );
    },

    /**
     * A6: a draft placed as an ordinary checkout at its agreed rates, before its transaction: the
     * agreement in force at the version that priced it, its supplier able to sell, the business
     * verified; the approval check, the stock held and the freight quoted are the checkout's.
     */
    async preparePlace(
      orgId: string,
      agreementId: string,
      id: string,
      input: Omit<CheckoutRequest, 'addressId' | 'procurementContextId'>,
      actor: Actor,
    ): Promise<PreparedCallOff> {
      enabled();
      const callOff = await get(orgId, agreementId, id);
      if (callOff.status !== 'draft') throw notDraft();
      const agreement = await assertPlaceable(orgId, callOff);
      if ((await deps.priceList.sellingSellers([agreement.sellerOrgId])).size === 0) {
        throw new AppError('SELLER_INELIGIBLE', 409, 'This supplier cannot take orders now.');
      }
      const [buyer] = await deps.trade.buyers([orgId]);
      if (!buyer) {
        throw new AppError(
          'BUYER_NOT_VERIFIED',
          422,
          'This business is not verified for trade buying.',
        );
      }
      const site = await siteOf(orgId, callOff.procurementContextId);
      await ports.takesWork?.(site);
      const checkout = await deps.checkouts.prepareFrom(
        {
          customerId: actor.id,
          wanted: callOff.lines.map((l) => ({
            variantId: l.variantId,
            offerId: l.offerId,
            quantity: l.quantity,
            unitPricePaise: BigInt(l.unitPricePaise),
          })),
          site,
          buyer,
          procurementContextId: callOff.procurementContextId,
          callOffId: callOff.id,
          wantedBy: callOff.wantedBy,
          expectedPayPaise:
            input.expectedPayPaise === undefined ? undefined : BigInt(input.expectedPayPaise),
          delivery: {
            contactName: input.contact.name.trim(),
            contactPhone: input.contact.phone,
            floor: input.floor?.trim() || null,
            note: input.note?.trim() || null,
          },
        },
        actor,
      );
      return { callOffId: id, version: callOff.version, checkout };
    },

    /**
     * A7: under the agreement's row lock, which every placing takes first: the version in force
     * and its days again, what is left of its quantities and value with every live call-off
     * counted, then the checkout and the call-off placing, its lines named by their orders.
     */
    async commitPlace(tx: IdempotencyTx, prepared: PreparedCallOff, actor: Actor) {
      const t = tx as Tx;
      const [drafted] = await t
        .select({ agreementId: c.agreementId })
        .from(c)
        .where(eq(c.id, prepared.callOffId));
      if (!drafted) throw notFound();
      // The agreement's lock first, then the call-off's: every placing takes them in that order.
      const [agreement] = await t
        .select()
        .from(a)
        .where(eq(a.id, drafted.agreementId))
        .for('update');
      const terms = assertOpen(
        agreement!,
        await termsIn(t, agreement!.id, agreement!.versionInForce),
        today(),
      );
      const row = await hooks.lockCallOff(t, prepared.callOffId);
      if (row?.status !== 'draft' || row.version !== prepared.version) throw notDraft();
      if (agreement!.versionInForce !== row.agreementVersion) throw versionChanged();
      // Review M2: each category line again at its offer's price now, under these locks.
      await assertCategoryPrices(t, terms, row.lines);
      const problem = capacityProblem(terms, await useOf(t, agreement!.id), row.lines);
      if (problem) throw capacityError(problem);
      // Batch 10 review M2: its own requests locked before the checkout takes the site's lock.
      const subject = { kind: 'call_off' as const, id: row.id };
      await deps.approvals.lockLive(t, subject);
      const committed = await deps.checkouts.commit(tx, prepared.checkout, actor);
      const orderOf = new Map(
        committed.orders.flatMap((o) => o.lines.map((l) => [l.priceItemId, o.id] as const)),
      );
      await hooks.moveCallOff(
        t,
        row,
        'placing',
        actor,
        {
          checkoutId: committed.checkout.id,
          placedBy: actor.id,
          lines: row.lines.map((l) => ({ ...l, orderId: orderOf.get(l.offerId) ?? null })),
        },
        { checkoutId: committed.checkout.id },
      );
      // A request of its own still in play (placed without it) ends with the placing: it holds
      // nothing of the site's budgets beside the order (purchasing.md B3).
      await deps.approvals.closeFor(t, subject, actor);
      return committed;
    },

    /**
     * The agreement's offer lines beside what the market asks for the same product at the site
     * today (the buy box's best offer of another seller, at its own price before GST): the
     * business's comparison, never shown to anyone else.
     */
    async compare(orgId: string, agreementId: string, contextId: string) {
      const agreement = await agreementOf(orgId, agreementId);
      const terms = await termsAt(agreementId, agreement.versionInForce);
      if (!terms) return [];
      const site = await siteOf(orgId, contextId);
      const out = [];
      for (const line of terms.lines) {
        if (line.kind !== 'offer') continue;
        const box = await deps.buyBox.forVariant({
          variantId: line.variantId,
          city: site.city,
          pincode: site.pincode,
          quantity: line.minQuantity,
        });
        const able = box.winner ? [box.winner, ...box.others] : [];
        const own = able.find((o) => o.offerId === line.offerId);
        const other = able.find((o) => o.sellerOrgId !== agreement.sellerOrgId);
        out.push({
          lineNo: line.lineNo,
          variantId: line.variantId,
          agreedUnitPaise: line.unitPricePaise,
          listUnitPaise: own ? String(own.pricePaise) : null,
          market: other
            ? {
                offerId: other.offerId,
                sellerOrgId: other.sellerOrgId,
                unitPaise: String(other.pricePaise),
              }
            : null,
        });
      }
      return out;
    },
  };
}

export type CallOffs = ReturnType<typeof createCallOffs>;
