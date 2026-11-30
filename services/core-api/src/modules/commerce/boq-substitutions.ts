// Substitutes for a BOQ row's product (docs/design/grounded-assistance.md §3.1; plan TD-20):
// the interchangeable products offered now (alternatives.md A1, A2) with their differences worked
// out by rule; a grounded AI note over those differences; and the buyer's approval, which alone
// replaces the row's product and keeps a record. The note writes nothing (A6); the approval
// takes nothing from the model, only the id of the call the buyer was shown (A9).
import { AppError, newId } from '@platform/kernel';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import { createAlternatives, type BuyBoxReader } from './alternatives';
import {
  ASSIST_NOTE_POINTS,
  ASSIST_SUBSTITUTION_NOTES,
  SUBSTITUTION_MATERIAL,
  SUBSTITUTION_SPEC_APPROVED,
  SUBSTITUTIONS_ENABLED,
} from './assist-settings';
import { createBoqCore, matched, type BoqDeps } from './boq-core';
import type { BoqAccess } from './boq-owners';
import type { BoqRow, BoqVariant } from './boq-rules';
import { withDuplicates } from './boq-source-rules';
import { groundedNote, type Note, type OnUngrounded } from './grounded';
import { SUBSTITUTION_NOTE_PROMPT } from './note-prompts';
import type { BoqImport } from './schema-boqs';
import { commerceSpecApprovals } from './schema-receiving';
import { commerceBoqSubstitutions, type BoqSubstitution } from './schema-substitutions';
import type { Db, Tx } from '@platform/outbox';
import type { Actor } from './store';
import {
  differencesOf,
  substitutionFacts,
  unacknowledged,
  type Difference,
  type OfferSide,
} from './substitution-rules';

const HISTORY_LIMIT = 20;

export interface SubstitutePlace {
  city: string;
  pincode: string | null;
}

export interface SubstituteOffer extends OfferSide {
  sellerOrgId: string;
}

export interface SubstitutesView {
  boq: BoqImport;
  row: BoqRow;
  /** `commerce.substitutions.enabled` for the BOQ's owner; off, and nothing below is filled. */
  enabled: boolean;
  /** Whether a note may be asked for (`commerce.assist.substitution_notes`). */
  notes: boolean;
  quantity: number;
  current: { variant: BoqVariant; offer: SubstituteOffer | null };
  /** The row's product has an approved specification (TD-10), and what the business does then. */
  specApproval: { id: string; policy: 'warn' | 'block' } | null;
  substitutes: { variant: BoqVariant; offer: SubstituteOffer; differences: Difference[] }[];
  /** The substitutions approved for this row, newest first. */
  history: BoqSubstitution[];
}

export interface ApproveInput extends SubstitutePlace {
  variantId: string;
  acknowledged: readonly string[];
  aiCallId?: string | undefined;
}

const rowNotFound = () => new AppError('NOT_FOUND', 404, 'No such row.');

/**
 * The business's approved specification (TD-10) for a row's product: the row's own, or one for
 * the product on any row. Null for a person's own BOQ or a row with no product.
 */
export async function approvedSpecOf(
  db: Db | Tx,
  b: Pick<BoqImport, 'id' | 'buyerOrgId'>,
  row: BoqRow,
): Promise<string | null> {
  if (!b.buyerOrgId || !row.match.variantId) return null;
  const s = commerceSpecApprovals;
  const [found] = await db
    .select({ id: s.id })
    .from(s)
    .where(
      and(
        eq(s.buyerOrgId, b.buyerOrgId),
        eq(s.variantId, row.match.variantId),
        eq(s.status, 'approved'),
        or(isNull(s.boqImportId), and(eq(s.boqImportId, b.id), eq(s.boqRowNo, row.rowNo))),
      ),
    )
    .orderBy(desc(s.decidedAt))
    .limit(1);
  return found?.id ?? null;
}

export const specApprovedError = () =>
  new AppError(
    'SPEC_APPROVED',
    409,
    'This product’s specification was approved; ask for the substitute to be approved first.',
  );

export function createBoqSubstitutions(deps: BoqDeps & { buyBox: BuyBoxReader }) {
  const { db, clock, settings, ai } = deps;
  const core = createBoqCore(deps);
  const alternatives = createAlternatives(deps);
  const t = commerceBoqSubstitutions;

  const scopeOf = (b: BoqImport) => (b.buyerOrgId ? `party:${b.buyerOrgId}` : undefined);
  /** A note is about one row's product as it then was: a later product's note is another's. */
  const subjectOf = (boqId: string, rowNo: number, variantId: string) =>
    `${boqId}:${rowNo}:${variantId}`;
  const side = (o: {
    offerId: string;
    sellerOrgId: string;
    pricePaise: bigint;
    unit: string;
    deliveryDays: number;
  }): SubstituteOffer => ({
    offerId: o.offerId,
    sellerOrgId: o.sellerOrgId,
    pricePaise: o.pricePaise,
    unit: o.unit,
    deliveryDays: o.deliveryDays,
  });

  const specApprovalOf = (b: BoqImport, row: BoqRow) => approvedSpecOf(db, b, row);

  async function viewOf(
    b: BoqImport,
    rowNo: number,
    place: SubstitutePlace,
  ): Promise<SubstitutesView> {
    const row = b.rows.find((r) => r.rowNo === rowNo);
    if (!row) throw rowNotFound();
    const variantId = row.match.variantId;
    if (row.match.status !== 'matched' || !variantId || !row.cartQuantity) {
      throw new AppError('ROW_NOT_MATCHED', 409, 'Choose a product for this row first.');
    }
    const now = clock.now();
    const scope = scopeOf(b);
    const quantity = row.cartQuantity;
    const history = await db
      .select()
      .from(t)
      .where(and(eq(t.boqId, b.id), eq(t.rowNo, rowNo)))
      .orderBy(desc(t.approvedAt), desc(t.id))
      .limit(HISTORY_LIMIT);
    const [currentVariant] = await core.boq.variants([variantId]);
    if (!currentVariant) {
      throw new AppError('VARIANT_UNAVAILABLE', 422, 'That product is not on sale now.');
    }
    const enabled = settings.at(SUBSTITUTIONS_ENABLED, now, scope);
    const base = {
      boq: b,
      row,
      enabled,
      notes: enabled && settings.at(ASSIST_SUBSTITUTION_NOTES, now, scope),
      quantity,
      history,
    };
    if (!enabled) {
      return {
        ...base,
        current: { variant: currentVariant, offer: null },
        specApproval: null,
        substitutes: [],
      };
    }
    const query = { variantId, city: place.city, pincode: place.pincode, quantity };
    const [box, found, specId] = await Promise.all([
      deps.buyBox.forVariant(query),
      alternatives.for(query),
      specApprovalOf(b, row),
    ]);
    const currentOffer = box.winner ? side(box.winner) : null;
    const variants = new Map(
      (await core.boq.variants(found.map((f) => f.variant.variantId))).map((v) => [v.variantId, v]),
    );
    const policy = {
      material: settings.at(SUBSTITUTION_MATERIAL, now, scope),
      specApproved: specId !== null,
    };
    return {
      ...base,
      current: { variant: currentVariant, offer: currentOffer },
      specApproval: specId
        ? { id: specId, policy: settings.at(SUBSTITUTION_SPEC_APPROVED, now, scope) }
        : null,
      substitutes: found.flatMap((f) => {
        const variant = variants.get(f.variant.variantId);
        if (!variant) return [];
        const offer = side(f.offer);
        return [
          {
            variant,
            offer,
            differences: differencesOf(currentVariant, variant, currentOffer, offer, policy),
          },
        ];
      }),
    };
  }

  return {
    /** §5: the row's product, its substitutes and their differences, for the BOQ's readers. */
    async view(access: BoqAccess, id: string, rowNo: number, place: SubstitutePlace) {
      return viewOf(await core.ofAccess(access, id, 'read'), rowNo, place);
    },

    /**
     * §3.1: a note over the view, each point citing its facts, or why there is none (A7). It
     * writes nothing (A6).
     */
    async note(
      access: BoqAccess,
      id: string,
      rowNo: number,
      place: SubstitutePlace,
      onUngrounded?: OnUngrounded,
    ): Promise<Note> {
      const view = await viewOf(await core.ofAccess(access, id, 'read'), rowNo, place);
      if (!view.notes) return { ok: false, reason: 'disabled' };
      if (view.substitutes.length === 0) return { ok: false, reason: 'nothing_to_explain' };
      const now = clock.now();
      const facts = substitutionFacts(
        {
          variant: view.current.variant,
          offer: view.current.offer,
          specApprovalId: view.specApproval?.id ?? null,
        },
        view.substitutes,
        { quantity: view.quantity, city: place.city, at: now, rowNo },
      );
      return groundedNote(ai, SUBSTITUTION_NOTE_PROMPT, facts, {
        caller: {
          orgKey: view.boq.buyerOrgId ?? `user:${access.customerId}`,
          actorRef: access.customerId,
          subjectRef: subjectOf(id, rowNo, view.current.variant.variantId),
        },
        maxPoints: settings.at(ASSIST_NOTE_POINTS),
        onUngrounded,
      });
    },

    /**
     * §3.1: the buyer approves a substitute. Judged again as it stands now: it must still be a
     * substitute, and every material difference must be acknowledged. Then, under the BOQ's
     * lock and only if the BOQ is as it was judged, the row's product becomes the substitute (the
     * buyer's own choice) and the record is kept. Price, stock and orders are untouched.
     */
    async approve(
      access: BoqAccess,
      id: string,
      rowNo: number,
      input: ApproveInput,
      actor: Actor,
    ): Promise<{ boq: BoqImport; substitution: BoqSubstitution }> {
      const read = await core.ofAccess(access, id, 'prepare');
      const view = await viewOf(read, rowNo, input);
      if (!view.enabled) {
        throw new AppError(
          'SUBSTITUTIONS_OFF',
          403,
          'Substitutes are switched off for this business.',
        );
      }
      const chosen = view.substitutes.find((s) => s.variant.variantId === input.variantId);
      if (!chosen) {
        throw new AppError(
          'NOT_A_SUBSTITUTE',
          422,
          'That product is not offered as a substitute for this row now.',
        );
      }
      if (view.specApproval?.policy === 'block') throw specApprovedError();
      const missing = unacknowledged(chosen.differences, input.acknowledged);
      if (missing.length > 0) {
        throw new AppError(
          'DIFFERENCES_CHANGED',
          409,
          'Look at the differences as they stand now and acknowledge each one.',
          { differences: chosen.differences, unacknowledged: missing.map((d) => d.key) },
        );
      }
      const call = input.aiCallId
        ? await ai?.draftedCall(
            input.aiCallId,
            SUBSTITUTION_NOTE_PROMPT.purpose,
            access.customerId,
            subjectOf(id, rowNo, view.current.variant.variantId),
          )
        : undefined;
      if (input.aiCallId && !call) {
        throw new AppError('AI_CALL_UNKNOWN', 422, 'That note was not written for this row.');
      }
      return db.transaction(async (tx) => {
        const locked = await core.lock(tx, access, id);
        // The row, its product and its quantity are as they were judged, or the buyer looks again.
        core.assertUnchanged(read, locked);
        const row = locked.rows.find((r) => r.rowNo === rowNo);
        if (!row) throw rowNotFound();
        const converted = matched(row, chosen.variant, 'buyer', true, core.wastage());
        // The buyer's own quantity (B4, `as_given`) stands: it is the one the offers were judged at.
        const next =
          row.conversion === 'as_given'
            ? {
                ...converted,
                cartQuantity: row.cartQuantity,
                conversion: row.conversion,
                conversionDetail: null,
              }
            : converted;
        const substitutionId = newId('bsb');
        const boq = await core.save(
          tx,
          locked,
          'review',
          actor,
          'commerce.boq.row_substituted',
          { rowNo, substitutionId, aiCallId: input.aiCallId ?? null },
          { rows: withDuplicates(locked.rows.map((r) => (r.rowNo === rowNo ? next : r))) },
        );
        const [substitution] = await tx
          .insert(t)
          .values({
            id: substitutionId,
            boqId: id,
            rowNo,
            fromVariantId: view.current.variant.variantId,
            toVariantId: chosen.variant.variantId,
            city: input.city,
            pincode: input.pincode,
            quantity: view.quantity,
            differences: chosen.differences,
            // Only the keys of differences that exist: nothing else the request wrote is kept.
            acknowledged: chosen.differences
              .map((d) => d.key)
              .filter((key) => input.acknowledged.includes(key)),
            specApprovalId: view.specApproval?.id ?? null,
            aiCallId: call ? input.aiCallId! : null,
            aiModel: call?.model ?? null,
            aiPromptVersion: call?.promptVersion ?? null,
            approvedBy: actor.id,
            approvedAt: clock.now(),
          })
          .returning();
        return { boq, substitution: substitution! };
      });
    },
  };
}

export type BoqSubstitutions = ReturnType<typeof createBoqSubstitutions>;
