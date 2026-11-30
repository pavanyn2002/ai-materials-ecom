// Negotiated rate agreements between a business and its own supplier (docs/design/
// rate-agreements.md A3, A4; plan TD-27): the business proposes terms (fixed prices for the
// supplier's offers, discounts for its categories, minimums, agreed quantities and value, sites,
// validity, payment terms), the supplier confirms or rejects each version, and the version in
// force prices call-offs (call-offs.ts). A version's terms are written once; a new version leaves
// the one in force standing until the supplier confirms it. An agreement is read by the business's
// members and by its supplier only; anyone else is told it does not exist.
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { rateMrpCheck } from './rate-agreement-mrp';
import type { CommercePorts } from './ports';
import type { ProcurementContexts } from './procurement-contexts';
import {
  AGREEMENT_VERSION,
  agreementStanding,
  CALL_OFF_USING,
  RATE_AGREEMENT,
  remainingOf,
  termsProblems,
  usedOf,
  type AgreementStanding,
  type AgreementUse,
  type AgreementVersionStatus,
  type RateLine,
  type RateTerms,
} from './rate-agreement-rules';
import {
  RATE_AGREEMENT_DAYS,
  RATE_AGREEMENT_LINES,
  RATE_AGREEMENT_VERSIONS,
  RATE_AGREEMENTS_ENABLED,
  RATE_AGREEMENTS_LIVE,
} from './rate-agreement-settings';
import { commercePriceItems } from './schema';
import {
  commerceCallOffs,
  commerceRateAgreements,
  commerceRateAgreementVersions,
  commerceSupplierLinks,
  type EndedSide,
  type RateAgreement,
  type RateAgreementVersion,
  type SupplierLink,
} from './schema-rate-agreements';
import { commerceRfqBids, commerceRfqs } from './schema-rfqs';
import { rateAgreementsOff, type SupplierLinks } from './supplier-links';
import type { Actor, OrderStore } from './store';

const a = commerceRateAgreements;
const v = commerceRateAgreementVersions;
const LIST_LIMIT = 200;
const target = (id: string) => ({ type: 'rate_agreement', id });
const notFound = () => new AppError('NOT_FOUND', 404, 'No such agreement.');
const notOpen = () => new AppError('AGREEMENT_NOT_OPEN', 409, 'This agreement has ended.');
const changed = () =>
  new AppError('AGREEMENT_CHANGED', 409, 'The agreement changed since you read it; look again.');

/** A version's terms as proposed: an offer line names its offer; the rest is filled in here. */
export type RateLineInput =
  Omit<Extract<RateLine, { kind: 'offer' }>, 'variantId'> | Extract<RateLine, { kind: 'category' }>;
export type RateTermsInput = Omit<RateTerms, 'lines' | 'sourceBidId'> & {
  lines: RateLineInput[];
  sourceBidId?: string | null | undefined;
};

/** An agreement with its versions, the one in force and what its call-offs use of it. */
export interface AgreementDetail {
  agreement: RateAgreement;
  versions: RateAgreementVersion[];
  inForce: RateAgreementVersion | null;
  standing: AgreementStanding;
  use: AgreementUse;
  remaining: ReturnType<typeof remainingOf> | null;
}

export function createRateAgreements(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: CommercePorts;
  store: Pick<OrderStore, 'audit'>;
  links: Pick<SupplierLinks, 'activeOf'>;
  contexts: Pick<ProcurementContexts, 'list'>;
  /** The agreement's call-off drafts are cancelled when it ends (call-offs.ts). */
  cancelDrafts: (tx: Tx, agreementId: string, actor: Actor) => Promise<void>;
  /** Batch 10 review L1: drafts priced on an earlier version lose their requests for approval. */
  closeSupersededApprovals?:
    ((tx: Tx, agreementId: string, version: number, actor: Actor) => Promise<void>) | undefined;
}) {
  const { db, clock, settings, ports, store } = deps;
  const aboveMrp = rateMrpCheck(deps);
  const today = () => istDate(clock.now());
  const enabled = () => {
    if (!settings.at(RATE_AGREEMENTS_ENABLED)) throw rateAgreementsOff();
  };

  /** A3: the terms as written, each offer the supplier's and each site the business's. */
  async function termsOf(
    orgId: string,
    sellerOrgId: string,
    input: RateTermsInput,
  ): Promise<RateTerms> {
    const problems: string[] = [];
    const offerIds = input.lines.flatMap((l) => (l.kind === 'offer' ? [l.offerId] : []));
    const offers = new Map(
      (offerIds.length === 0
        ? []
        : await db
            .select()
            .from(commercePriceItems)
            .where(inArray(commercePriceItems.id, [...new Set(offerIds)]))
      ).map((o) => [o.id, o]),
    );
    const variants = new Map(
      (await ports.variants([...new Set([...offers.values()].map((o) => o.variantId))])).map(
        (x) => [x.id, x],
      ),
    );
    const lines: RateLine[] = [];
    for (const line of input.lines) {
      if (line.kind === 'category') {
        if ((await ports.categoryPath(line.categoryId)).length === 0) {
          problems.push(`line ${line.lineNo}: no such category`);
        }
        lines.push(line);
        continue;
      }
      const offer = offers.get(line.offerId);
      const variant = offer ? variants.get(offer.variantId) : undefined;
      if (!offer || offer.sellerOrgId !== sellerOrgId || !variant) {
        problems.push(`line ${line.lineNo}: the offer is not this supplier’s`);
        continue;
      }
      lines.push({ ...line, variantId: offer.variantId });
    }
    // As a bid (rfqs.md R3): with GST and levies, never above the MRP the supplier declares.
    for (const line of await mrpProblems(lines)) {
      problems.push(`line ${line}: above the MRP`);
    }
    if (input.contextIds !== null) {
      const own = new Set((await deps.contexts.list(orgId)).map((c) => c.id));
      if (input.contextIds.some((id) => !own.has(id)))
        problems.push('a site is not the business’s');
    }
    const sourceBidId = input.sourceBidId ?? null;
    if (sourceBidId !== null) {
      const [bid] = await db
        .select({ id: commerceRfqBids.id })
        .from(commerceRfqBids)
        .innerJoin(commerceRfqs, eq(commerceRfqs.id, commerceRfqBids.rfqId))
        .where(
          and(
            eq(commerceRfqBids.id, sourceBidId),
            eq(commerceRfqBids.sellerOrgId, sellerOrgId),
            eq(commerceRfqs.buyerOrgId, orgId),
          ),
        );
      if (!bid) problems.push('the quote is not this supplier’s to the business');
    }
    const terms: RateTerms = {
      validFrom: input.validFrom,
      validUntil: input.validUntil,
      contextIds: input.contextIds === null ? null : [...new Set(input.contextIds)].sort(),
      lines: [...lines].sort((x, y) => x.lineNo - y.lineNo),
      valueCeilingPaise: input.valueCeilingPaise,
      minOrderPaise: input.minOrderPaise,
      paymentTerms: input.paymentTerms?.trim() || null,
      note: input.note?.trim() || null,
      sourceBidId,
    };
    problems.push(
      ...termsProblems(terms, {
        today: today(),
        maxLines: settings.at(RATE_AGREEMENT_LINES),
        maxDays: settings.at(RATE_AGREEMENT_DAYS),
      }),
    );
    if (problems.length > 0) {
      throw new AppError('RATE_TERMS_INVALID', 422, 'Some of the terms cannot stand.', {
        problems,
      });
    }
    return terms;
  }

  /** A3, review M3: the offer lines whose agreed price is above their offer's MRP now. */
  async function mrpProblems(lines: readonly RateLine[]): Promise<number[]> {
    const priced = lines.flatMap((l) =>
      l.kind === 'offer' && /^[1-9]\d{0,15}$/.test(l.unitPricePaise)
        ? [{ lineNo: l.lineNo, offerId: l.offerId, unitPaise: BigInt(l.unitPricePaise) }]
        : [],
    );
    const above = await aboveMrp(priced);
    return priced.filter((l) => above.has(l.offerId)).map((l) => l.lineNo);
  }

  async function moveAgreement(
    tx: Tx,
    current: RateAgreement,
    to: RateAgreement['status'],
    actor: Actor,
    set: Partial<RateAgreement> = {},
  ): Promise<RateAgreement> {
    if (to !== current.status) RATE_AGREEMENT.assert(current.status, to);
    const [row] = await tx
      .update(a)
      .set({ ...set, status: to, version: current.version + 1, updatedAt: clock.now() })
      .where(eq(a.id, current.id))
      .returning();
    return row!;
  }

  async function moveVersion(
    tx: Tx,
    agreementId: string,
    version: RateAgreementVersion,
    to: AgreementVersionStatus,
    set: Partial<RateAgreementVersion> = {},
  ): Promise<void> {
    AGREEMENT_VERSION.assert(version.status, to);
    await tx
      .update(v)
      .set({ ...set, status: to })
      .where(and(eq(v.agreementId, agreementId), eq(v.version, version.version)));
  }

  const versionsOf = (tx: Tx, agreementId: string) =>
    tx.select().from(v).where(eq(v.agreementId, agreementId)).orderBy(asc(v.version));

  /** Ends an agreement in this transaction: proposals withdrawn, call-off drafts cancelled. */
  async function endIn(tx: Tx, current: RateAgreement, side: EndedSide, actor: Actor) {
    if (current.status === 'ended') return current;
    const now = clock.now();
    for (const row of await versionsOf(tx, current.id)) {
      if (row.status === 'proposed') await moveVersion(tx, current.id, row, 'withdrawn');
    }
    await deps.cancelDrafts(tx, current.id, actor);
    const ended = await moveAgreement(tx, current, 'ended', actor, {
      endedBy: actor.id,
      endedAt: now,
      endedSide: side,
    });
    await store.audit(tx, actor, 'commerce.rate_agreement.ended', target(current.id), {
      side,
      from: current.status,
    });
    return ended;
  }

  /** Agreements with their versions and what their live call-offs use, read twice for the page. */
  async function detailsOf(agreements: readonly RateAgreement[]): Promise<AgreementDetail[]> {
    const ids = agreements.map((x) => x.id);
    if (ids.length === 0) return [];
    const [versions, callOffs] = await Promise.all([
      db.select().from(v).where(inArray(v.agreementId, ids)).orderBy(asc(v.version)),
      db
        .select({
          agreementId: commerceCallOffs.agreementId,
          status: commerceCallOffs.status,
          lines: commerceCallOffs.lines,
        })
        .from(commerceCallOffs)
        .where(
          and(
            inArray(commerceCallOffs.agreementId, ids),
            inArray(commerceCallOffs.status, [...CALL_OFF_USING]),
          ),
        ),
    ]);
    return agreements.map((agreement) => {
      const own = versions.filter((x) => x.agreementId === agreement.id);
      const inForce = own.find((x) => x.version === agreement.versionInForce) ?? null;
      const use = usedOf(callOffs.filter((x) => x.agreementId === agreement.id));
      return {
        agreement,
        versions: own,
        inForce,
        standing: agreementStanding(agreement.status, inForce?.terms ?? null, today()),
        use,
        remaining: inForce ? remainingOf(inForce.terms, use) : null,
      };
    });
  }
  const detailOf = async (agreement: RateAgreement): Promise<AgreementDetail> =>
    (await detailsOf([agreement]))[0]!;

  /** A1: the link still joined, read under a share lock so an end waits for this change. */
  async function linkActive(tx: Tx, linkId: string): Promise<boolean> {
    const [link] = await tx
      .select({ status: commerceSupplierLinks.status })
      .from(commerceSupplierLinks)
      .where(eq(commerceSupplierLinks.id, linkId))
      .for('share');
    return link?.status === 'active';
  }
  const linkEnded = () =>
    new AppError('SUPPLIER_NOT_ACTIVE', 409, 'The link with this supplier ended.');

  async function lockFor(tx: Tx, where: ReturnType<typeof and>): Promise<RateAgreement> {
    const [row] = await tx.select().from(a).where(where).for('update');
    if (!row) throw notFound();
    return row;
  }

  return {
    detailOf,
    detailsOf,
    endIn,

    /** A3: a new agreement with its first version, proposed to a supplier that joined. */
    async propose(
      orgId: string,
      input: { supplierLinkId: string; name: string; terms: RateTermsInput },
      actor: Actor,
    ): Promise<RateAgreement> {
      enabled();
      const link = await deps.links.activeOf(orgId, input.supplierLinkId);
      const terms = await termsOf(orgId, link.sellerOrgId, input.terms);
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.rag:${orgId}`}))`);
        // A link ending meanwhile takes its agreements with it under its row lock: read it so.
        if (!(await linkActive(tx, link.id))) throw linkEnded();
        const [live] = await tx
          .select({ n: count() })
          .from(a)
          .where(and(eq(a.buyerOrgId, orgId), inArray(a.status, ['proposed', 'active'])));
        const most = settings.at(RATE_AGREEMENTS_LIVE);
        if ((live?.n ?? 0) >= most) {
          throw new AppError(
            'AGREEMENT_LIMIT',
            409,
            `A business keeps at most ${most} agreements at once; end one that is finished.`,
          );
        }
        const now = clock.now();
        const [row] = await tx
          .insert(a)
          .values({
            id: newId('rag'),
            buyerOrgId: orgId,
            sellerOrgId: link.sellerOrgId,
            supplierLinkId: link.id,
            name: input.name.trim(),
            status: 'proposed',
            versionInForce: null,
            latestVersion: 1,
            createdBy: actor.id,
            createdAt: now,
            version: 1,
            updatedAt: now,
          })
          .returning();
        await tx.insert(v).values({
          agreementId: row!.id,
          version: 1,
          status: 'proposed',
          terms,
          proposedBy: actor.id,
          proposedAt: now,
        });
        await store.audit(tx, actor, 'commerce.rate_agreement.proposed', target(row!.id), {
          version: 1,
          sellerOrgId: link.sellerOrgId,
          lines: terms.lines.length,
        });
        return row!;
      });
    },

    /**
     * A3: the next version, on the latest the member read (409 `AGREEMENT_CHANGED`); a version
     * still waiting is withdrawn by it; the one in force stands until the supplier confirms.
     */
    async amend(
      orgId: string,
      id: string,
      input: { basedOn: number; terms: RateTermsInput },
      actor: Actor,
    ): Promise<RateAgreement> {
      enabled();
      const [current] = await db
        .select()
        .from(a)
        .where(and(eq(a.id, id), eq(a.buyerOrgId, orgId)));
      if (!current) throw notFound();
      const link = await deps.links.activeOf(orgId, current.supplierLinkId);
      const terms = await termsOf(orgId, link.sellerOrgId, input.terms);
      return db.transaction(async (tx) => {
        const row = await lockFor(tx, and(eq(a.id, id), eq(a.buyerOrgId, orgId)));
        if (row.status === 'ended') throw notOpen();
        if (input.basedOn !== row.latestVersion) throw changed();
        const most = settings.at(RATE_AGREEMENT_VERSIONS);
        if (row.latestVersion >= most) {
          throw new AppError(
            'AGREEMENT_VERSIONS_FULL',
            409,
            `An agreement has at most ${most} versions; make a new agreement.`,
          );
        }
        const [latest] = await tx
          .select()
          .from(v)
          .where(and(eq(v.agreementId, id), eq(v.version, row.latestVersion)));
        if (latest?.status === 'proposed') await moveVersion(tx, id, latest, 'withdrawn');
        const now = clock.now();
        const next = row.latestVersion + 1;
        await tx.insert(v).values({
          agreementId: id,
          version: next,
          status: 'proposed',
          terms,
          proposedBy: actor.id,
          proposedAt: now,
        });
        const moved = await moveAgreement(tx, row, row.status, actor, { latestVersion: next });
        await store.audit(tx, actor, 'commerce.rate_agreement.amended', target(id), {
          version: next,
          lines: terms.lines.length,
        });
        return moved;
      });
    },

    /**
     * A3: the supplier confirms or rejects the version waiting. Confirmed, it is in force from
     * then (the one before superseded); call-offs drafted on an earlier version are drafted again.
     * The same decision again changes nothing.
     */
    async decide(
      sellerOrgId: string,
      id: string,
      version: number,
      input: { decision: 'confirm' | 'reject'; note?: string | undefined },
      actor: Actor,
    ): Promise<RateAgreement> {
      if (input.decision === 'confirm') {
        enabled();
        // Review M3: the MRP or the GST rate may have moved since the version was proposed.
        const [proposed] = await db
          .select({ terms: v.terms })
          .from(v)
          .innerJoin(a, eq(a.id, v.agreementId))
          .where(
            and(eq(v.agreementId, id), eq(v.version, version), eq(a.sellerOrgId, sellerOrgId)),
          );
        const above = proposed ? await mrpProblems(proposed.terms.lines) : [];
        if (above.length > 0) {
          throw new AppError(
            'AGREEMENT_ABOVE_MRP',
            409,
            'Some agreed prices with GST are above the MRP you declare now; ask the buyer for a new version.',
            { lines: above },
          );
        }
      }
      return db.transaction(async (tx) => {
        const theirs = and(eq(a.id, id), eq(a.sellerOrgId, sellerOrgId));
        const [peek] = await tx.select({ linkId: a.supplierLinkId }).from(a).where(theirs);
        if (!peek) throw notFound();
        // The link before the agreement, in the order a link's end takes them.
        const joined = await linkActive(tx, peek.linkId);
        const row = await lockFor(tx, theirs);
        const versions = await versionsOf(tx, id);
        const asked = versions.find((x) => x.version === version);
        if (!asked) throw notFound();
        const to = input.decision === 'confirm' ? 'confirmed' : 'rejected';
        if (asked.status === to && asked.decidedBy === actor.id) return row;
        if (row.status === 'ended' || !joined) throw notOpen();
        if (asked.status !== 'proposed') throw changed();
        const now = clock.now();
        const decided = {
          decidedBy: actor.id,
          decidedAt: now,
          decisionNote: input.note?.trim() || null,
        };
        if (to === 'rejected') {
          await moveVersion(tx, id, asked, 'rejected', decided);
          await store.audit(tx, actor, 'commerce.rate_agreement.rejected', target(id), { version });
          return moveAgreement(tx, row, row.status, actor);
        }
        if (asked.terms.validUntil < today()) {
          throw new AppError('AGREEMENT_EXPIRED', 409, 'This version’s last day has passed.');
        }
        const before = versions.find((x) => x.version === row.versionInForce);
        if (before) await moveVersion(tx, id, before, 'superseded');
        await moveVersion(tx, id, asked, 'confirmed', decided);
        await deps.closeSupersededApprovals?.(tx, id, version, actor);
        await store.audit(tx, actor, 'commerce.rate_agreement.confirmed', target(id), {
          version,
          superseded: before?.version ?? null,
        });
        return moveAgreement(tx, row, 'active', actor, { versionInForce: version });
      });
    },

    /** Either side ends it; what was placed stands. One already ended is returned as it is. */
    endByBuyer: (orgId: string, id: string, actor: Actor) =>
      db.transaction(async (tx) =>
        endIn(tx, await lockFor(tx, and(eq(a.id, id), eq(a.buyerOrgId, orgId))), 'buyer', actor),
      ),
    endBySeller: (sellerOrgId: string, id: string, actor: Actor) =>
      db.transaction(async (tx) =>
        endIn(
          tx,
          await lockFor(tx, and(eq(a.id, id), eq(a.sellerOrgId, sellerOrgId))),
          'supplier',
          actor,
        ),
      ),

    /** A1: a link ended: each of its agreements ends with it, in the link's transaction. */
    async endForLink(tx: Tx, link: SupplierLink, side: EndedSide, actor: Actor): Promise<void> {
      const rows = await tx
        .select()
        .from(a)
        .where(eq(a.supplierLinkId, link.id))
        .orderBy(asc(a.id))
        .for('update');
      for (const row of rows) await endIn(tx, row, side, actor);
    },

    /** The business's agreements, the latest made first. */
    listForBuyer: (orgId: string) =>
      db
        .select()
        .from(a)
        .where(eq(a.buyerOrgId, orgId))
        .orderBy(desc(a.createdAt))
        .limit(LIST_LIMIT),

    /** The supplier's agreements with its buyers, the latest made first. */
    listForSeller: (sellerOrgId: string) =>
      db
        .select()
        .from(a)
        .where(eq(a.sellerOrgId, sellerOrgId))
        .orderBy(desc(a.createdAt))
        .limit(LIST_LIMIT),

    /** One of the business's agreements; another's (a buyer's or a seller's) looks absent. */
    async forBuyer(orgId: string, id: string): Promise<RateAgreement> {
      const [row] = await db
        .select()
        .from(a)
        .where(and(eq(a.id, id), eq(a.buyerOrgId, orgId)));
      if (!row) throw notFound();
      return row;
    },

    /** One of the supplier's own agreements; another's looks absent. */
    async forSeller(sellerOrgId: string, id: string): Promise<RateAgreement> {
      const [row] = await db
        .select()
        .from(a)
        .where(and(eq(a.id, id), eq(a.sellerOrgId, sellerOrgId)));
      if (!row) throw notFound();
      return row;
    },
  };
}

export type RateAgreements = ReturnType<typeof createRateAgreements>;
