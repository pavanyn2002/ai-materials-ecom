// BOQ imports (docs/design/boq.md): a buyer's bill of quantities from an upload (in batches, with
// each row's source, TD-02), a platform template or a board, every row kept (B1) and matched to a
// catalogue variant by SKU, then by rules (§5), then, when asked, by the AI (B3); the buyer fixes
// and corrects rows (B7); the matched rows set the cart's lines (B5), each line remembering its
// rows (B8); a PDF is read by the AI into draft rows the buyer reviews (B9). Catalogue, Templates,
// Boards and Media are read through `BoqPorts`. A BOQ is a person's or a business's, used by those
// its owner lets (B11, boq-owners.ts). The pieces live in boq-core.ts (matching, the lock),
// boq-intake.ts (rows in, corrections), boq-pdf.ts (a PDF's drafts) and boq-cart.ts.
import type { AiResult } from '@platform/ai';
import { AppError } from '@platform/kernel';
import { desc, sql } from 'drizzle-orm';
import { NO_AI } from '../ai';
import { BOQ_MATCH_PROMPT } from './boq-prompt';
import {
  aiChoices,
  MAX_AI_CANDIDATES,
  rank,
  wordsOf,
  type AiRow,
  type BoqRow,
  type BoqVariant,
  type MatchStatus,
} from './boq-rules';
import { BLOCKING_FLAGS, flagsOf, withDuplicates } from './boq-source-rules';
import { byId, createBoqCore, live, matched, type BoqDeps } from './boq-core';
import { createBoqCart } from './boq-cart';
import { createBoqIntake } from './boq-intake';
import { createBoqPdf } from './boq-pdf';
import { dropBoqSources } from './boq-lineage';
import type { BoqAccess, BoqOwner } from './boq-owners';
import { commerceBoqImports, type BoqImport } from './schema-boqs';
import { BOQ_LIVE, LINE_QUANTITY } from './settings';
import type { Actor } from './store';
import { SUBSTITUTION_SPEC_APPROVED } from './assist-settings';
import { approvedSpecOf, specApprovedError } from './boq-substitutions';

export { noBoqPorts, type BoqPorts, type BoqTemplate } from './boq-core';
export type { NewBoq, PreparedBoq } from './boq-intake';
export type { PdfBoq } from './boq-pdf';

export interface RowFix {
  variantId?: string | undefined;
  leftOut?: boolean | undefined;
  quantity?: number | undefined;
}

/** shortcut: the assist asks about at most 50 open rows a call; ask again for the rest. */
const AI_ROWS = 50;
/**
 * Open to the assist: unmatched or ambiguous, naming something (not a heading, B7), and seen by the
 * buyer (not a PDF draft they have yet to save, B9).
 */
const open = (row: BoqRow) =>
  (row.match.status === 'unmatched' || row.match.status === 'ambiguous') &&
  !flagsOf(row).some((f) => f === 'heading' || f === 'pdf_draft');

/** A variant's size as the AI is shown it: its `size` or `pack_size`, with its unit. */
function sizeLabel(variant: BoqVariant): string | null {
  const key = ['size', 'pack_size'].find((k) => variant.attributes[k] !== undefined);
  if (!key) return null;
  const unit = variant.attributeUnits[key];
  return `${String(variant.attributes[key])}${unit ? ` ${unit}` : ''}`;
}

export function createBoqs(deps: BoqDeps) {
  const { db, settings } = deps;
  const core = createBoqCore(deps);
  const { boq, lock, save, ofAccess, wastage } = core;
  const intake = createBoqIntake(deps, core);
  const carts = createBoqCart(deps, core);
  const pdf = createBoqPdf(deps, core, intake);
  const invalid = (message: string) => new AppError('BOQ_INVALID', 422, message);

  return {
    ofAccess,
    prepare: intake.prepare,
    commit: intake.commit,
    keepSource: intake.keepSource,
    prepareBatch: intake.prepareBatch,
    commitBatch: intake.commitBatch,
    correct: intake.correct,
    correctionsOf: intake.correctionsOf,
    readPdf: pdf.read,
    toCart: carts.toCart,
    progress: carts.progress,

    /** The variants the BOQs' rows name or offer, for their cards; off-sale ones are left out. */
    async cards(boqs: readonly BoqImport[]): Promise<Map<string, BoqVariant>> {
      const ids = boqs.flatMap((b) =>
        b.rows.flatMap((r) => [
          ...(r.match.variantId ? [r.match.variantId] : []),
          ...r.match.candidates,
        ]),
      );
      return byId(await boq.variants([...new Set(ids)]));
    },

    boqTemplates: () => boq.boqTemplates(),

    /**
     * An owner's BOQs (at most `commerce.boq.max_live`), newest first, each with its rows counted:
     * a person's own, or a business's for its members (B11).
     */
    list: (owner: BoqOwner) => {
      const t = commerceBoqImports;
      const counted = (status: MatchStatus) =>
        sql<number>`(select count(*) from jsonb_array_elements(${t.rows}) r where r->'match'->>'status' = ${status})::int`;
      const blocking = sql.join(
        [...BLOCKING_FLAGS].map((f) => sql`${f}`),
        sql`, `,
      );
      return (
        db
          .select({
            id: t.id,
            name: t.name,
            source: t.source,
            sourceRef: t.sourceRef,
            status: t.status,
            cartedAt: t.cartedAt,
            createdAt: t.createdAt,
            updatedAt: t.updatedAt,
            expectedRows: t.expectedRows,
            buyerOrgId: t.buyerOrgId,
            procurementContextId: t.procurementContextId,
            counts: {
              rows: sql<number>`jsonb_array_length(${t.rows})`,
              matched: counted('matched'),
              ambiguous: counted('ambiguous'),
              unmatched: counted('unmatched'),
              leftOut: counted('left_out'),
              // TD-02 (B7): rows waiting for the buyer's review before they can be carted.
              toReview: sql<number>`(select count(*) from jsonb_array_elements(${t.rows}) r where r->'match'->>'status' <> 'left_out' and coalesce(r->'review', '[]'::jsonb) ?| array[${blocking}]::text[])::int`,
            },
          })
          .from(t)
          .where(live(owner))
          .orderBy(desc(t.createdAt))
          // Every BOQ a buyer keeps, even above a lowered limit.
          .limit(BOQ_LIVE.type.max)
      );
    },

    /** §4: the buyer's fix: a variant (a candidate or any sellable one), left out, a quantity. */
    async fixRow(access: BoqAccess, id: string, rowNo: number, fix: RowFix, actor: Actor) {
      const quantity = fix.quantity;
      if (
        quantity !== undefined &&
        (!Number.isInteger(quantity) || quantity < 1 || quantity > settings.at(LINE_QUANTITY))
      ) {
        throw invalid(`Order 1 to ${settings.at(LINE_QUANTITY)}.`);
      }
      if (fix.variantId && fix.leftOut) throw invalid('Choose a product or leave the row out.');
      if (!fix.variantId && !fix.leftOut && quantity === undefined) {
        throw invalid('Choose a product, leave the row out, or change its quantity.');
      }
      const variant = fix.variantId ? (await boq.variants([fix.variantId]))[0] : undefined;
      if (fix.variantId && !variant) {
        throw new AppError('VARIANT_UNAVAILABLE', 422, 'That product is not on sale now.');
      }
      return db.transaction(async (tx) => {
        const current = await lock(tx, access, id);
        const row = current.rows.find((r) => r.rowNo === rowNo);
        if (!row) throw new AppError('NOT_FOUND', 404, 'No such row.');
        let next: BoqRow;
        if (fix.leftOut) {
          next = {
            ...row,
            match: {
              ...row.match,
              status: 'left_out',
              variantId: null,
              source: 'buyer',
              confirmed: true,
              ai: null,
            },
            cartQuantity: null,
            conversion: null,
            conversionDetail: null,
          };
        } else if (
          variant &&
          row.match.status === 'matched' &&
          row.match.variantId === variant.variantId
        ) {
          // B2: the same variant again confirms it; its source and AI call stay for the audit,
          // and its quantity (perhaps the buyer's own) stands.
          next = { ...row, match: { ...row.match, confirmed: true } };
        } else if (variant) {
          // TD-20 §3.1: where the business blocks substituting a product whose specification it
          // approved, choosing another product here is refused as on the substitutes page.
          if (
            row.match.status === 'matched' &&
            current.buyerOrgId &&
            settings.at(
              SUBSTITUTION_SPEC_APPROVED,
              deps.clock.now(),
              `party:${current.buyerOrgId}`,
            ) === 'block' &&
            (await approvedSpecOf(tx, current, row))
          ) {
            throw specApprovedError();
          }
          next = matched(row, variant, 'buyer', true, wastage());
        } else if (row.match.status === 'matched') {
          // A quantity alone: the match, and whether it is confirmed, stay as they are.
          next = row;
        } else {
          throw new AppError('ROW_NOT_MATCHED', 409, 'Choose a product for this row first.');
        }
        if (quantity !== undefined && next.match.status === 'matched') {
          // The buyer's own number in the selling unit: no working to show.
          next = {
            ...next,
            cartQuantity: quantity,
            conversion: 'as_given',
            conversionDetail: null,
          };
        }
        return save(
          tx,
          current,
          'review',
          actor,
          'commerce.boq.row_fixed',
          { rowNo },
          {
            rows: withDuplicates(current.rows.map((r) => (r.rowNo === rowNo ? next : r))),
          },
        );
      });
    },

    /**
     * §5.5: the AI's choice for open rows among their candidates. A refused, failed or switched
     * off answer changes nothing; an answer naming anything not offered is refused (B3).
     */
    async assist(access: BoqAccess, id: string, actor: Actor): Promise<AiResult<BoqImport>> {
      const { customerId } = access;
      const current = await ofAccess(access, id, 'prepare');
      const nothing = () =>
        new AppError('NOTHING_TO_ASSIST', 409, 'No row is left with products to choose from.');
      const openRows = current.rows.filter(open).slice(0, AI_ROWS);
      if (openRows.length === 0) throw nothing();
      // Switched off (or no AI here): answer before reading any candidates. A day's quota used
      // up is the gateway's to say, after the one Catalogue call below.
      if (!deps.ai || !(await deps.ai.settings(BOQ_MATCH_PROMPT.purpose)).enabled) return NO_AI;
      const offered = new Map<number, BoqVariant[]>();
      const asked: AiRow[] = [];
      const pool = await boq.candidates(openRows.map((row) => wordsOf(row.item)));
      for (const [i, row] of openRows.entries()) {
        const ranked = rank(row, pool[i] ?? []);
        const top = ranked.slice(0, MAX_AI_CANDIDATES).map((s) => s.variant);
        if (top.length === 0) continue;
        offered.set(row.rowNo, top);
        asked.push({
          rowNo: row.rowNo,
          item: row.item,
          size: row.size,
          unit: row.unit,
          candidates: top.map((v, i) => ({
            key: `c${i + 1}`,
            title: v.title,
            brand: v.brand,
            size: sizeLabel(v),
          })),
        });
      }
      if (asked.length === 0) throw nothing();
      const result = await deps.ai.draft(
        BOQ_MATCH_PROMPT,
        { rows: asked },
        { orgKey: `user:${customerId}`, actorRef: customerId, subjectRef: id },
      );
      if (!result.ok) return result;
      const choices = aiChoices(asked, result.draft);
      if (!choices) return { ok: false, reason: 'refused', callId: result.meta.callId };
      const call = {
        callId: result.meta.callId,
        model: result.meta.model,
        promptVersion: result.meta.promptVersion,
      };
      const saved = await db.transaction(async (tx) => {
        const locked = await lock(tx, access, id);
        let chosen = 0;
        const rows = locked.rows.map((row) => {
          const key = choices.get(row.rowNo);
          const variant = key ? offered.get(row.rowNo)?.[Number(key.slice(1)) - 1] : undefined;
          // A row the buyer settled meanwhile stays theirs.
          if (!variant || !open(row)) return row;
          chosen += 1;
          return matched(row, variant, 'ai', false, wastage(), call);
        });
        return save(
          tx,
          locked,
          'review',
          actor,
          'commerce.boq.assisted',
          { asked: asked.length, chosen, callId: call.callId },
          { rows },
        );
      });
      return { ok: true, draft: saved, meta: result.meta };
    },

    /**
     * §3: the buyer (or a business's member who prepares, B11) deletes it; it is gone from the
     * lists. Its rows leave the cart's lineage (the lines and their units stay in the cart, B8),
     * and its kept file is let go at once (B6: purpose limitation; the sweep deletes it). Its
     * corrections stay with it, append-only (B7).
     */
    async discard(access: BoqAccess, id: string, actor: Actor): Promise<void> {
      const gone = await db.transaction(async (tx) => {
        const current = await lock(tx, access, id);
        await dropBoqSources(tx, id);
        return save(tx, current, 'discarded', actor, 'commerce.boq.discarded', {});
      });
      if (gone.sourceMediaId && boq.keepSource) {
        await boq.keepSource(gone.customerId, gone.sourceMediaId, deps.clock.now());
      }
    },
  };
}

export type Boqs = ReturnType<typeof createBoqs>;
