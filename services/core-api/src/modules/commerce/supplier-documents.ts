// A supplier's own invoices, credit notes and a dealer's quotations (docs/design/invoice-matching.md
// M6, M8, M9; plan TD-15): recorded by either side of an order (the business's for a
// quotation) with the document's file, read by AI into a draft that keeps its evidence when the
// person asks, kept as a draft until someone of the same side confirms it, fixed once confirmed and
// only withdrawn with a reason. Nothing here issues, credits or matches anything: the match reads
// confirmed documents (invoice-matching.ts), and Payments' invoice stays the only one the platform
// issues (M7).
import type { AiResult } from '@platform/ai';
import { idempotent } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { NO_AI, type AiDrafts } from '../ai';
import type { SettingsReader } from '../settings';
import { CONFIRM_BY_OTHER } from './matching-settings';
import type { CommercePorts } from './ports';
import type { MaterialsOrder } from './schema';
import {
  commerceDocumentExtractions,
  commerceSupplierDocuments,
  type DocumentExtraction,
  type SupplierDocument,
} from './schema-matching';
import type { Actor, OrderStore } from './store';
import {
  SUPPLIER_DOCUMENT_EXTRACT_PROMPT,
  type SupplierDocumentInput,
} from './supplier-document-prompt';
import {
  checkDocument,
  creditBeyondInvoice,
  draftOfPrinted,
  keptAsDrafted,
  type DocumentDraft,
  type DocumentInput,
  type DocumentKind,
  type RecordingSide,
} from './supplier-document-rules';

const t = commerceSupplierDocuments;
const x = commerceDocumentExtractions;
const DAY_MS = 86_400_000;
const LIST_LIMIT = 200;
/** Postgres' unique violation: the same number recorded at once. */
const UNIQUE = '23505';

const notFound = () => new AppError('NOT_FOUND', 404, 'No such document.');
const pgCode = (error: unknown): string | undefined => {
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  return typeof e?.code === 'string'
    ? e.code
    : typeof e?.cause?.code === 'string'
      ? e.cause.code
      : undefined;
};
const exists = () =>
  new AppError('DOCUMENT_EXISTS', 409, 'A document with this number is already on the order.');

/**
 * Where a document belongs: an order the side may act on (with its purchase order's lines and
 * parties), or a business's quotations (no order).
 */
export interface DocumentPlace {
  side: RecordingSide;
  /** The organisation acting: the supplier's, or the business's. */
  orgId: string;
  buyerOrgId: string;
  sellerOrgId: string | null;
  order: MaterialsOrder | null;
  /** The purchase order's line numbers; null for a quotation. */
  lineNos: readonly number[] | null;
  /**
   * FG-23 (off-platform-purchases.md O-I1): an outside order the business's document is for (no
   * platform order, no seller); absent for a platform order's and a quotation.
   */
  outsidePoId?: string | null | undefined;
}

/** What a document is recorded against: a platform order, an outside order, or neither. */
const subjectOf = (place: DocumentPlace): string | null =>
  place.order?.id ?? place.outsidePoId ?? null;

export interface RecordInput extends DocumentInput {
  fileId: string;
  /** M9: the AI reading it was drafted from, by this person, of this file. */
  extractionId?: string | null | undefined;
}

/** What `extract` answers: the reading's id and its draft, or why there is none. */
export interface Extracted {
  extractionId: string;
  draft: DocumentDraft;
}

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function createSupplierDocuments(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: CommercePorts;
  store: OrderStore;
  ai?: AiDrafts | undefined;
}) {
  const { db, clock, settings, ports, store } = deps;
  const target = (id: string) => ({ type: 'supplier_document', id });
  const today = () => new Date(clock.now().getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

  /** Serialises an order's documents with its checks and overrides (invoice-matching.md M12). */
  const lockOrder = (tx: Tx, key: string) =>
    tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.matching:${key}`}))`);

  async function lockDocument(tx: Tx, place: DocumentPlace, id: string) {
    const [row] = await tx.select().from(t).where(eq(t.id, id)).for('update');
    if (!row || !belongs(place, row)) throw notFound();
    return row;
  }

  /** Another side's, another order's or another business's document looks absent (I7). */
  const belongs = (place: DocumentPlace, row: SupplierDocument) =>
    row.buyerOrgId === place.buyerOrgId &&
    (place.outsidePoId
      ? row.outsidePoId === place.outsidePoId
      : place.order
        ? row.orderId === place.order.id
        : row.orderId === null && row.outsidePoId === null && row.kind === 'quotation') &&
    (place.order === null || row.sellerOrgId === place.sellerOrgId);

  const scopeOf = (place: DocumentPlace) => `party:${place.buyerOrgId}`;

  async function extractionFor(
    tx: Tx,
    place: DocumentPlace,
    input: RecordInput,
    actor: Actor,
  ): Promise<DocumentExtraction> {
    const unknown = () =>
      new AppError(
        'EXTRACTION_UNKNOWN',
        422,
        'That reading is not one of yours of this file in the last day, or it was used already.',
      );
    const [row] = await tx.select().from(x).where(eq(x.id, input.extractionId!));
    if (
      !row ||
      row.orgId !== place.orgId ||
      row.side !== place.side ||
      row.createdBy !== actor.id ||
      row.fileId !== input.fileId ||
      row.kind !== input.kind ||
      row.orderId !== (place.order?.id ?? null) ||
      row.outsidePoId !== (place.outsidePoId ?? null) ||
      row.createdAt.getTime() < clock.now().getTime() - DAY_MS
    ) {
      throw unknown();
    }
    const [used] = await tx.select({ id: t.id }).from(t).where(eq(t.extractionId, row.id));
    if (used) throw unknown();
    return row;
  }

  async function get(place: DocumentPlace, id: string): Promise<SupplierDocument> {
    const [row] = await db.select().from(t).where(eq(t.id, id));
    if (!row || !belongs(place, row)) throw notFound();
    return row;
  }

  return {
    /** The order's documents of both sides, newest first, or a business's quotations. */
    async list(place: DocumentPlace, exec: Db | Tx = db): Promise<SupplierDocument[]> {
      const where = place.outsidePoId
        ? and(eq(t.buyerOrgId, place.buyerOrgId), eq(t.outsidePoId, place.outsidePoId))
        : place.order
          ? eq(t.orderId, place.order.id)
          : and(eq(t.buyerOrgId, place.buyerOrgId), eq(t.kind, 'quotation'));
      return exec
        .select()
        .from(t)
        .where(where)
        .orderBy(desc(t.recordedAt), desc(t.id))
        .limit(LIST_LIMIT);
    },

    /**
     * M9: the side's own file read by AI into a draft with its evidence, kept as a reading the
     * person may record from. Switched off, out of quota or refused: no draft, and typing stays
     * open (G6). Another's file, or one that is not a PDF or photo, is refused before the call.
     */
    async extract(
      place: DocumentPlace,
      input: { fileId: string; kind: DocumentKind },
      actor: Actor,
    ): Promise<AiResult<Extracted>> {
      if ((subjectOf(place) === null) !== (input.kind === 'quotation')) {
        throw new AppError(
          'DOCUMENT_INVALID',
          422,
          'A quotation has no order; an invoice has one.',
        );
      }
      if (!deps.ai) return NO_AI;
      if (!(await deps.ai.settings(SUPPLIER_DOCUMENT_EXTRACT_PROMPT.purpose)).enabled) {
        return { ok: false, reason: 'disabled', callId: null };
      }
      const file = await ports.supplierFile?.(place.orgId, input.fileId);
      if (file === 'processing') {
        // A photo is read through its EXIF-free variant only (Media's I5): not before it is made.
        throw new AppError(
          'PHOTO_NOT_READY',
          409,
          'The photo is still being processed; try again.',
        );
      }
      const pdf = file?.contentType === 'application/pdf';
      if (!file || (!pdf && !IMAGE_TYPES.has(file.contentType))) {
        throw new AppError('FILE_INVALID', 422, 'That file is not a document your side uploaded.');
      }
      const base64 = Buffer.from(file.bytes).toString('base64');
      const prompt: SupplierDocumentInput = {
        kind: input.kind,
        file: pdf
          ? { mediaType: 'application/pdf', base64 }
          : {
              mediaType: file.contentType as 'image/jpeg' | 'image/png' | 'image/webp',
              base64,
            },
      };
      const result = await deps.ai.draft(SUPPLIER_DOCUMENT_EXTRACT_PROMPT, prompt, {
        orgKey: place.orgId,
        actorRef: actor.id,
        subjectRef: `supplier_invoice:${input.fileId}`,
      });
      if (!result.ok) return result;
      const draft = draftOfPrinted(result.draft, place.lineNos);
      const id = newId('dex');
      await db.insert(x).values({
        id,
        orgId: place.orgId,
        side: place.side,
        kind: input.kind,
        orderId: place.order?.id ?? null,
        outsidePoId: place.outsidePoId ?? null,
        fileId: input.fileId,
        aiCallId: result.meta.callId,
        aiModel: result.meta.model,
        aiPromptVersion: result.meta.promptVersion,
        draft,
        createdBy: actor.id,
        createdAt: clock.now(),
      });
      return { ok: true, draft: { extractionId: id, draft }, meta: result.meta };
    },

    /**
     * M6, M9: a draft recorded by the side, with its file (taken), the reading it began as and
     * the fields kept as drafted. One live number per order and kind (409 `DOCUMENT_EXISTS`); a
     * credit note names the order's confirmed captured invoice and never credits more of a line.
     */
    async record(
      place: DocumentPlace,
      input: RecordInput,
      key: string | undefined,
      actor: Actor,
    ): Promise<SupplierDocument> {
      const checked = checkDocument(
        input,
        place.lineNos === null ? null : new Set(place.lineNos),
        today(),
      );
      const owned = (await ports.supplierFiles?.(place.orgId, [input.fileId])) ?? new Set();
      if (!owned.has(input.fileId)) {
        throw new AppError('FILE_INVALID', 422, 'That file is not a document your side uploaded.');
      }
      const scope = `supplierDocument:${place.orgId}:${subjectOf(place) ?? 'quotations'}`;
      try {
        const result = await idempotent(db, { scope, key, request: input, clock }, async (exec) => {
          const tx = exec as Tx;
          await lockOrder(tx, subjectOf(place) ?? place.buyerOrgId);
          if (checked.kind === 'credit_note') {
            if (!input.againstId) {
              throw new AppError(
                'DOCUMENT_INVALID',
                422,
                'Name the invoice a credit note credits.',
              );
            }
            const [invoice] = await tx.select().from(t).where(eq(t.id, input.againstId));
            if (
              !invoice ||
              !belongs(place, invoice) ||
              invoice.kind !== 'invoice' ||
              invoice.status !== 'confirmed'
            ) {
              throw new AppError(
                'DOCUMENT_INVALID',
                422,
                'A credit note credits a confirmed invoice of the same order.',
              );
            }
            // Under the order's lock: the invoice's other live credit notes count too.
            const others = await tx
              .select({ lines: t.lines })
              .from(t)
              .where(and(eq(t.againstId, invoice.id), inArray(t.status, ['draft', 'confirmed'])));
            const beyond = creditBeyondInvoice(
              checked.lines,
              invoice.lines,
              others.flatMap((o) => o.lines),
            );
            if (beyond !== null) {
              throw new AppError(
                'DOCUMENT_INVALID',
                422,
                `Order line ${beyond} is credited beyond what its invoice billed, with its other credit notes.`,
              );
            }
          } else if (input.againstId) {
            throw new AppError('DOCUMENT_INVALID', 422, 'Only a credit note names an invoice.');
          }
          if (place.order) {
            const [taken] = await tx
              .select({ id: t.id })
              .from(t)
              .where(
                and(
                  eq(t.orderId, place.order.id),
                  eq(t.kind, checked.kind),
                  eq(t.numberKey, checked.numberKey),
                  ne(t.status, 'withdrawn'),
                ),
              );
            if (taken) throw exists();
          } else if (place.outsidePoId) {
            const [taken] = await tx
              .select({ id: t.id })
              .from(t)
              .where(
                and(
                  eq(t.outsidePoId, place.outsidePoId),
                  eq(t.kind, checked.kind),
                  eq(t.numberKey, checked.numberKey),
                  ne(t.status, 'withdrawn'),
                ),
              );
            if (taken) throw exists();
          }
          const reading = input.extractionId ? await extractionFor(tx, place, input, actor) : null;
          const now = clock.now();
          const [row] = await tx
            .insert(t)
            .values({
              id: newId('sdc'),
              kind: checked.kind,
              orderId: place.order?.id ?? null,
              outsidePoId: place.outsidePoId ?? null,
              buyerOrgId: place.buyerOrgId,
              sellerOrgId: place.sellerOrgId,
              recordedSide: place.side,
              againstId: checked.kind === 'credit_note' ? input.againstId! : null,
              number: checked.number,
              numberKey: checked.numberKey,
              issuedOn: checked.issuedOn,
              validUntil: checked.validUntil,
              supplierGstin: checked.supplierGstin,
              supplierName: checked.supplierName,
              lines: checked.lines,
              freightPaise: checked.freightPaise,
              freightGstPaise: checked.freightGstPaise,
              roundOffPaise: checked.roundOffPaise,
              totalPaise: checked.totalPaise,
              fileId: input.fileId,
              extractionId: reading?.id ?? null,
              aiModel: reading?.aiModel ?? null,
              aiPromptVersion: reading?.aiPromptVersion ?? null,
              aiFields: reading ? keptAsDrafted(checked, reading.draft) : null,
              evidence: reading?.draft ?? null,
              status: 'draft',
              recordedBy: actor.id,
              recordedAt: now,
              requestKey: key ?? null,
              version: 1,
              updatedAt: now,
            })
            .returning();
          await store.audit(tx, actor, 'commerce.supplier_document.recorded', target(row!.id), {
            kind: row!.kind,
            orderId: row!.orderId,
            side: row!.recordedSide,
            drafted: reading !== null,
          });
          return { status: 201, body: { id: row!.id } };
        });
        return get(place, result.body.id);
      } catch (error) {
        if (pgCode(error) === UNIQUE) throw exists();
        throw error;
      }
    },

    get,

    /**
     * M6: a draft confirmed by its own side, on the version seen; with `confirm_by_other` not by
     * the person who recorded it (403 `SELF_CONFIRM`). A credit note's invoice must still stand.
     */
    async confirm(
      place: DocumentPlace,
      id: string,
      version: number,
      actor: Actor,
    ): Promise<SupplierDocument> {
      return db.transaction(async (tx) => {
        await lockOrder(tx, subjectOf(place) ?? place.buyerOrgId);
        const row = await lockDocument(tx, place, id);
        if (row.recordedSide !== place.side) throw notFound();
        if (row.status !== 'draft') {
          throw new AppError('DOCUMENT_NOT_DRAFT', 409, 'Only a draft is confirmed.');
        }
        if (row.version !== version) {
          throw new AppError('DOCUMENT_CHANGED', 409, 'The document changed; read it again.');
        }
        if (
          settings.at(CONFIRM_BY_OTHER, clock.now(), scopeOf(place)) &&
          row.recordedBy === actor.id
        ) {
          throw new AppError(
            'SELF_CONFIRM',
            403,
            'Someone other than who recorded it confirms this document.',
          );
        }
        if (row.againstId) {
          const [invoice] = await tx.select().from(t).where(eq(t.id, row.againstId));
          if (invoice?.status !== 'confirmed') {
            throw new AppError('DOCUMENT_INVALID', 422, 'The invoice it credits was withdrawn.');
          }
        }
        const now = clock.now();
        const [next] = await tx
          .update(t)
          .set({
            status: 'confirmed',
            confirmedBy: actor.id,
            confirmedAt: now,
            version: row.version + 1,
            updatedAt: now,
          })
          .where(eq(t.id, row.id))
          .returning();
        await store.audit(tx, actor, 'commerce.supplier_document.confirmed', target(row.id), {
          kind: row.kind,
          orderId: row.orderId,
          side: row.recordedSide,
        });
        return next!;
      });
    },

    /**
     * M6: a draft or a confirmed document withdrawn by its own side, with a reason; an invoice
     * with a live credit note against it waits for that note first (409 `DOCUMENT_CREDITED`).
     */
    async withdraw(
      place: DocumentPlace,
      id: string,
      input: { version: number; reason: string },
      actor: Actor,
    ): Promise<SupplierDocument> {
      return db.transaction(async (tx) => {
        await lockOrder(tx, subjectOf(place) ?? place.buyerOrgId);
        const row = await lockDocument(tx, place, id);
        if (row.recordedSide !== place.side) throw notFound();
        if (row.status === 'withdrawn') {
          throw new AppError('DOCUMENT_WITHDRAWN', 409, 'The document was withdrawn already.');
        }
        if (row.version !== input.version) {
          throw new AppError('DOCUMENT_CHANGED', 409, 'The document changed; read it again.');
        }
        const [credited] = await tx
          .select({ id: t.id })
          .from(t)
          .where(and(eq(t.againstId, row.id), inArray(t.status, ['draft', 'confirmed'])));
        if (credited) {
          throw new AppError(
            'DOCUMENT_CREDITED',
            409,
            'A credit note against this invoice stands; withdraw it first.',
          );
        }
        const now = clock.now();
        const [next] = await tx
          .update(t)
          .set({
            status: 'withdrawn',
            withdrawnBy: actor.id,
            withdrawnAt: now,
            withdrawReason: input.reason,
            version: row.version + 1,
            updatedAt: now,
          })
          .where(eq(t.id, row.id))
          .returning();
        await store.audit(tx, actor, 'commerce.supplier_document.withdrawn', target(row.id), {
          kind: row.kind,
          orderId: row.orderId,
          side: row.recordedSide,
          from: row.status,
        });
        return next!;
      });
    },
  };
}

export type SupplierDocuments = ReturnType<typeof createSupplierDocuments>;
