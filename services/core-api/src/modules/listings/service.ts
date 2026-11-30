// The listings module (docs/design/listing-extraction.md): a seller's AI suggestion of a product's
// details, the jargon dictionary Ops edit, and the listing checks that flag prices and photos for
// Ops' moderation. Nothing here saves a listing: proposals and offers stay Catalogue's and
// Commerce's (E1).
import type { AiResult } from '@platform/ai';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, stateMachine, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { NO_AI, type AiDrafts } from '../ai';
import type { AttributeDef } from '../catalogue';
import type { SettingsReader } from '../settings';
import type { CategoryFacts, ListingPorts, OfferFacts } from './ports';
import { LISTING_EXTRACT_PROMPT, MAX_EXTRACTION_PHOTOS } from './prompt';
import {
  comparableKeys,
  comparableMatch,
  jargonFor,
  jargonShown,
  mapSuggestion,
  normaliseTerm,
  photoFindings,
  priceFinding,
  type JargonEntry,
  type PhotoThresholds,
  type Suggestion,
} from './rules';
import {
  listingFlags,
  listingJargon,
  type FlagCheck,
  type FlagDetail,
  type FlagStatus,
  type FlagSubject,
  type JargonRow,
  type ListingFlag,
} from './schema';
import {
  EXTRACTION_REQUIRE_EVIDENCE,
  PHOTO_MIN_SHARPNESS,
  PHOTO_MIN_SHORT_SIDE,
  PRICE_MIN_SELLERS,
  PRICE_RATIO,
} from './settings';

/** A seller acting for its organisation, or a staff member. */
export interface Actor {
  userId: string;
  requestId?: string | undefined;
}

export interface ExtractionInput {
  categoryId: string;
  brochureId?: string | undefined;
  photoIds?: readonly string[] | undefined;
  note?: string | undefined;
}

/** What the seller reviews (§4): the mapped suggestion with the schema and the photos' issues. */
export interface SuggestionView extends Suggestion {
  schema: AttributeDef[];
  photoIssues: { mediaId: string; checks: FlagCheck[] }[];
}

export interface JargonInput {
  categoryId?: string | null | undefined;
  attributeKey: string;
  term: string;
  value: string;
}

export const FLAG = stateMachine<FlagStatus>('listing flag', {
  open: ['dismissed', 'cleared'],
  dismissed: [],
  cleared: [],
});

/** Flags shown at most in one list. */
const LIST_LIMIT = 200;

interface Finding {
  check: FlagCheck;
  mediaId: string | null;
  fingerprint: string;
  detail: FlagDetail;
}

interface Subject {
  kind: FlagSubject;
  id: string;
  sellerOrgId: string;
  productId: string | null;
}

const isUniqueViolation = (error: unknown, constraint: string): boolean => {
  const cause = (error as { cause?: { code?: string; constraint?: string } }).cause ?? error;
  const { code, constraint: name } = cause as { code?: string; constraint?: string };
  return code === '23505' && name === constraint;
};

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

/** What a suggestion's call is about (E4): the organisation and the category, in the call log. */
export const listingSubject = (orgId: string, categoryId: string) => `${orgId}:${categoryId}`;

export function createListings(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: ListingPorts;
  /** The AI gateway; without it every extraction answers `disabled` (G6). */
  ai?: AiDrafts | undefined;
  /** Told of a check that failed: the save it followed stands (L4). */
  onError?: ((error: unknown, what: string) => void) | undefined;
}) {
  const { db, clock, settings, ports } = deps;

  const report = (error: unknown, what: string) => deps.onError?.(error, what);

  const photoThresholds = (): PhotoThresholds => ({
    minShortSide: settings.at(PHOTO_MIN_SHORT_SIDE),
    minSharpness: settings.at(PHOTO_MIN_SHARPNESS),
  });

  async function jargonEntries(): Promise<JargonEntry[]> {
    return db.select().from(listingJargon);
  }

  // -------------------------------------------------------------------------------------------
  // Flags (L1–L3)

  const keyOf = (check: string, mediaId: string | null) => `${check}:${mediaId ?? ''}`;

  /**
   * Each subject's open flags made to match what the checks find now (L1), dismissals kept (L3):
   * one transaction, one read of the flags, one update and one insert for the whole batch, so a
   * file of 500 offers costs a few statements, not a transaction per row.
   */
  async function reconcile(
    batch: readonly { subject: Subject; findings: readonly Finding[] }[],
  ): Promise<void> {
    if (batch.length === 0) return;
    const kind = batch[0]!.subject.kind;
    await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(listingFlags)
        .where(
          and(
            eq(listingFlags.subjectKind, kind),
            inArray(
              listingFlags.subjectId,
              batch.map((b) => b.subject.id),
            ),
            inArray(listingFlags.status, ['open', 'dismissed']),
          ),
        )
        .for('update');
      const now = clock.now();
      const same = (row: ListingFlag, f: Finding) =>
        keyOf(row.check, row.mediaId) === keyOf(f.check, f.mediaId) &&
        row.fingerprint === f.fingerprint;
      const cleared: string[] = [];
      const opened: (typeof listingFlags.$inferInsert)[] = [];
      for (const { subject, findings } of batch) {
        const own = rows.filter((r) => r.subjectId === subject.id);
        for (const row of own.filter((r) => r.status === 'open')) {
          if (findings.some((f) => same(row, f))) continue;
          FLAG.assert(row.status, 'cleared');
          cleared.push(row.id);
        }
        for (const finding of findings) {
          // An open flag stands; a dismissed one holds for the same finding (L3).
          if (own.some((r) => same(r, finding))) continue;
          opened.push({
            id: newId('lfl'),
            subjectKind: subject.kind,
            subjectId: subject.id,
            sellerOrgId: subject.sellerOrgId,
            productId: subject.productId,
            check: finding.check,
            mediaId: finding.mediaId,
            fingerprint: finding.fingerprint,
            detail: finding.detail,
            status: 'open',
            openedAt: now,
            updatedAt: now,
          });
        }
      }
      if (cleared.length > 0) {
        await tx
          .update(listingFlags)
          .set({ status: 'cleared', decidedBy: 'system', decidedAt: now, updatedAt: now })
          .where(inArray(listingFlags.id, cleared));
      }
      if (opened.length > 0) {
        // Two checks of one subject at once: the index lets one open flag in (L1).
        await tx.insert(listingFlags).values(opened).onConflictDoNothing();
      }
    });
  }

  /**
   * L2 for these offers: one read of the offers, one per category, one sample per seller and
   * comparable variant (offers of one variant share it), and one reconcile for the lot.
   */
  async function checkOffers(ids: readonly string[]): Promise<void> {
    const facts = await ports.offers(ids);
    const thresholds = {
      ratio: settings.at(PRICE_RATIO),
      minSellers: settings.at(PRICE_MIN_SELLERS),
    };
    const categories = new Map<string, Promise<CategoryFacts | undefined>>();
    const samples = new Map<string, ReturnType<ListingPorts['comparableOffers']>>();
    const batch: { subject: Subject; findings: Finding[] }[] = [];
    for (const offer of facts) {
      const subject: Subject = {
        kind: 'offer',
        id: offer.id,
        sellerOrgId: offer.sellerOrgId,
        productId: offer.productId,
      };
      if (!categories.has(offer.categoryId)) {
        categories.set(offer.categoryId, ports.category(offer.categoryId));
      }
      const category = await categories.get(offer.categoryId);
      if (!offer.live || !category) {
        batch.push({ subject, findings: [] });
        continue;
      }
      const keys = comparableKeys(category.attributes);
      const match = comparableMatch(keys, offer.attributes);
      const sampleKey = JSON.stringify([offer.categoryId, offer.unit, offer.sellerOrgId, match]);
      if (!samples.has(sampleKey)) {
        samples.set(
          sampleKey,
          ports.comparableOffers(offer.categoryId, offer.unit, {
            excludeSellerOrgId: offer.sellerOrgId,
            match,
          }),
        );
      }
      const others = (await samples.get(sampleKey)) ?? [];
      const found = priceFinding(offer, others, keys, thresholds);
      batch.push({ subject, findings: found ? [priceFlag(offer, found, thresholds.ratio)] : [] });
    }
    await reconcile(batch);
  }

  const priceFlag = (
    offer: OfferFacts,
    found: NonNullable<ReturnType<typeof priceFinding>>,
    ratio: number,
  ): Finding => ({
    check: found.check,
    mediaId: null,
    fingerprint: String(offer.pricePaise),
    detail: {
      label: `${offer.title} (${offer.sku})`,
      pricePaise: String(offer.pricePaise),
      medianPaise: String(found.medianPaise),
      sellers: found.sellers,
      ratio,
      unit: offer.unit,
    },
  });

  /** The photo checks for an open proposal; a decided one's flags clear. */
  async function checkProposal(id: string): Promise<void> {
    const proposal = await ports.proposal(id);
    if (!proposal) return;
    const subject: Subject = {
      kind: 'proposal',
      id,
      sellerOrgId: proposal.sellerOrgId,
      productId: null,
    };
    if (proposal.status !== 'open') {
      await reconcile([{ subject, findings: [] }]);
      return;
    }
    const measured = await ports.photoQualities(proposal.photoIds);
    const thresholds = photoThresholds();
    const findings: Finding[] = [];
    for (const mediaId of proposal.photoIds) {
      const quality = measured.get(mediaId);
      if (!quality) continue;
      for (const check of photoFindings(quality, thresholds)) {
        findings.push({
          check,
          mediaId,
          fingerprint: mediaId,
          detail: { label: proposal.title, ...quality },
        });
      }
    }
    await reconcile([{ subject, findings }]);
  }

  /** Runs a check; its failure is reported and never reaches the caller (L4). */
  const guarded = async (what: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      report(error, what);
    }
  };

  /** A jargon entry checked (§4): a usable term, and in a category, an attribute and option of it. */
  async function checkedJargon(input: JargonInput) {
    const term = input.term.trim();
    const termKey = normaliseTerm(term);
    const invalid = (message: string) => new AppError('JARGON_INVALID', 422, message);
    if (!termKey) throw invalid('The term needs letters or digits.');
    let value = input.value.trim();
    const categoryId = input.categoryId ?? null;
    if (categoryId) {
      const category = await ports.category(categoryId);
      if (!category) throw new AppError('CATEGORY_UNKNOWN', 422, 'There is no such category.');
      const def = category.attributes.find((d) => d.key === input.attributeKey);
      if (!def) throw invalid(`${category.name} has no attribute “${input.attributeKey}”.`);
      if (def.type === 'enum' || def.type === 'multi_enum') {
        const option = (def.options ?? []).find((o) => normaliseTerm(o) === normaliseTerm(value));
        if (!option) throw invalid(`Choose one of: ${(def.options ?? []).join(', ')}.`);
        value = option;
      }
    }
    return { categoryId, attributeKey: input.attributeKey, term, termKey, value };
  }

  async function saveJargon(run: (tx: Tx) => Promise<JargonRow>) {
    try {
      return await db.transaction(run);
    } catch (error) {
      if (isUniqueViolation(error, 'listing_jargon_term_uq')) {
        throw new AppError('JARGON_EXISTS', 409, 'That term is in the dictionary already.');
      }
      throw error;
    }
  }

  async function audit(
    tx: Tx,
    actor: Actor,
    action: string,
    id: string,
    before: JargonRow | undefined,
    after: JargonRow | undefined,
  ) {
    const shown = (row: JargonRow | undefined) =>
      row && {
        categoryId: row.categoryId,
        attributeKey: row.attributeKey,
        term: row.term,
        value: row.value,
      };
    await writeAudit(
      tx,
      {
        actor: { type: 'staff', id: actor.userId },
        action,
        aggregate: { type: 'listing_jargon', id },
        ...(before ? { before: shown(before) } : {}),
        ...(after ? { after: shown(after) } : {}),
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );
  }

  return {
    // -----------------------------------------------------------------------------------------
    // Extraction (E1, E2, E5)

    /**
     * A suggestion of a product's details from the seller's own brochure or photos, mapped onto the
     * category's schema. Writes nothing but the gateway's call log (E1).
     */
    async extract(
      orgId: string,
      input: ExtractionInput,
      actor: Actor,
    ): Promise<AiResult<SuggestionView>> {
      const category = await ports.category(input.categoryId);
      if (!category || !category.active) {
        throw new AppError('CATEGORY_UNKNOWN', 422, 'There is no such category.');
      }
      if (!category.leaf) {
        throw new AppError(
          'CATEGORY_NOT_LEAF',
          422,
          'Choose the most specific category: products live in those.',
        );
      }
      const photoIds = [...new Set(input.photoIds ?? [])];
      if (!input.brochureId && photoIds.length === 0) {
        throw new AppError('NO_SOURCE', 422, 'Add the brochure or at least one photo.');
      }
      if (photoIds.length > MAX_EXTRACTION_PHOTOS) {
        throw new AppError('NO_SOURCE', 422, `Add at most ${MAX_EXTRACTION_PHOTOS} photos.`);
      }
      // Switched off (or no gateway): answered before any file is read (G6).
      if (!deps.ai) return NO_AI;
      if (!(await deps.ai.settings(LISTING_EXTRACT_PROMPT.purpose)).enabled) {
        return { ok: false, reason: 'disabled', callId: null };
      }
      const brochure = input.brochureId ? await ports.brochure(orgId, input.brochureId) : undefined;
      if (input.brochureId && !brochure) {
        throw new AppError('BROCHURE_NOT_YOURS', 422, 'Use a brochure you uploaded for this.');
      }
      const photos = await ports.photos(orgId, photoIds);
      if (photoIds.some((id) => !photos.known.has(id))) {
        throw new AppError('PHOTO_NOT_YOURS', 422, 'Use photos you uploaded for this product.');
      }
      if (photos.images.length < photoIds.length) {
        throw new AppError('PHOTO_NOT_READY', 409, 'A photo is still being processed; try again.');
      }
      const entries = await jargonEntries();
      const keys = category.attributes.map((d) => d.key);
      const result = await deps.ai.draft(
        LISTING_EXTRACT_PROMPT,
        {
          category: category.name,
          attributes: category.attributes,
          jargon: jargonShown(entries, category.path, keys),
          note: input.note?.trim() || null,
          photos: photos.images.map((image) => ({ base64: base64(image.bytes) })),
          brochure: brochure ? { base64: base64(brochure) } : null,
        },
        // E4: the call names the organisation and the category a proposal may claim it for.
        { orgKey: orgId, actorRef: actor.userId, subjectRef: listingSubject(orgId, category.id) },
      );
      if (!result.ok) return result;
      const thresholds = photoThresholds();
      const suggestion = mapSuggestion(
        result.draft,
        category.attributes,
        jargonFor(entries, category.path),
        category.id,
        { requireEvidence: settings.at(EXTRACTION_REQUIRE_EVIDENCE) },
      );
      return {
        ok: true,
        meta: result.meta,
        draft: {
          ...suggestion,
          schema: category.attributes,
          photoIssues: photos.images.flatMap((image) => {
            const checks = image.quality ? photoFindings(image.quality, thresholds) : [];
            return checks.length > 0 ? [{ mediaId: image.id, checks }] : [];
          }),
        },
      };
    },

    // -----------------------------------------------------------------------------------------
    // The jargon dictionary (§2)

    jargon: {
      list: (): Promise<JargonRow[]> =>
        db
          .select()
          .from(listingJargon)
          .orderBy(asc(listingJargon.attributeKey), asc(listingJargon.termKey)),

      async create(input: JargonInput, actor: Actor): Promise<JargonRow> {
        const checked = await checkedJargon(input);
        return saveJargon(async (tx) => {
          const now = clock.now();
          const [row] = await tx
            .insert(listingJargon)
            .values({
              id: newId('ljg'),
              ...checked,
              createdBy: actor.userId,
              updatedBy: actor.userId,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(tx, actor, 'listings.jargon.created', row!.id, undefined, row);
          return row!;
        });
      },

      async update(id: string, input: JargonInput, actor: Actor): Promise<JargonRow> {
        const checked = await checkedJargon(input);
        return saveJargon(async (tx) => {
          const [before] = await tx
            .select()
            .from(listingJargon)
            .where(eq(listingJargon.id, id))
            .for('update');
          if (!before) throw new AppError('NOT_FOUND', 404, 'No such entry.');
          const [row] = await tx
            .update(listingJargon)
            .set({ ...checked, updatedBy: actor.userId, updatedAt: clock.now() })
            .where(eq(listingJargon.id, id))
            .returning();
          await audit(tx, actor, 'listings.jargon.updated', id, before, row);
          return row!;
        });
      },

      async remove(id: string, actor: Actor): Promise<void> {
        await db.transaction(async (tx) => {
          const [before] = await tx
            .delete(listingJargon)
            .where(eq(listingJargon.id, id))
            .returning();
          if (!before) throw new AppError('NOT_FOUND', 404, 'No such entry.');
          await audit(tx, actor, 'listings.jargon.deleted', id, before, undefined);
        });
      },
    },

    // -----------------------------------------------------------------------------------------
    // The listing checks (§6)

    /** After offers are saved, synced, priced by Ops or taken down (Commerce's hook). */
    offersChanged: (ids: readonly string[]) =>
      guarded('offers', () => checkOffers([...new Set(ids)])),

    /** After a proposal is sent or decided (Catalogue's hook). */
    proposalChanged: (id: string) => guarded('proposal', () => checkProposal(id)),

    /** After an image's variants and measurements land (Media's hook). */
    photoMeasured: (mediaId: string) =>
      guarded('photo', async () => {
        for (const id of await ports.openProposalsWithPhoto(mediaId)) await checkProposal(id);
      }),

    flags: {
      /** Ops' queue: by status (open by default), oldest first. */
      list: (filter: { status?: FlagStatus; check?: FlagCheck; subjectId?: string }) =>
        db
          .select()
          .from(listingFlags)
          .where(
            and(
              eq(listingFlags.status, filter.status ?? 'open'),
              filter.check ? eq(listingFlags.check, filter.check) : undefined,
              filter.subjectId ? eq(listingFlags.subjectId, filter.subjectId) : undefined,
            ),
          )
          .orderBy(asc(listingFlags.openedAt), asc(listingFlags.id))
          .limit(LIST_LIMIT),

      /** Ops judge a flag needs nothing (L3: it stays dismissed for the same finding). */
      async dismiss(id: string, note: string, actor: Actor): Promise<ListingFlag> {
        return db.transaction(async (tx) => {
          const [current] = await tx
            .select()
            .from(listingFlags)
            .where(eq(listingFlags.id, id))
            .for('update');
          if (!current) throw new AppError('NOT_FOUND', 404, 'No such flag.');
          FLAG.assert(current.status, 'dismissed');
          const now = clock.now();
          const [row] = await tx
            .update(listingFlags)
            .set({
              status: 'dismissed',
              note: note.trim(),
              decidedBy: actor.userId,
              decidedAt: now,
              updatedAt: now,
            })
            .where(eq(listingFlags.id, id))
            .returning();
          await writeAudit(
            tx,
            {
              actor: { type: 'staff', id: actor.userId },
              action: 'listings.flag.dismissed',
              aggregate: { type: 'listing_flag', id },
              before: { status: current.status },
              after: { status: 'dismissed', check: current.check, note: note.trim() },
              ...(actor.requestId ? { requestId: actor.requestId } : {}),
            },
            clock,
          );
          return row!;
        });
      },
    },
  };
}

export type Listings = ReturnType<typeof createListings>;
