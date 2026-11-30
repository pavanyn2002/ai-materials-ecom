// Seller Hub's half of the network module (docs/design/seller-hub.md): the categories a seller may
// sell in (S2, S3), the bulk upload that matches rows to canonical variants and hands them to
// R1-12's file sync (S4, S5), the facts the listing quality score reads (§4.3), and the seller's
// readiness (§3.1, plan TD-08b). Other modules are reached only through `SellerHubPorts`,
// wired in app.ts. Lock order: the party, then its row.
import { writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq } from 'drizzle-orm';
import {
  CATEGORY_APPROVAL,
  coversCategory,
  DECISION_STATUS,
  isOpenOrApproved,
  type CategoryApprovalStatus,
  type CategoryDecision,
} from './category-rules';
import { approvalStamp, type ApprovalGate } from '../customise';
import { SELLER_CATEGORY_APPROVE } from './approval-processes';
import { networkSellerCategories } from './category-schema';
import {
  indexCandidates,
  lookupKeys,
  matchRow,
  syncFile,
  type CanonicalVariant,
  type MatchedBy,
  type RowProblem,
  type UploadRow,
} from './listing-match';
import { sellerReadiness, type OriginFacts, type ReadinessParty } from './readiness-rules';
import { networkParties, type PartyStatus } from './schema';
import { isUniqueViolation, type Actor, type Tx } from './store';
import type { SupplyService } from './supply';

/** A variant attribute, as the template's columns name it. */
export interface TemplateAttribute {
  key: string;
  label: string;
  type: string;
  unit: string | null;
  options: string[] | null;
  required: boolean;
}

export interface CategoryFacts {
  id: string;
  name: string;
  slug: string;
  /** Active, under active ancestors. */
  active: boolean;
  leaf: boolean;
  /** Its variant attributes, with its ancestors': the template's attribute columns. */
  attributes: TemplateAttribute[];
}

/** What the quality score reads of a variant's product (§4.3). */
export interface ListingFacts {
  variantId: string;
  sku: string;
  productId: string;
  productSlug: string;
  title: string;
  brand: string;
  productStatus: 'draft' | 'active' | 'archived';
  variantStatus: 'active' | 'discontinued';
  /** An active variant of an active product under live categories. */
  sellable: boolean;
  categoryId: string;
  categoryName: string;
  categoryPath: string[];
  images: { ready: number; total: number };
  gtin: string | null;
  mrpPaise: bigint | null;
  /** The GST rate of the product's HSN today, or null when Pricing has none. */
  gstRateBps: number | null;
  /** The catalogue's problems that concern this variant: the product's own and its SKU's. */
  problems: RowProblem[];
}

/** One row of R1-12's sync answer (offers.md §4). */
export interface SyncAnswer {
  line: number;
  outcome: 'create' | 'update' | 'unchanged' | 'created' | 'updated' | 'failed';
  offerId: string | null;
  problems: RowProblem[];
}

export interface SellerHubPorts {
  /** Catalogue: a category's facts, or undefined when there is none. */
  category(id: string): Promise<CategoryFacts | undefined>;
  /** Catalogue: categories' names, by id; unknown ids are left out. */
  categoryNames(ids: readonly string[]): Promise<Map<string, { name: string; slug: string }>>;
  /** Catalogue: the variants with any of these SKUs or GTINs, or of these (normalised) brands. */
  findVariants(keys: {
    skus: readonly string[];
    gtins: readonly string[];
    brands: readonly string[];
  }): Promise<CanonicalVariant[]>;
  /** Commerce: R1-12's file sync for the seller, one answer per row. */
  syncOffers(
    sellerOrgId: string,
    csv: string,
    dryRun: boolean,
    actor: { type: 'user' | 'staff'; id: string; requestId?: string | undefined },
  ): Promise<SyncAnswer[]>;
  /** Commerce: the variants the seller has offers of. */
  offeredVariants(sellerOrgId: string): Promise<string[]>;
  /** Catalogue, Pricing and Media: the facts of these variants' products. */
  listingFacts(variantIds: readonly string[]): Promise<ListingFacts[]>;
  /**
   * Commerce: the seller's pickup addresses, each with its offers on sale counted by how far
   * their stock counts can be trusted now (offers.md §3.1), for readiness (§3.1, TD-08b).
   */
  origins(sellerOrgId: string): Promise<OriginFacts[]>;
}

export type SellerCategory = typeof networkSellerCategories.$inferSelect;

export type UploadOutcome = SyncAnswer['outcome'] | 'unmatched';

export interface UploadResult {
  line: number;
  sellerSku: string | null;
  matchedBy: MatchedBy | null;
  variantId: string | null;
  sku: string | null;
  title: string | null;
  categoryId: string | null;
  outcome: UploadOutcome;
  offerId: string | null;
  problems: RowProblem[];
}

/** Q11: R1-12's file limit. */
export const MAX_UPLOAD_ROWS = 500;
const QUEUE_LIMIT = 200;

const notFound = () =>
  new AppError('NOT_FOUND', 404, 'This seller has not asked for that category.');
const notASeller = () =>
  new AppError('NOT_A_SELLER', 422, 'Only sellers in the network ask to sell in categories.');

export function createSellerHub(deps: {
  db: Db;
  clock: Clock;
  ports: SellerHubPorts;
  /** Brand claims and the authorisations a seller holds (supply-chain.md), for readiness. */
  supply: Pick<SupplyService, 'brandsOf' | 'heldBy'>;
  /** Approval policies (adaptability.md §6.2): more approvers before a category approval. */
  approvals?: ApprovalGate | undefined;
}) {
  const { db, clock, ports } = deps;
  const aggregate = (orgId: string, categoryId: string) => ({
    type: 'network_seller_category',
    id: `${orgId}:${categoryId}`,
  });
  const audit = (tx: Tx, actor: Actor, action: string, row: SellerCategory, after: object) =>
    writeAudit(
      tx,
      {
        actor: actor.id ? { type: actor.type, id: actor.id } : { type: actor.type },
        action,
        aggregate: aggregate(row.orgId, row.categoryId),
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /** The seller's party row under `for update`; only sellers ask for categories. */
  async function lockSeller(tx: Tx, orgId: string) {
    const [party] = await tx
      .select({ kind: networkParties.kind })
      .from(networkParties)
      .where(eq(networkParties.orgId, orgId))
      .for('update');
    if (party?.kind !== 'seller') throw notASeller();
  }

  async function lockRow(tx: Tx, orgId: string, categoryId: string) {
    const [row] = await tx
      .select()
      .from(networkSellerCategories)
      .where(
        and(
          eq(networkSellerCategories.orgId, orgId),
          eq(networkSellerCategories.categoryId, categoryId),
        ),
      )
      .for('update');
    return row;
  }

  /** Moves a locked row (409 on an undeclared move), audited; notes are kept as their length. */
  async function move(
    tx: Tx,
    row: SellerCategory,
    to: CategoryApprovalStatus,
    set: Partial<SellerCategory>,
    actor: Actor,
  ): Promise<SellerCategory> {
    CATEGORY_APPROVAL.assert(row.status, to);
    const [saved] = await tx
      .update(networkSellerCategories)
      .set({ ...set, status: to, updatedAt: clock.now() })
      .where(
        and(
          eq(networkSellerCategories.orgId, row.orgId),
          eq(networkSellerCategories.categoryId, row.categoryId),
        ),
      )
      .returning();
    await audit(tx, actor, `network.seller_category.${to}`, saved!, {
      categoryId: row.categoryId,
      from: row.status,
      to,
    });
    return saved!;
  }

  /** The categories the seller is approved in now. */
  async function approved(orgId: string): Promise<Set<string>> {
    const rows = await db
      .select({ categoryId: networkSellerCategories.categoryId })
      .from(networkSellerCategories)
      .where(
        and(
          eq(networkSellerCategories.orgId, orgId),
          eq(networkSellerCategories.status, 'approved'),
        ),
      );
    return new Set(rows.map((r) => r.categoryId));
  }

  const categories = {
    approved,

    /** S2, for the commerce hook (§6): may this seller offer a variant in this category path? */
    async mayOffer(orgId: string, categoryPath: readonly string[]): Promise<boolean> {
      return coversCategory(await approved(orgId), categoryPath);
    },

    /** A category's name and slug, for one row's answer. */
    nameOf: async (categoryId: string) => (await ports.categoryNames([categoryId])).get(categoryId),

    /** The seller's requests with their categories' names, in the order asked. */
    async list(orgId: string) {
      const rows = await db
        .select()
        .from(networkSellerCategories)
        .where(eq(networkSellerCategories.orgId, orgId))
        .orderBy(asc(networkSellerCategories.requestedAt));
      const names = await ports.categoryNames(rows.map((r) => r.categoryId));
      return rows.map((row) => ({ row, category: names.get(row.categoryId) }));
    },

    /** §3: ask to sell in a category; asking again while asked or approved changes nothing. */
    async request(orgId: string, categoryId: string, note: string | null, actor: Actor) {
      const category = await ports.category(categoryId);
      if (!category) throw new AppError('CATEGORY_NOT_FOUND', 404, 'No such category.');
      if (!category.active) {
        throw new AppError('CATEGORY_ARCHIVED', 422, 'That category is not open for sale.');
      }
      try {
        return await db.transaction(async (tx) => {
          await lockSeller(tx, orgId);
          const existing = await lockRow(tx, orgId, categoryId);
          if (existing && isOpenOrApproved(existing.status)) return existing;
          const now = clock.now();
          const asked = {
            note,
            requestedBy: actor.id ?? actor.type,
            requestedAt: now,
            decisionNote: null,
            decidedBy: null,
            decidedAt: null,
          };
          if (existing) return move(tx, existing, 'requested', asked, actor);
          const [row] = await tx
            .insert(networkSellerCategories)
            .values({
              orgId,
              categoryId,
              status: 'requested',
              ...asked,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(tx, actor, 'network.seller_category.requested', row!, {
            categoryId,
            from: null,
            to: 'requested',
          });
          return row!;
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw new AppError('CONFLICT', 409, 'This category was asked for meanwhile; reload.');
      }
    },

    /** The seller withdraws a request, or stops selling in a category. */
    async withdraw(orgId: string, categoryId: string, actor: Actor) {
      return db.transaction(async (tx) => {
        await lockSeller(tx, orgId);
        const row = await lockRow(tx, orgId, categoryId);
        if (!row) throw notFound();
        return move(tx, row, 'withdrawn', {}, actor);
      });
    },

    /** Ops' queue: requests oldest first, with the seller's legal name and party status. */
    async queue(filter: {
      status?: CategoryApprovalStatus | undefined;
      orgId?: string | undefined;
    }): Promise<
      {
        row: SellerCategory;
        legalName: string;
        partyStatus: PartyStatus;
        category?: { name: string; slug: string } | undefined;
      }[]
    > {
      const rows = await db
        .select({
          row: networkSellerCategories,
          legalName: networkParties.legalName,
          partyStatus: networkParties.status,
        })
        .from(networkSellerCategories)
        .innerJoin(networkParties, eq(networkParties.orgId, networkSellerCategories.orgId))
        .where(
          and(
            filter.status ? eq(networkSellerCategories.status, filter.status) : undefined,
            filter.orgId ? eq(networkSellerCategories.orgId, filter.orgId) : undefined,
          ),
        )
        .orderBy(asc(networkSellerCategories.requestedAt), asc(networkSellerCategories.orgId))
        .limit(QUEUE_LIMIT);
      const names = await ports.categoryNames(rows.map((r) => r.row.categoryId));
      return rows.map((r) => ({ ...r, category: names.get(r.row.categoryId) }));
    },

    /** Ops approve, reject or revoke, with a note (§3). */
    async decide(
      orgId: string,
      categoryId: string,
      decision: CategoryDecision,
      note: string,
      actor: Actor,
    ) {
      return db.transaction(async (tx) => {
        await lockSeller(tx, orgId);
        const row = await lockRow(tx, orgId, categoryId);
        if (!row) throw notFound();
        if (decision === 'approve' && row.status === 'requested') {
          // §6.2: a policy may want more approvers after Ops' own decision.
          await deps.approvals?.gate(tx, {
            process: SELLER_CATEGORY_APPROVE,
            subjectId: `${orgId}:${categoryId}`,
            stamp: approvalStamp(
              SELLER_CATEGORY_APPROVE.process,
              orgId,
              categoryId,
              row.requestedAt,
              note,
            ),
            payload: { orgId, categoryId, note },
            facts: {},
            requestedBy: actor.id ?? actor.type,
            requestId: actor.requestId,
          });
        }
        const decided = {
          decisionNote: note,
          decidedBy: actor.id ?? actor.type,
          decidedAt: clock.now(),
        };
        return move(tx, row, DECISION_STATUS[decision], decided, actor);
      });
    },
  };

  /** S5: one failed or unmatched result. */
  const resultOf = (
    row: UploadRow,
    outcome: UploadOutcome,
    problems: RowProblem[],
    variant?: { by: MatchedBy; variant: CanonicalVariant },
  ): UploadResult => ({
    line: row.line,
    sellerSku: row.sellerSku?.trim() || null,
    matchedBy: variant?.by ?? null,
    variantId: variant?.variant.variantId ?? null,
    sku: variant?.variant.sku ?? null,
    title: variant?.variant.title ?? null,
    categoryId: variant?.variant.categoryId ?? null,
    outcome,
    offerId: null,
    problems,
  });

  const listings = {
    /** The template's facts for a category (§4.1); 404 when there is none. */
    async template(categoryId: string): Promise<CategoryFacts> {
      const category = await ports.category(categoryId);
      if (!category) throw new AppError('CATEGORY_NOT_FOUND', 404, 'No such category.');
      return category;
    },

    /**
     * S4, S5: every row matched, checked and, when it passes, handed to R1-12's sync in one file
     * with the same dry run; one result per row, on the seller's own lines.
     */
    async upload(
      orgId: string,
      rows: readonly UploadRow[],
      dryRun: boolean,
      actor: { type: 'user' | 'staff'; id: string; requestId?: string | undefined },
    ): Promise<UploadResult[]> {
      if (rows.length === 0 || rows.length > MAX_UPLOAD_ROWS) {
        throw new AppError('UPLOAD_INVALID', 422, `Send 1 to ${MAX_UPLOAD_ROWS} rows a file.`);
      }
      if (new Set(rows.map((r) => r.line)).size !== rows.length) {
        throw new AppError('UPLOAD_INVALID', 422, 'Each line number appears once.');
      }
      const [candidates, allowed] = await Promise.all([
        ports.findVariants(lookupKeys(rows)),
        approved(orgId),
      ]);
      const index = indexCandidates(candidates);
      const results = new Map<number, UploadResult>();
      const toSync: { row: UploadRow; match: { by: MatchedBy; variant: CanonicalVariant } }[] = [];
      const seen = new Map<string, number>();
      for (const row of rows) {
        const match = matchRow(row, index);
        if (match.kind === 'unmatched') {
          results.set(row.line, resultOf(row, 'unmatched', match.problems));
          continue;
        }
        if (match.kind === 'refused') {
          results.set(row.line, resultOf(row, 'failed', match.problems, match));
          continue;
        }
        if (!coversCategory(allowed, match.variant.categoryPath)) {
          const problem = {
            field: 'sku',
            code: 'category_not_approved',
            message: `You are not approved to sell in this product's category yet; ask for it under Categories.`,
          };
          results.set(row.line, resultOf(row, 'failed', [problem], match));
          continue;
        }
        const key = `${match.variant.variantId}@${row.locationCode.trim().toUpperCase()}`;
        const earlier = seen.get(key);
        if (earlier !== undefined) {
          const problem = {
            field: 'sku',
            code: 'duplicate',
            message: `Line ${earlier} already lists ${match.variant.sku} at ${row.locationCode.trim().toUpperCase()}; each appears once.`,
          };
          results.set(row.line, resultOf(row, 'failed', [problem], match));
          continue;
        }
        seen.set(key, row.line);
        toSync.push({ row, match });
      }
      if (toSync.length > 0) {
        const file = syncFile(toSync.map(({ row, match }) => ({ row, sku: match.variant.sku })));
        const answers = await ports.syncOffers(orgId, file, dryRun, actor);
        const byLine = new Map(answers.map((a) => [a.line, a]));
        toSync.forEach(({ row, match }, i) => {
          const answer = byLine.get(i + 2);
          const base = resultOf(row, answer?.outcome ?? 'failed', answer?.problems ?? [], match);
          results.set(row.line, { ...base, offerId: answer?.offerId ?? null });
        });
      }
      return [...results.values()].sort((a, b) => a.line - b.line);
    },

    /** §4.3: the facts of every variant the seller offers, with whether it may sell there. */
    async facts(orgId: string) {
      const variantIds = await ports.offeredVariants(orgId);
      const [facts, allowed] = await Promise.all([ports.listingFacts(variantIds), approved(orgId)]);
      return facts.map((f) => ({
        ...f,
        categoryApproved: coversCategory(allowed, f.categoryPath),
      }));
    },
  };

  /** The party's columns readiness reads, or undefined before the organisation applies. */
  async function partyOf(orgId: string): Promise<ReadinessParty | undefined> {
    const [row] = await db
      .select({
        kind: networkParties.kind,
        status: networkParties.status,
        legalName: networkParties.legalName,
        panVerifiedAt: networkParties.panVerifiedAt,
        gstClassification: networkParties.gstClassification,
        gstin: networkParties.gstin,
        gstinVerifiedAt: networkParties.gstinVerifiedAt,
        turnoverDeclaredFy: networkParties.turnoverDeclaredFy,
        registeredAddress: networkParties.registeredAddress,
        payoutStatus: networkParties.payoutStatus,
        bankLast4: networkParties.bankLast4,
      })
      .from(networkParties)
      .where(eq(networkParties.orgId, orgId));
    return row;
  }

  const readiness = {
    /**
     * §3.1 (TD-08b): what the seller has done and what is missing, read from the state Network
     * and Commerce keep; a business that has not applied yet is missing its details only.
     */
    async of(orgId: string) {
      const [party, asked, origins, brands, held] = await Promise.all([
        partyOf(orgId),
        categories.list(orgId),
        ports.origins(orgId),
        deps.supply.brandsOf(orgId),
        deps.supply.heldBy(orgId),
      ]);
      if (party && party.kind !== 'seller') throw notASeller();
      const view = sellerReadiness({
        party: party ?? null,
        categories: asked.map(({ row }) => row),
        origins,
        now: clock.now(),
      });
      return { ...view, party: party ?? null, categories: asked, origins, brands, held };
    },
  };

  return { categories, listings, readiness };
}

export type SellerHub = ReturnType<typeof createSellerHub>;
