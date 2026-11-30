// A BOQ's rows coming in and corrected (docs/design/boq.md §4, B1, B6, B7; TD-02): made from an
// upload's first batch (with its declared total and its kept file), a template or a board; an
// upload's later batches appended in order, a retried batch taken once; and a row's values
// corrected by the buyer, each correction kept with its before and after, the row matched again
// when its words or size change. A BOQ is its maker's, or a business's and perhaps for one of its
// sites (B11). Matching runs before the transaction (ADR-0023).
import type { IdempotencyTx } from '@platform/db-kit';
import { AppError, newId } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { asc, count, eq, sql } from 'drizzle-orm';
import {
  checkBoqRows,
  MAX_BOQ_NAME,
  type BoqRow,
  type BoqRowInput,
  type BoqSource,
} from './boq-rules';
import {
  batchStart,
  changesMatch,
  checkBatch,
  correctRow,
  flagsOf,
  sameBatch,
  withDuplicates,
  type BoqCorrection,
  type CorrectionDiff,
  type ReadRow,
} from './boq-source-rules';
import { boqInvalid, quantitiesOf, type BoqCore, type BoqDeps } from './boq-core';
import { ownerFor, ownerKey, ownerOf, type BoqAccess, type BoqOwner } from './boq-owners';
import { commerceBoqCorrections, commerceBoqImports, type BoqImport } from './schema-boqs';
import { BOQ_BATCH_ROWS, BOQ_CORRECTIONS, BOQ_ROWS, BOQ_SOURCE_RETENTION } from './settings';
import type { Actor } from './store';

const DAY_MS = 86_400_000;

export interface NewBoq {
  name: string;
  rows?: BoqRowInput[] | undefined;
  templateKey?: string | undefined;
  boardId?: string | undefined;
  /** An upload's total rows when it comes in batches (§4, B6); the first batch is `rows`. */
  expectedRows?: number | undefined;
  /** The uploaded file, a `boq_source` upload of the buyer's (B6). */
  sourceMediaId?: string | undefined;
  /** B11: the business it is for, the buyer's active organisation; none for their own. */
  orgId?: string | undefined;
  /** B11: the business's open site it is for (purchasing.md P2). */
  contextId?: string | undefined;
}

/** B11: whose a new BOQ is, and the business's site it is for. */
export interface BoqPlace {
  owner: BoqOwner;
  buyerOrgId: string | null;
  procurementContextId: string | null;
}

export interface PreparedBoq extends BoqPlace {
  id: string;
  /** Who made it: the owner of a personal BOQ, a business's member otherwise. */
  customerId: string;
  name: string;
  source: BoqSource;
  sourceRef: string | null;
  rows: BoqRow[];
  expectedRows: number | null;
  sourceMediaId: string | null;
}

export interface NewBatch {
  /** The batch's first row number: the rows kept + 1, or a replay's own start. */
  fromRowNo: number;
  rows: BoqRowInput[];
}

export type PreparedBatch =
  | { kind: 'replay'; boq: BoqImport }
  | { kind: 'append'; read: BoqImport; fromRowNo: number; rows: BoqRow[] };

const batchGap = (nextRowNo: number) =>
  new AppError('BOQ_BATCH_GAP', 409, `Send the rows from row ${nextRowNo} on.`, { nextRowNo });
const batchConflict = (from: number, n: number) =>
  new AppError(
    'BOQ_BATCH_CONFLICT',
    409,
    `Rows ${from} to ${from + n - 1} were sent before with other content; send the same file.`,
  );
const sourceTaken = () =>
  new AppError('BOQ_SOURCE_TAKEN', 409, 'That file is kept with another BOQ already.');

export function createBoqIntake(deps: BoqDeps, core: BoqCore) {
  const { db, clock, settings, store } = deps;
  const { boq } = core;
  const limits = () => ({
    maxRows: settings.at(BOQ_ROWS),
    batchRows: settings.at(BOQ_BATCH_ROWS),
  });

  /** The rows a BOQ starts from: given, a template's rooms, or a board's items (one each). */
  async function inputsOf(customerId: string, input: NewBoq) {
    const given = [input.rows, input.templateKey, input.boardId].filter((v) => v !== undefined);
    if (given.length !== 1) throw boqInvalid('Give rows, a template or a board: one of them.');
    if (input.rows) return { source: 'upload' as const, sourceRef: null, rows: input.rows };
    if (input.expectedRows !== undefined || input.sourceMediaId !== undefined) {
      throw boqInvalid('Only an upload comes in batches or keeps its file.');
    }
    if (input.templateKey) {
      const template = (await boq.boqTemplates()).find((t) => t.key === input.templateKey);
      if (!template) throw boqInvalid('There is no such BOQ template.');
      return {
        source: 'template' as const,
        sourceRef: template.key,
        rows: template.rooms.flatMap(({ room, rows }) => rows.map((r) => ({ ...r, room }))),
      };
    }
    const items = await boq.boardItems(customerId, input.boardId!);
    if (!items) throw new AppError('NOT_FOUND', 404, 'No such board.');
    return {
      source: 'board' as const,
      sourceRef: input.boardId!,
      // A saved variant's SKU is in the item, so it matches exactly (§5.1).
      rows: items.map((item) => ({
        item: item.sku ? `${item.title} ${item.sku}` : item.title,
        quantity: '1',
        unit: 'nos',
      })),
    };
  }

  /** B6: whether another BOQ already keeps this file (one BOQ per file, a unique index too). */
  async function sourceKept(exec: Db | Tx, mediaId: string): Promise<boolean> {
    const [row] = await exec
      .select({ id: commerceBoqImports.id })
      .from(commerceBoqImports)
      .where(eq(commerceBoqImports.sourceMediaId, mediaId));
    return row !== undefined;
  }

  /**
   * B6: the file the BOQ will keep: the buyer's own live `boq_source` upload that no other BOQ
   * keeps; refused otherwise. Only read here: the file is kept once the BOQ is (`keepSource`).
   * Without Media wired, none is kept.
   */
  async function sourceFor(customerId: string, mediaId: string | undefined) {
    if (!mediaId || !boq.ownsSource || !boq.keepSource) return null;
    if (!(await boq.ownsSource(customerId, mediaId))) {
      throw new AppError('BOQ_SOURCE_INVALID', 422, 'That file is not one you uploaded for a BOQ.');
    }
    if (await sourceKept(db, mediaId)) throw sourceTaken();
    return mediaId;
  }

  /** The corrections a BOQ has had (B7), oldest first. */
  async function correctionsOf(boqId: string) {
    return db
      .select()
      .from(commerceBoqCorrections)
      .where(eq(commerceBoqCorrections.boqId, boqId))
      .orderBy(asc(commerceBoqCorrections.correctedAt), asc(commerceBoqCorrections.id));
  }

  /**
   * B7: the row after a correction: matched again when its words or size changed; converted again
   * when its quantity or unit did; else its match and quantities (perhaps the buyer's) stand.
   */
  async function rowAfter(row: BoqRow, values: ReadRow, diff: CorrectionDiff): Promise<BoqRow> {
    // A heading given its quantity names a product now, and a PDF draft the buyer saved may be
    // used now: neither was matched (B7, B9).
    const wasHeading = flagsOf(row).includes('heading') && !values.review.includes('heading');
    const wasDraft = flagsOf(row).includes('pdf_draft') && !values.review.includes('pdf_draft');
    if (changesMatch(diff) || wasHeading || wasDraft) {
      return (await core.matchRead([{ ...values, rowNo: row.rowNo }]))[0]!;
    }
    const next: BoqRow = { ...row, ...values };
    const reconvert = 'quantity' in diff.after || 'unit' in diff.after;
    if (!reconvert || next.match.status !== 'matched' || !next.match.variantId) return next;
    const [variant] = await boq.variants([next.match.variantId]);
    // Off sale meanwhile: nothing to convert against; the cart reports it (B5).
    if (!variant) return { ...next, cartQuantity: null, conversion: null, conversionDetail: null };
    return { ...next, ...quantitiesOf(next, variant, core.wastage()) };
  }

  /** A BOQ's name, trimmed; refused outside 1–80 characters. */
  function nameOf(given: string): string {
    const name = given.trim();
    if (name.length < 1 || name.length > MAX_BOQ_NAME) {
      throw boqInvalid(`Name the BOQ in 1 to ${MAX_BOQ_NAME} characters.`);
    }
    return name;
  }

  /**
   * B11: a new BOQ's owner: the buyer, or the business named, which must be their active
   * organisation and let them prepare its purchases (403); its site the business's open one (422).
   */
  async function placeFor(
    access: BoqAccess,
    orgId: string | undefined,
    contextId: string | undefined,
  ): Promise<BoqPlace> {
    const owner = ownerFor(access, orgId, 'prepare');
    if (owner.kind === 'person') {
      if (contextId !== undefined)
        throw boqInvalid("Only a business's BOQ is for one of its sites.");
      return { owner, buyerOrgId: null, procurementContextId: null };
    }
    if (contextId !== undefined) await deps.contexts.openOf(owner.orgId, contextId);
    return { owner, buyerOrgId: owner.orgId, procurementContextId: contextId ?? null };
  }

  return {
    correctionsOf,
    nameOf,
    placeFor,

    /**
     * B6, B9: a file a new BOQ may be made from: none other keeps it (one BOQ per file). Asked
     * before the AI reads a PDF, so a retry after the BOQ was made spends no call.
     */
    async assertSourceFree(mediaId: string): Promise<void> {
      if (await sourceKept(db, mediaId)) throw sourceTaken();
    },

    /**
     * B9: a PDF's draft rows (boq-pdf.ts), read by the AI on the server: made whole within the row
     * limit (they never cross the network, so they come in no batches), each read by B7's rules
     * and left unmatched until the buyer saves it; the file is the PDF they were read from.
     */
    async preparePdf(
      customerId: string,
      place: BoqPlace,
      name: string,
      rows: readonly BoqRowInput[],
      mediaId: string,
    ): Promise<PreparedBoq> {
      checkBoqRows(rows, limits().maxRows);
      return {
        ...place,
        id: newId('boq'),
        customerId,
        name: nameOf(name),
        source: 'upload',
        sourceRef: null,
        rows: withDuplicates(await core.match(rows)),
        expectedRows: null,
        sourceMediaId: mediaId,
      };
    },

    /** B1, B6, §5: the first batch read and matched by the rules, before the transaction. */
    async prepare(access: BoqAccess, input: NewBoq): Promise<PreparedBoq> {
      const { customerId } = access;
      const name = nameOf(input.name);
      const place = await placeFor(access, input.orgId, input.contextId);
      await core.checkRoom(db, place.owner);
      const { source, sourceRef, rows } = await inputsOf(customerId, input);
      const expectedRows = input.expectedRows ?? null;
      if (source === 'upload') checkBatch(0, rows.length, expectedRows, limits());
      checkBoqRows(rows, limits().maxRows);
      const matchedRows = withDuplicates(await core.match(rows));
      return {
        ...place,
        id: newId('boq'),
        customerId,
        name,
        source,
        sourceRef,
        rows: matchedRows,
        expectedRows,
        sourceMediaId: await sourceFor(customerId, input.sourceMediaId),
      };
    },

    /**
     * B6, after the BOQ is committed: its file kept until its making day plus
     * `commerce.boq.source_retention_days`. Idempotent (a replay keeps the same end). A file gone
     * meanwhile is let go from the BOQ. The file stays its uploader's, the BOQ's maker (B6, B11).
     */
    async keepSource(access: BoqAccess, id: string): Promise<void> {
      const made = await core.ofAccess(access, id);
      if (!made.sourceMediaId || !boq.keepSource) return;
      const days = settings.at(BOQ_SOURCE_RETENTION);
      const until = new Date(made.createdAt.getTime() + days * DAY_MS);
      if (await boq.keepSource(made.customerId, made.sourceMediaId, until)) return;
      await db
        .update(commerceBoqImports)
        .set({ sourceMediaId: null })
        .where(eq(commerceBoqImports.id, id));
    },

    /** The BOQ kept, under its owner's lock; `noted` joins its audit row (a PDF's AI call, B9). */
    async commit(
      tx: IdempotencyTx | Tx,
      prepared: PreparedBoq,
      actor: Actor,
      noted: Record<string, unknown> = {},
    ): Promise<BoqImport> {
      const t = tx as Tx;
      // One owner's BOQs made in turn, so the limit holds.
      const owner = ownerOf(prepared);
      await t.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`commerce.boqs:${ownerKey(owner)}`}))`,
      );
      await core.checkRoom(t, owner);
      if (prepared.sourceMediaId && (await sourceKept(t, prepared.sourceMediaId))) {
        throw sourceTaken();
      }
      const now = clock.now();
      const [row] = await t
        .insert(commerceBoqImports)
        .values({
          id: prepared.id,
          customerId: prepared.customerId,
          name: prepared.name,
          source: prepared.source,
          sourceRef: prepared.sourceRef,
          status: 'review',
          rows: prepared.rows,
          expectedRows: prepared.expectedRows,
          sourceMediaId: prepared.sourceMediaId,
          buyerOrgId: prepared.buyerOrgId,
          procurementContextId: prepared.procurementContextId,
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      await store.audit(
        t,
        actor,
        'commerce.boq.made',
        { type: 'boq', id: prepared.id },
        {
          source: prepared.source,
          rows: prepared.rows.length,
          expectedRows: prepared.expectedRows,
          matched: prepared.rows.filter((r) => r.match.status === 'matched').length,
          sourceKept: prepared.sourceMediaId !== null,
          buyerOrgId: prepared.buyerOrgId,
          procurementContextId: prepared.procurementContextId,
          ...noted,
        },
      );
      return row!;
    },

    /** §4, B6: a later batch of an upload, read and matched before the transaction. */
    async prepareBatch(access: BoqAccess, id: string, input: NewBatch): Promise<PreparedBatch> {
      const read = await core.ofAccess(access, id, 'prepare');
      if (read.expectedRows === null) {
        throw new AppError('BOQ_COMPLETE', 409, 'This BOQ came whole; it takes no more rows.');
      }
      const kept = read.rows.length;
      const start = batchStart(kept, input.fromRowNo, input.rows.length);
      if (start === 'replay') {
        if (!sameBatch(read.rows, input.fromRowNo, input.rows)) {
          throw batchConflict(input.fromRowNo, input.rows.length);
        }
        return { kind: 'replay', boq: read };
      }
      if (start === 'gap') throw batchGap(kept + 1);
      checkBatch(kept, input.rows.length, read.expectedRows, limits());
      checkBoqRows(input.rows, limits().batchRows, input.fromRowNo);
      return {
        kind: 'append',
        read,
        fromRowNo: input.fromRowNo,
        rows: await core.match(input.rows, input.fromRowNo),
      };
    },

    /** The batch appended under the BOQ's lock; a retry that raced the first is taken once. */
    async commitBatch(access: BoqAccess, prepared: PreparedBatch, actor: Actor) {
      if (prepared.kind === 'replay') return prepared.boq;
      return db.transaction(async (tx) => {
        const locked = await core.lock(tx, access, prepared.read.id);
        const kept = locked.rows.length;
        const start = batchStart(kept, prepared.fromRowNo, prepared.rows.length);
        if (start === 'replay') {
          // A retry that raced the first: the same rows, kept once; other rows, refused.
          if (!sameBatch(locked.rows, prepared.fromRowNo, prepared.rows)) {
            throw batchConflict(prepared.fromRowNo, prepared.rows.length);
          }
          return locked;
        }
        if (start === 'gap') throw batchGap(kept + 1);
        return core.save(
          tx,
          locked,
          'review',
          actor,
          'commerce.boq.rows_added',
          { fromRowNo: prepared.fromRowNo, rows: prepared.rows.length },
          { rows: withDuplicates([...locked.rows, ...prepared.rows]) },
        );
      });
    },

    /**
     * B7: a row's values corrected: the change kept (before, after, who, when) and never
     * overwritten by the next; the source as written stays. Matched again when the item or size
     * changes, converted again when the quantity or unit does.
     */
    async correct(
      access: BoqAccess,
      id: string,
      rowNo: number,
      fix: BoqCorrection,
      actor: Actor,
    ): Promise<BoqImport> {
      const read = await core.ofAccess(access, id, 'prepare');
      const row = read.rows.find((r) => r.rowNo === rowNo);
      if (!row) throw new AppError('NOT_FOUND', 404, 'No such row.');
      const corrected = correctRow(row, fix);
      if (!corrected) {
        throw new AppError('NOTHING_TO_CORRECT', 409, 'Change at least one value of the row.');
      }
      const next = await rowAfter(row, corrected.values, corrected.diff);
      return db.transaction(async (tx) => {
        const locked = await core.lock(tx, access, id);
        core.assertUnchanged(read, locked);
        const [made] = await tx
          .select({ n: count() })
          .from(commerceBoqCorrections)
          .where(eq(commerceBoqCorrections.boqId, id));
        const most = settings.at(BOQ_CORRECTIONS);
        if ((made?.n ?? 0) >= most) {
          throw new AppError(
            'BOQ_CORRECTIONS_LIMIT',
            409,
            `A BOQ keeps at most ${most} corrections; make a new BOQ from the file.`,
          );
        }
        await tx.insert(commerceBoqCorrections).values({
          id: newId('bqc'),
          boqId: id,
          rowNo,
          actorType: actor.type,
          actorId: actor.id,
          before: corrected.diff.before,
          after: corrected.diff.after,
          correctedAt: clock.now(),
        });
        return core.save(
          tx,
          locked,
          'review',
          actor,
          'commerce.boq.row_corrected',
          { rowNo, fields: Object.keys(corrected.diff.after) },
          { rows: withDuplicates(locked.rows.map((r) => (r.rowNo === rowNo ? next : r))) },
        );
      });
    },
  };
}

export type BoqIntake = ReturnType<typeof createBoqIntake>;
