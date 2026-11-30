// An RFQ made from a BOQ (docs/design/rfqs.md §10.1; plan TD-03, the TD-01 audit §2.2 item 4):
// the BOQ's matched, reviewed rows not yet bought, in a cart or asked for elsewhere, as SKU lines,
// rows of one variant on one line that keeps each row (`commerce_rfq_line_sources`). The RFQ is
// owned as the BOQ is (purchasing.md P1, P2): a person's, or the business's with its site; only
// those who prepare the BOQ may ask (B11). Checked before its transaction (ADR-0023), then asked
// again under the BOQ's lock, which the cart's add takes too, so a row is never in both.
import { AppError } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import type { IdempotencyTx } from '@platform/db-kit';
import { eq } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { progressOf } from './boq-lineage';
import { mayUse, ownerOf, type BoqAccess } from './boq-owners';
import type { BoqLineSource } from './boq-source-rules';
import type { CommercePorts } from './ports';
import type { ProcurementContexts } from './procurement-contexts';
import { planRfqFromBoq, samePlan, type BoqRfqPlan, type RfqRowSkip } from './rfq-comparison-rules';
import type { PreparedRfq, Rfqs } from './rfqs';
import { commerceBoqImports, type BoqImport } from './schema-boqs';
import type { Rfq } from './schema-rfqs';
import { LINE_QUANTITY, RFQ_LINES } from './settings';
import type { Actor } from './store';

type Exec = Db | Tx;

export interface BoqRfqInput {
  addressId: string;
  /** `YYYY-MM-DD`, IST. */
  wantedBy: string;
  note?: string | undefined;
  /** The rows to ask for; every row that may be asked for when absent. */
  rowNos?: number[] | undefined;
}

/** Why a row was not asked for: §10.1's reasons, or its product no longer on sale. */
export type BoqRfqSkip = RfqRowSkip | 'variant_unavailable';

export interface PreparedBoqRfq {
  boqId: string;
  rowNos: number[] | undefined;
  /** The BOQ's plan when checked: asked again under its lock, and refused if it changed. */
  plan: BoqRfqPlan;
  rfq: PreparedRfq;
  skipped: { rowNo: number; code: BoqRfqSkip }[];
  remaining: number[];
}

const boqNotFound = () => new AppError('NOT_FOUND', 404, 'No such BOQ.');

export function createBoqRfqs(deps: {
  db: Db;
  ports: CommercePorts;
  settings: SettingsReader;
  contexts: ProcurementContexts;
  rfqs: Rfqs;
}) {
  const { db, ports, settings, contexts, rfqs } = deps;

  async function planOf(exec: Exec, boq: BoqImport, rowNos: number[] | undefined) {
    const progress = await progressOf(exec, ownerOf(boq), boq.id);
    return planRfqFromBoq(boq.id, boq.rows, progress, {
      maxLines: settings.at(RFQ_LINES),
      maxQuantity: settings.at(LINE_QUANTITY),
      rowNos: rowNos ? new Set(rowNos) : undefined,
    });
  }

  /** The BOQ for one who prepares it (B11); 404 for anyone else, as for a BOQ not there. */
  function usable(boq: BoqImport | undefined, access: BoqAccess): BoqImport {
    if (!boq || boq.status === 'discarded' || !mayUse(boq, access, 'prepare')) throw boqNotFound();
    return boq;
  }

  return {
    /** §10.1: the RFQ the BOQ's rows make, checked; 409 `NOTHING_TO_ASK` with the reasons. */
    async prepare(access: BoqAccess, boqId: string, input: BoqRfqInput): Promise<PreparedBoqRfq> {
      const [row] = await db
        .select()
        .from(commerceBoqImports)
        .where(eq(commerceBoqImports.id, boqId));
      const boq = usable(row, access);
      // P2: a closed site takes nothing new.
      if (boq.buyerOrgId !== null && boq.procurementContextId !== null) {
        await contexts.openOf(boq.buyerOrgId, boq.procurementContextId);
      }
      const plan = await planOf(db, boq, input.rowNos);
      const variants = new Map(
        (await ports.variants(plan.lines.map((l) => l.variantId))).map((v) => [v.id, v]),
      );
      const skipped: PreparedBoqRfq['skipped'] = [...plan.skipped];
      const lines = plan.lines.filter((l) => {
        if (variants.get(l.variantId)?.sellable) return true;
        l.sources.forEach((s) => skipped.push({ rowNo: s.rowNo, code: 'variant_unavailable' }));
        return false;
      });
      if (lines.length === 0) {
        throw new AppError('NOTHING_TO_ASK', 409, 'No row of this BOQ can be asked for now.', {
          skipped: skipped.sort((a, b) => a.rowNo - b.rowNo),
          remaining: plan.remaining,
        });
      }
      const prepared = await rfqs.prepare(access.customerId, {
        addressId: input.addressId,
        wantedBy: input.wantedBy,
        note: input.note,
        lines: lines.map((l) => ({ sku: variants.get(l.variantId)!.sku, quantity: l.quantity })),
      });
      const sources = new Map<number, readonly BoqLineSource[]>(
        lines.map((l, i) => [i + 1, l.sources] as const),
      );
      return {
        boqId,
        rowNos: input.rowNos,
        plan,
        rfq: {
          ...prepared,
          owner: {
            buyerOrgId: boq.buyerOrgId,
            procurementContextId: boq.procurementContextId,
            boqId,
          },
          sources,
        },
        skipped: skipped.sort((a, b) => a.rowNo - b.rowNo),
        remaining: plan.remaining,
      };
    },

    /** The RFQ written, once the BOQ under its lock still asks for the same rows (409 otherwise). */
    async commit(
      tx: IdempotencyTx,
      prepared: PreparedBoqRfq,
      access: BoqAccess,
      actor: Actor,
    ): Promise<Rfq> {
      const t = tx as Tx;
      const [row] = await t
        .select()
        .from(commerceBoqImports)
        .where(eq(commerceBoqImports.id, prepared.boqId))
        .for('update');
      const boq = usable(row, access);
      if (!samePlan(await planOf(t, boq, prepared.rowNos), prepared.plan)) {
        throw new AppError('BOQ_CHANGED', 409, 'The BOQ changed while you asked; look again.');
      }
      return rfqs.commit(tx, prepared.rfq, actor);
    },
  };
}

export type BoqRfqs = ReturnType<typeof createBoqRfqs>;
