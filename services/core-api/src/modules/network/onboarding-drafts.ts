// Applications started on WhatsApp (docs/design/whatsapp-onboarding.md §2.2, §3.3, W1–W4, W6):
// Comms saves a flow's answers as a draft, adds its document photos (into Media) and asks for a
// one-time link; the person who opens it, signed in, claims the draft; their app's form is filled
// from it; and saving the application through its own route marks it applied, in the same
// transaction. A draft is never an application and carries no consent; its PAN is sealed, and a
// draft that ends (applied, discarded, expired) keeps no personal data.
import { createHash, randomBytes } from 'node:crypto';
import { createSealer, keyedHash, writeAudit } from '@platform/db-kit';
import { AppError, newId, normaliseContact, stateMachine, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNull, lte } from 'drizzle-orm';
import { networkOnboardingDrafts, type DraftDocument, type DraftStatus } from './draft-schema';
import type { BusinessType, GstClassification, PartyKind, Profession } from './rules';
import { isUniqueViolation, type Actor, type NetworkKeys } from './store';

type Row = typeof networkOnboardingDrafts.$inferSelect;
/** A draft as its person and the routes see it: the PAN opened, the secrets left out. */
export type OnboardingDraft = Omit<Row, 'panEnc' | 'tokenHash' | 'phoneHash'> & { pan: string };

/** What Comms sends from a finished flow. */
export interface DraftInput {
  kind: PartyKind;
  phone: string;
  conversationRef: string;
  /** The flow it came from: the same flow again keeps the draft's documents and link. */
  flowRef?: string | null | undefined;
  displayName: string;
  legalName: string;
  businessType: BusinessType;
  gstClassification: GstClassification;
  pan: string;
  gstin?: string | null | undefined;
  trades: string[];
  servicePincodes: string[];
  profession?: Profession | null | undefined;
}

/** Media's part: a provider's file checked and kept, and moving it to the business (W6). */
export interface DraftMedia {
  ingest(input: {
    purpose: 'kyc_document';
    bytes: Uint8Array;
    contentType: string;
    createdBy: string;
  }): Promise<{ id: string }>;
  assignOwner(ids: readonly string[], orgId: string): Promise<number>;
}

export const DRAFT = stateMachine<DraftStatus>('onboarding draft', {
  open: ['claimed', 'discarded', 'expired'],
  claimed: ['applied', 'discarded', 'expired'],
  applied: [],
  discarded: [],
  expired: [],
});

/** Q4: a draft lives as long as its documents may (the `kyc_document` retention); a link a week. */
export const DRAFT_DAYS = 30;
export const LINK_DAYS = 7;
export const MAX_DRAFT_DOCUMENTS = 4;
const DAY_MS = 86_400_000;
const SWEEP_BATCH = 100;
/** Who Media records as a draft document's maker: the WhatsApp channel, not a person. */
const INGESTED_BY = 'whatsapp';
/** What an ended draft keeps of its person: nothing (W4). A GSTIN carries the PAN. */
const ERASED = {
  panEnc: null,
  gstin: null,
  legalName: null,
  displayName: null,
  tokenHash: null,
  tokenExpiresAt: null,
} satisfies Partial<Row>;
const ENDED: readonly DraftStatus[] = ['applied', 'discarded', 'expired'];

const notFound = () => new AppError('DRAFT_NOT_FOUND', 404, 'No such application draft.');
const linkInvalid = () =>
  new AppError(
    'DRAFT_LINK_INVALID',
    404,
    'This link has expired or was replaced. Start again on WhatsApp for a new one.',
  );
const notOpen = () =>
  new AppError('DRAFT_NOT_OPEN', 409, 'This draft was already taken up or has ended.');
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export function createOnboardingDrafts(deps: {
  db: Db;
  clock: Clock;
  keys: NetworkKeys;
  media: DraftMedia;
}) {
  const { db, clock } = deps;
  const sealer = createSealer(deps.keys.dataKey);

  const view = ({ panEnc, tokenHash: _t, phoneHash: _p, ...row }: Row): OnboardingDraft => ({
    ...row,
    pan: panEnc ? sealer.open(panEnc) : '',
  });

  const audit = (tx: Tx, actor: Actor, row: Row, action: string) =>
    writeAudit(
      tx,
      {
        actor: actor.id ? { type: actor.type, id: actor.id } : { type: actor.type },
        action: `network.onboarding_draft.${action}`,
        aggregate: { type: 'onboarding_draft', id: row.id },
        // No PAN, GSTIN or names: the kind, the state and how many documents.
        after: { kind: row.kind, status: row.status, documents: row.documents.length },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  async function lock(tx: Tx, id: string): Promise<Row> {
    const [row] = await tx
      .select()
      .from(networkOnboardingDrafts)
      .where(eq(networkOnboardingDrafts.id, id))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  /** A transition, audited; an ending one erases the draft's personal data (W4). */
  async function move(tx: Tx, row: Row, to: DraftStatus, set: Partial<Row>, actor: Actor) {
    DRAFT.assert(row.status, to);
    const [updated] = await tx
      .update(networkOnboardingDrafts)
      .set({
        ...set,
        ...(ENDED.includes(to) ? ERASED : {}),
        status: to,
        version: row.version + 1,
        updatedAt: clock.now(),
      })
      .where(eq(networkOnboardingDrafts.id, row.id))
      .returning();
    await audit(tx, actor, updated!, to);
    return updated!;
  }

  /** The caller's claimed, unexpired draft (the person's own), locked when `forUpdate`. */
  async function claimedBy(exec: Db | Tx, id: string, userId: string, forUpdate = false) {
    const query = exec
      .select()
      .from(networkOnboardingDrafts)
      .where(eq(networkOnboardingDrafts.id, id));
    const [row] = forUpdate ? await query.for('update') : await query;
    if (
      !row ||
      row.status !== 'claimed' ||
      row.claimedBy !== userId ||
      row.expiresAt.getTime() <= clock.now().getTime()
    ) {
      throw notFound();
    }
    return row;
  }

  const kindMismatch = (row: Row) =>
    new AppError(
      'DRAFT_KIND_MISMATCH',
      409,
      `This draft is for a ${row.kind.replace('_', ' ')} application.`,
    );

  /** An open draft that Comms may still change; an ended one is not found. */
  async function openDraft(tx: Tx, id: string) {
    const row = await lock(tx, id);
    if (row.status !== 'open') throw notOpen();
    return row;
  }

  /**
   * After the save committed: the applied draft's documents become the business's (W6). Safe to
   * repeat; the job retries any left (`settleDocuments`).
   */
  async function assignDocuments(id: string): Promise<void> {
    const [row] = await db
      .select()
      .from(networkOnboardingDrafts)
      .where(eq(networkOnboardingDrafts.id, id));
    if (!row || row.status !== 'applied' || row.documentsAssignedAt || !row.appliedOrgId) {
      return;
    }
    await deps.media.assignOwner(
      row.documents.map((d) => d.mediaId),
      row.appliedOrgId,
    );
    await db
      .update(networkOnboardingDrafts)
      .set({ documentsAssignedAt: clock.now() })
      .where(eq(networkOnboardingDrafts.id, id));
  }

  return {
    /**
     * Comms: the open draft for this number and kind, with the flow's answers. The same flow saved
     * again (a retried hand-over) updates it; a new flow (the application started again) discards
     * it, documents and link with it, and opens a new one.
     */
    async save(input: DraftInput, actor: Actor): Promise<OnboardingDraft> {
      const phone = normaliseContact('phone', input.phone);
      if (!phone) throw new AppError('PHONE_INVALID', 422, 'Not a valid phone number.');
      const hash = keyedHash(deps.keys.hmacKey, phone);
      const now = clock.now();
      const flowRef = input.flowRef ?? null;
      const answers = {
        conversationRef: input.conversationRef,
        flowRef,
        displayName: input.displayName.trim(),
        legalName: input.legalName.trim(),
        businessType: input.businessType,
        gstClassification: input.gstClassification,
        panEnc: sealer.seal(input.pan),
        gstin: input.gstClassification === 'registered' ? (input.gstin ?? null) : null,
        trades: input.kind === 'vendor' ? [...new Set(input.trades)] : [],
        servicePincodes: input.kind === 'vendor' ? [...new Set(input.servicePincodes)] : [],
        profession: input.kind === 'trade_buyer' ? (input.profession ?? null) : null,
      };
      const attempt = () =>
        db.transaction(async (tx) => {
          const [current] = await tx
            .select()
            .from(networkOnboardingDrafts)
            .where(
              and(
                eq(networkOnboardingDrafts.kind, input.kind),
                eq(networkOnboardingDrafts.phoneHash, hash),
                eq(networkOnboardingDrafts.status, 'open'),
              ),
            )
            .for('update');
          if (current && flowRef !== null && current.flowRef === flowRef) {
            const [row] = await tx
              .update(networkOnboardingDrafts)
              .set({ ...answers, version: current.version + 1, updatedAt: now })
              .where(eq(networkOnboardingDrafts.id, current.id))
              .returning();
            await audit(tx, actor, row!, 'updated');
            return view(row!);
          }
          // Started again: the old draft's documents and link do not carry over.
          if (current) await move(tx, current, 'discarded', {}, actor);
          const [row] = await tx
            .insert(networkOnboardingDrafts)
            .values({
              id: newId('obd'),
              kind: input.kind,
              status: 'open',
              phoneHash: hash,
              ...answers,
              documents: [],
              expiresAt: new Date(now.getTime() + DRAFT_DAYS * DAY_MS),
              version: 1,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(tx, actor, row!, 'open');
          return view(row!);
        });
      try {
        return await attempt();
      } catch (error) {
        // The same flow saved twice at once: the second updates the first's draft.
        if (isUniqueViolation(error)) return attempt();
        throw error;
      }
    },

    /**
     * Comms: one document photo or PDF, checked by Media as an upload is (W6). The same provider
     * file twice is taken once (`replayed`); past four, refused.
     */
    async addDocument(
      id: string,
      input: { sourceRef: string; contentType: string; bytes: Uint8Array },
      actor: Actor,
    ): Promise<{ mediaId: string; replayed: boolean }> {
      const [before] = await db
        .select()
        .from(networkOnboardingDrafts)
        .where(eq(networkOnboardingDrafts.id, id));
      if (!before) throw notFound();
      const seen = before.documents.find((d) => d.sourceRef === input.sourceRef);
      if (seen) return { mediaId: seen.mediaId, replayed: true };
      if (before.status !== 'open') throw notOpen();
      if (before.documents.length >= MAX_DRAFT_DOCUMENTS) {
        throw new AppError('DRAFT_DOCUMENTS_FULL', 409, 'A draft keeps at most four documents.');
      }
      // Media checks the type, size and first bytes before anything is recorded here.
      const stored = await deps.media.ingest({
        purpose: 'kyc_document',
        bytes: input.bytes,
        contentType: input.contentType,
        createdBy: INGESTED_BY,
      });
      return db.transaction(async (tx) => {
        const row = await openDraft(tx, id);
        const again = row.documents.find((d) => d.sourceRef === input.sourceRef);
        if (again) return { mediaId: again.mediaId, replayed: true };
        if (row.documents.length >= MAX_DRAFT_DOCUMENTS) {
          throw new AppError('DRAFT_DOCUMENTS_FULL', 409, 'A draft keeps at most four documents.');
        }
        const document: DraftDocument = {
          mediaId: stored.id,
          sourceRef: input.sourceRef,
          contentType: input.contentType,
          at: clock.now().toISOString(),
        };
        const [updated] = await tx
          .update(networkOnboardingDrafts)
          .set({
            documents: [...row.documents, document],
            version: row.version + 1,
            updatedAt: clock.now(),
          })
          .where(eq(networkOnboardingDrafts.id, id))
          .returning();
        await audit(tx, actor, updated!, 'document_added');
        return { mediaId: stored.id, replayed: false };
      });
    },

    /** Comms: a new one-time link for an open draft; the old one stops working (W3). */
    async handover(id: string, actor: Actor): Promise<{ token: string; expiresAt: Date }> {
      const token = randomBytes(32).toString('base64url');
      const expiresAt = new Date(clock.now().getTime() + LINK_DAYS * DAY_MS);
      await db.transaction(async (tx) => {
        const row = await openDraft(tx, id);
        const [updated] = await tx
          .update(networkOnboardingDrafts)
          .set({
            tokenHash: tokenHash(token),
            tokenExpiresAt: expiresAt,
            version: row.version + 1,
            updatedAt: clock.now(),
          })
          .where(eq(networkOnboardingDrafts.id, id))
          .returning();
        await audit(tx, actor, updated!, 'link_issued');
      });
      return { token, expiresAt };
    },

    /**
     * Comms: the flow ended without its link (stopped, or the hand-over failed): an open draft is
     * discarded and keeps nothing. A draft its person already claimed is theirs and stays.
     */
    async discardOpen(id: string, actor: Actor): Promise<DraftStatus> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(networkOnboardingDrafts)
          .where(eq(networkOnboardingDrafts.id, id))
          .for('update');
        if (!row) throw notFound();
        if (row.status !== 'open') return row.status;
        return (await move(tx, row, 'discarded', {}, actor)).status;
      });
    },

    /** The link opened by a signed-in person: the draft becomes theirs, once (W3). */
    async claim(token: string, userId: string, actor: Actor): Promise<OnboardingDraft> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(networkOnboardingDrafts)
          .where(eq(networkOnboardingDrafts.tokenHash, tokenHash(token)))
          .for('update');
        const now = clock.now().getTime();
        if (
          !row ||
          !row.tokenExpiresAt ||
          row.tokenExpiresAt.getTime() <= now ||
          row.expiresAt.getTime() <= now ||
          (row.status !== 'open' && row.status !== 'claimed')
        ) {
          throw linkInvalid();
        }
        if (row.status === 'claimed') {
          if (row.claimedBy === userId) return view(row);
          throw new AppError(
            'DRAFT_CLAIMED',
            409,
            'Someone else opened this link first. Ask for a new one on WhatsApp.',
          );
        }
        const claimed = await move(
          tx,
          row,
          'claimed',
          { claimedBy: userId, claimedAt: clock.now() },
          actor,
        );
        return view(claimed);
      });
    },

    /** The caller's claimed draft, to fill their form. */
    async mine(id: string, userId: string): Promise<OnboardingDraft> {
      return view(await claimedBy(db, id, userId));
    },

    async discard(id: string, userId: string, actor: Actor): Promise<void> {
      await db.transaction(async (tx) => {
        const row = await claimedBy(tx, id, userId, true);
        await move(tx, row, 'discarded', {}, actor);
      });
    },

    /** Before an application is saved with it: the caller's, and of the organisation's kind. */
    async assertUsable(id: string, userId: string, kind: PartyKind): Promise<void> {
      const row = await claimedBy(db, id, userId);
      if (row.kind !== kind) throw kindMismatch(row);
    },

    /**
     * Inside the application's own save (W2): checked again under its lock and marked applied in
     * the same transaction, so the application and the draft's end commit together or not at all.
     */
    async applyIn(
      tx: Tx,
      id: string,
      orgId: string,
      userId: string,
      kind: PartyKind,
      actor: Actor,
    ): Promise<void> {
      const row = await claimedBy(tx, id, userId, true);
      if (row.kind !== kind) throw kindMismatch(row);
      await move(tx, row, 'applied', { appliedOrgId: orgId, appliedAt: clock.now() }, actor);
    },

    assignDocuments,

    /** The job: applied drafts whose documents were not moved yet. Returns how many moved. */
    async settleDocuments(): Promise<number> {
      const due = await db
        .select({ id: networkOnboardingDrafts.id })
        .from(networkOnboardingDrafts)
        .where(
          and(
            eq(networkOnboardingDrafts.status, 'applied'),
            isNull(networkOnboardingDrafts.documentsAssignedAt),
          ),
        )
        .limit(SWEEP_BATCH);
      for (const { id } of due) await assignDocuments(id);
      return due.length;
    },

    /** The documents of drafts applied to this business, oldest first (Ops' party page). */
    async documentsOf(orgId: string): Promise<DraftDocument[]> {
      const rows = await db
        .select({ documents: networkOnboardingDrafts.documents })
        .from(networkOnboardingDrafts)
        .where(
          and(
            eq(networkOnboardingDrafts.appliedOrgId, orgId),
            eq(networkOnboardingDrafts.status, 'applied'),
          ),
        )
        .orderBy(asc(networkOnboardingDrafts.appliedAt));
      return rows.flatMap((r) => r.documents);
    },

    /** Q4: open and claimed drafts past 30 days end and keep nothing; returns how many. */
    async expire(): Promise<number> {
      return db.transaction(async (tx) => {
        const due = await tx
          .select()
          .from(networkOnboardingDrafts)
          .where(
            and(
              inArray(networkOnboardingDrafts.status, ['open', 'claimed']),
              lte(networkOnboardingDrafts.expiresAt, clock.now()),
            ),
          )
          .orderBy(asc(networkOnboardingDrafts.expiresAt))
          .limit(SWEEP_BATCH)
          .for('update', { skipLocked: true });
        for (const row of due) await move(tx, row, 'expired', {}, { type: 'system' });
        return due.length;
      });
    },
  };
}

export type OnboardingDrafts = ReturnType<typeof createOnboardingDrafts>;
