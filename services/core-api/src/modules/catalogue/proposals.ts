// Product proposals (docs/design/marketplace-operations.md §2, §3, M4; seller-hub.md Q6): a seller
// asks for a product the catalogue lacks, from an upload row that matched nothing. Ops accept it
// into one draft canonical product, made in the same transaction, which they complete through the
// import (D16) and publish; or reject it with a note. The seller may withdraw an open one.
import { AppError, newId, stateMachine } from '@platform/kernel';
import { asc, desc, eq } from 'drizzle-orm';
import type { CataloguePorts, ProductService } from './products';
import {
  BIS_NUMBER,
  bisProblems,
  istDate,
  productAttributesFrom,
  proposalAttributeProblems,
  type Attributes,
} from './rules';
import { approvalStamp, defineApprovalProcess, type ApprovalGate } from '../customise';
import type { SettingsReader } from '../settings';
import { catalogueProducts, catalogueProposals, type ProposalStatus } from './schema';
import { PROPOSAL_PHOTOS } from './settings';
import { isUniqueViolation, notFound, type Actor, type Store, type Tx } from './store';

export type Proposal = typeof catalogueProposals.$inferSelect;

export interface ProposalInput {
  title: string;
  brand: string;
  model: string;
  categoryId?: string | undefined;
  hsn?: string | undefined;
  gtin?: string | undefined;
  note?: string | undefined;
  /** The seller's own product photos (operations-gaps.md §3). */
  photoIds?: readonly string[] | undefined;
  /** The product's details, held to the category (listing-extraction.md E3). */
  attributes?: Attributes | undefined;
  /** The AI suggestion it began as, and the fields the seller kept as drafted (E4). */
  ai?: { callId: string; fields: readonly string[] } | undefined;
  /** FG-04: the BIS licence or registration and its last day (a date), under a QCO (I4). */
  bisNumber?: string | undefined;
  bisValidUntil?: string | undefined;
}

/** What Ops give the draft product on acceptance; the title defaults to the seller's. */
export interface Acceptance {
  categoryId: string;
  slug: string;
  hsn: string;
  title?: string | undefined;
  /** Ops' spelling of the brand; the seller's by default. */
  brand?: string | undefined;
  note?: string | undefined;
  /** The proposal's photos that become the product's images, in order (O5). */
  imageIds?: readonly string[] | undefined;
}

/** A product's own limits (catalogue dto.ts `ProductBody`), which a draft must meet to be read. */
const TITLE = { min: 3, max: 200 };
const BRAND_MAX = 100;

export const PROPOSAL = stateMachine<ProposalStatus>('catalogue proposal', {
  open: ['accepted', 'rejected', 'withdrawn'],
  accepted: [],
  rejected: [],
  withdrawn: [],
});

const LIST_LIMIT = 200;

/** Ops accept a seller's product proposal as a draft product (marketplace-operations.md O5). */
export const PROPOSAL_ACCEPT = defineApprovalProcess({
  process: 'catalogue.proposal.accept',
  label: 'Product proposal accepted',
  help: 'A seller’s proposed product accepted into the catalogue as a draft product.',
  subjectType: 'catalogue_proposal',
  transition: 'open → accepted',
  codedApprover: 'catalogue:manage',
  floors: ['The slug, HSN, title and photos are checked as for any product.'],
  facts: [],
});

export function createProposalService(
  store: Store,
  products: ProductService,
  ports: Pick<
    CataloguePorts,
    'productPhotos' | 'adoptProductPhotos' | 'discardAdopted' | 'listingDraft' | 'proposalChanged'
  >,
  settings?: SettingsReader,
  /** Approval policies (adaptability.md §6.2): more approvers before a proposal is accepted. */
  approvals?: ApprovalGate,
) {
  const { db, clock } = store;

  async function lock(tx: Tx, id: string): Promise<Proposal> {
    const [row] = await tx
      .select()
      .from(catalogueProposals)
      .where(eq(catalogueProposals.id, id))
      .for('update');
    if (!row) throw notFound('proposal');
    return row;
  }

  /** The listing checks hear of a change once it is committed; they never fail it (L4). */
  async function changed(row: Proposal): Promise<Proposal> {
    await ports.proposalChanged?.(row.id).catch(() => undefined);
    return row;
  }

  /** E3: the details fit the category's schema, or the proposal is refused with every problem. */
  async function checkedAttributes(
    attributes: Attributes,
    categoryId: string | undefined,
  ): Promise<Attributes> {
    if (Object.keys(attributes).length === 0) return {};
    if (!categoryId) {
      throw new AppError('PROPOSAL_ATTRIBUTES', 422, 'Choose the category the details are for.', {
        problems: [
          { field: 'categoryId', code: 'category_missing', message: 'Choose a category.' },
        ],
      });
    }
    const problems = proposalAttributeProblems(
      (await store.tree()).effective(categoryId).attributes,
      attributes,
    );
    if (problems.length > 0) {
      throw new AppError('PROPOSAL_ATTRIBUTES', 422, problems.map((p) => p.message).join(' '), {
        problems,
      });
    }
    return attributes;
  }

  /**
   * FG-04 (I4): a proposal in a category under a BIS Quality Control Order (its own scheme or the
   * settings') gives a number of that scheme in force today; one given elsewhere is still a BIS
   * number of either scheme, with its last day.
   */
  async function checkedBis(input: ProposalInput) {
    const given = {
      bisNumber: input.bisNumber ?? null,
      bisValidUntil: input.bisValidUntil ?? null,
    };
    const bis = input.categoryId ? (await store.tree()).effective(input.categoryId).bis : null;
    const today = istDate(clock.now());
    const problems = bis
      ? bisProblems(given, bis.scheme, today)
      : given.bisNumber === null && given.bisValidUntil === null
        ? []
        : bisProblems(
            given,
            given.bisNumber && BIS_NUMBER.registration.test(given.bisNumber)
              ? 'registration'
              : 'licence',
            today,
          );
    if (problems.length > 0) {
      const scheme = bis?.scheme === 'registration' ? 'BIS registration' : 'BIS licence';
      const message = bis
        ? `Goods in this category need the BIS mark: give the ${scheme} number (${bis.standard ?? 'its standard'}) and its last day.`
        : problems.map((p) => p.message).join(' ');
      throw new AppError('PROPOSAL_BIS', 422, message, { problems });
    }
    return given;
  }

  /** E4: the AI call it began as, checked; the fields kept as drafted, among those it has. */
  async function aiMark(input: ProposalInput, sellerOrgId: string, actor: Actor) {
    if (!input.ai) return null;
    // E4: the suggestion was made for this category; a proposal of another cannot claim it.
    const call = input.categoryId
      ? await ports.listingDraft?.(input.ai.callId, actor.userId, sellerOrgId, input.categoryId)
      : undefined;
    if (!call) {
      throw new AppError(
        'AI_CALL_UNKNOWN',
        422,
        'That suggestion is not one we made for you in the last day; ask for a new one.',
      );
    }
    const present = new Set(['title', 'brand', 'model', ...Object.keys(input.attributes ?? {})]);
    return {
      aiCallId: input.ai.callId,
      aiModel: call.model,
      aiPromptVersion: call.promptVersion,
      aiFields: [...new Set(input.ai.fields)].filter((field) => present.has(field)),
    };
  }

  async function record(tx: Tx, action: string, row: Proposal, actor: Actor) {
    await store.audit(
      tx,
      actor,
      action,
      { type: 'catalogue_proposal', id: row.id },
      {
        sellerOrgId: row.sellerOrgId,
        brand: row.brand,
        model: row.model,
        status: row.status,
        productId: row.productId,
      },
    );
    return row;
  }

  /** Moves an open proposal on; another state answers 409 (two Ops on one: the second loses). */
  async function decide(
    tx: Tx,
    current: Proposal,
    to: ProposalStatus,
    set: Partial<Proposal>,
    actor: Actor,
  ): Promise<Proposal> {
    PROPOSAL.assert(current.status, to);
    const now = clock.now();
    const [row] = await tx
      .update(catalogueProposals)
      .set({
        ...set,
        status: to,
        updatedAt: now,
        ...(to === 'withdrawn' ? {} : { decidedBy: actor.userId, decidedAt: now }),
      })
      .where(eq(catalogueProposals.id, current.id))
      .returning();
    return record(tx, `catalogue.proposal.${to}`, row as Proposal, actor);
  }

  return {
    /** A seller's proposal; one open per seller, brand and model (M4). */
    async submit(sellerOrgId: string, input: ProposalInput, actor: Actor): Promise<Proposal> {
      const photoIds = [...new Set(input.photoIds ?? [])];
      const most = settings?.at(PROPOSAL_PHOTOS) ?? PROPOSAL_PHOTOS.default;
      if (photoIds.length > most) {
        throw new AppError('PROPOSAL_PHOTOS', 422, `Add at most ${most} photos.`);
      }
      const own = await ports.productPhotos(sellerOrgId, photoIds);
      if (photoIds.some((id) => !own.has(id))) {
        throw new AppError('PHOTO_NOT_YOURS', 422, 'Use photos you uploaded for this product.');
      }
      if (input.categoryId) {
        const tree = await store.tree();
        if (!tree.byId.has(input.categoryId)) {
          throw new AppError('CATEGORY_UNKNOWN', 422, 'There is no such category.');
        }
      }
      const attributes = await checkedAttributes(input.attributes ?? {}, input.categoryId);
      const bis = await checkedBis(input);
      const ai = await aiMark(input, sellerOrgId, actor);
      try {
        const made = await db.transaction(async (tx) => {
          const now = clock.now();
          const [row] = await tx
            .insert(catalogueProposals)
            .values({
              id: newId('cpr'),
              sellerOrgId,
              submittedBy: actor.userId,
              title: input.title.trim(),
              brand: input.brand.trim(),
              model: input.model.trim(),
              categoryId: input.categoryId ?? null,
              hsn: input.hsn ?? null,
              gtin: input.gtin ?? null,
              note: input.note?.trim() || null,
              photoIds,
              attributes,
              ...bis,
              ...(ai ?? {}),
              status: 'open',
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          return record(tx, 'catalogue.proposal.submitted', row as Proposal, actor);
        });
        return await changed(made);
      } catch (error) {
        if (isUniqueViolation(error, 'catalogue_proposals_open_uq')) {
          const message = 'You have already proposed this brand and model; we are looking at it.';
          throw new AppError('PROPOSAL_EXISTS', 409, message);
        }
        // E4: a suggestion is proposed once.
        if (isUniqueViolation(error, 'catalogue_proposals_ai_call_uq')) {
          throw new AppError('AI_CALL_UNKNOWN', 422, 'That suggestion has been proposed already.');
        }
        throw error;
      }
    },

    /** The seller's own proposals, newest first. */
    ofSeller: (sellerOrgId: string) =>
      db
        .select()
        .from(catalogueProposals)
        .where(eq(catalogueProposals.sellerOrgId, sellerOrgId))
        .orderBy(desc(catalogueProposals.createdAt))
        .limit(LIST_LIMIT),

    async withdraw(sellerOrgId: string, id: string, actor: Actor): Promise<Proposal> {
      const row = await db.transaction(async (tx) => {
        const current = await lock(tx, id);
        // Another seller's proposal looks absent.
        if (current.sellerOrgId !== sellerOrgId) throw notFound('proposal');
        return decide(tx, current, 'withdrawn', {}, actor);
      });
      return changed(row);
    },

    /** Ops' queue: by status (open by default), oldest first. */
    list: (status: ProposalStatus = 'open') =>
      db
        .select()
        .from(catalogueProposals)
        .where(eq(catalogueProposals.status, status))
        .orderBy(asc(catalogueProposals.createdAt))
        .limit(LIST_LIMIT),

    async get(id: string): Promise<Proposal> {
      const [row] = await db.select().from(catalogueProposals).where(eq(catalogueProposals.id, id));
      if (!row) throw notFound('proposal');
      return row;
    },

    /** M4: accepted once, into exactly one draft product made in the same transaction. */
    async accept(id: string, input: Acceptance, actor: Actor): Promise<Proposal> {
      const chosen = [...new Set(input.imageIds ?? [])];
      if (chosen.length > 0) {
        const proposal = await this.get(id);
        if (chosen.some((photo) => !proposal.photoIds.includes(photo))) {
          throw new AppError('PROPOSAL_PHOTOS', 422, 'Choose among the proposal’s own photos.');
        }
        // What would refuse the accept anyway is checked before anything is copied.
        PROPOSAL.assert(proposal.status, 'accepted');
        const [taken] = await db
          .select({ id: catalogueProducts.id })
          .from(catalogueProducts)
          .where(eq(catalogueProducts.slug, input.slug));
        if (taken) throw new AppError('SLUG_TAKEN', 409, 'Another product has this slug.');
      }
      // O5: copied before the product is made; if the accept still fails, the copies go.
      const imageIds = await ports.adoptProductPhotos(chosen, actor.userId);
      const tree = await store.tree();
      try {
        const accepted = await db.transaction(async (tx) => {
          const current = await lock(tx, id);
          PROPOSAL.assert(current.status, 'accepted');
          const title = input.title?.trim() || current.title;
          const brand = input.brand?.trim() ?? current.brand;
          if (title.length < TITLE.min || title.length > TITLE.max || brand.length > BRAND_MAX) {
            const message = `Give the product a title of ${TITLE.min} to ${TITLE.max} characters and a brand of at most ${BRAND_MAX}.`;
            throw new AppError('PROPOSAL_FIELDS_INVALID', 422, message, { title, brand });
          }
          // §6.2: a policy may want more approvers after Ops' own decision.
          await approvals?.gate(tx, {
            process: PROPOSAL_ACCEPT,
            subjectId: current.id,
            stamp: approvalStamp(PROPOSAL_ACCEPT.process, current.id, current.updatedAt, input),
            payload: { proposalId: current.id, acceptance: { ...input } },
            facts: {},
            requestedBy: actor.userId,
            requestId: actor.requestId,
          });
          const product = await products.insert(
            tx,
            {
              categoryId: input.categoryId,
              slug: input.slug,
              title,
              brand,
              description: '',
              hsn: input.hsn,
              // listing-extraction.md Q9: the product-level details that fit the category.
              attributes: tree.byId.has(input.categoryId)
                ? productAttributesFrom(
                    tree.effective(input.categoryId).attributes,
                    current.attributes,
                  )
                : {},
              imageIds,
              genericName: null,
              manufacturerName: null,
              manufacturerAddress: null,
              countryOfOrigin: null,
              importerName: null,
              importerAddress: null,
              consumerCare: null,
              // FG-04: the seller's BIS number goes with it; publishing checks it (I4).
              bisNumber: current.bisNumber,
              bisValidUntil: current.bisValidUntil,
              variants: [],
            },
            actor,
          );
          return decide(
            tx,
            current,
            'accepted',
            { productId: product.id, decisionNote: input.note?.trim() || null },
            actor,
          );
        });
        return await changed(accepted);
      } catch (error) {
        // The accept's own error is the answer; a copy that outlives a failed clean-up is
        // referenced by nothing and never listed.
        await ports.discardAdopted(imageIds).catch(() => undefined);
        if (isUniqueViolation(error, 'catalogue_products_slug_unique')) {
          throw new AppError('SLUG_TAKEN', 409, 'Another product has this slug.');
        }
        throw error;
      }
    },

    async reject(id: string, note: string, actor: Actor): Promise<Proposal> {
      return changed(
        await db.transaction(async (tx) =>
          decide(tx, await lock(tx, id), 'rejected', { decisionNote: note.trim() }, actor),
        ),
      );
    },
  };
}

export type ProposalService = ReturnType<typeof createProposalService>;
