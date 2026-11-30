// A BOQ made from the buyer's own PDF (docs/design/boq.md B9, §4, §5.7; TD-02 item 5): the AI reads
// the kept `boq_source` PDF through the gateway's document part and answers its rows as written;
// core-api holds the answer to its schema (G3) and to `pdfDraftRows`, reads each row by B7's rules
// (a quantity that reads two ways or as words waits for the buyer), and makes the BOQ with every
// row a `pdf_draft`: unmatched and out of the cart until the buyer saves it (accepted as read, or
// corrected) or leaves it out. Typing the rows in stays open whatever the AI answers (G6).
import type { AiResult } from '@platform/ai';
import { AppError } from '@platform/kernel';
import { NO_AI } from '../ai';
import type { BoqCore, BoqDeps } from './boq-core';
import type { BoqIntake } from './boq-intake';
import type { BoqAccess } from './boq-owners';
import { BOQ_PDF_EXTRACT_PROMPT } from './boq-pdf-prompt';
import { pdfDraftRows } from './boq-source-rules';
import type { BoqImport } from './schema-boqs';
import type { Actor } from './store';

export interface PdfBoq {
  name: string;
  /** The buyer's own `boq_source` upload, a PDF; kept with the BOQ (B6). */
  sourceMediaId: string;
  /** B11: the business it is for, the buyer's active organisation; none for their own. */
  orgId?: string | undefined;
  /** B11: the business's open site it is for. */
  contextId?: string | undefined;
}

const notTheirs = () =>
  new AppError('BOQ_SOURCE_INVALID', 422, 'That file is not a PDF you uploaded for a BOQ.');
const nothingRead = () =>
  new AppError(
    'BOQ_PDF_EMPTY',
    422,
    'No BOQ rows could be read from the PDF; type or paste them instead.',
  );

/** Who the call is for (G1: a person's quota) and what it is about (the file). */
const callerOf = (customerId: string, mediaId: string) => ({
  orgKey: `user:${customerId}`,
  actorRef: customerId,
  subjectRef: `boq_source:${mediaId}`,
});

export function createBoqPdf(deps: BoqDeps, core: BoqCore, intake: BoqIntake) {
  const { db } = deps;
  const { boq } = core;

  /** The buyer's own PDF's bytes; refused when it is not theirs, not a PDF or gone (B6). */
  async function pdfOf(customerId: string, mediaId: string): Promise<Uint8Array> {
    const bytes = boq.sourcePdf ? await boq.sourcePdf(customerId, mediaId) : undefined;
    if (!bytes) throw notTheirs();
    return bytes;
  }

  return {
    /**
     * B9: the PDF read by the AI into a new BOQ of draft rows. Switched off (or no AI here) is
     * answered before the file is read; a file that is not the buyer's PDF, or already kept by
     * another BOQ, is refused before the call. An answer that does not hold, or no rows, makes
     * no BOQ. Committed with the import's own audit; the caller keeps the file (`keepSource`).
     */
    async read(access: BoqAccess, input: PdfBoq, actor: Actor): Promise<AiResult<BoqImport>> {
      const { customerId } = access;
      const name = intake.nameOf(input.name);
      const place = await intake.placeFor(access, input.orgId, input.contextId);
      await core.checkRoom(db, place.owner);
      if (!deps.ai) return NO_AI;
      if (!(await deps.ai.settings(BOQ_PDF_EXTRACT_PROMPT.purpose)).enabled) {
        return { ok: false, reason: 'disabled', callId: null };
      }
      const pdf = await pdfOf(customerId, input.sourceMediaId);
      await intake.assertSourceFree(input.sourceMediaId);
      const result = await deps.ai.draft(
        BOQ_PDF_EXTRACT_PROMPT,
        { pdf: { base64: Buffer.from(pdf).toString('base64') } },
        callerOf(customerId, input.sourceMediaId),
      );
      if (!result.ok) return result;
      const rows = pdfDraftRows(result.draft.rows);
      if (!rows) return { ok: false, reason: 'invalid_output', callId: result.meta.callId };
      if (rows.length === 0) throw nothingRead();
      const prepared = await intake.preparePdf(customerId, place, name, rows, input.sourceMediaId);
      const { callId, model, promptVersion } = result.meta;
      const made = await db.transaction((tx) =>
        intake.commit(tx, prepared, actor, { pdf: { callId, model, promptVersion } }),
      );
      return { ok: true, draft: made, meta: result.meta };
    },
  };
}

export type BoqPdf = ReturnType<typeof createBoqPdf>;
