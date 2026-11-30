// A supplier's e-invoicing (FG-06, docs/design/seller-invoicing.md §3): the owner declares its
// aggregate turnover band (append-only, the latest in force); whether its documents to a business
// buyer need an IRN is that band against `tax.einvoice.supplier_threshold_paise` now. Commerce asks
// `supplierInvoicing` before a seller's goods invoice: the authority first, then the IRN's answer.
import { AppError, newId } from '@platform/kernel';
import { desc, eq, inArray } from 'drizzle-orm';
import { EINVOICE_SUPPLIER_THRESHOLD } from '../pricing';
import { networkEinvoicingDeclarations } from './schema';
import { partyNotFound, type Actor, type Store } from './store';
import { einvoicingApplies, TURNOVER_BANDS, type TurnoverBand } from './supplier-einvoicing-rules';

export type DeclarationRow = typeof networkEinvoicingDeclarations.$inferSelect;

/** A supplier's band and what it means now. */
export interface EinvoicingView {
  band: TurnoverBand | null;
  declaredAt: Date | null;
  declaredBy: string | null;
  applies: boolean;
  thresholdPaise: number;
}

export function createSupplierEinvoicing(
  store: Store,
  authority: { assertInvoicingAuthority(orgId: string): Promise<void> },
) {
  const { db, clock, settings } = store;

  /** The latest declaration of each of these businesses. */
  async function latestOf(orgIds: readonly string[]): Promise<Map<string, DeclarationRow>> {
    if (orgIds.length === 0) return new Map();
    const rows = await db
      .select()
      .from(networkEinvoicingDeclarations)
      .where(inArray(networkEinvoicingDeclarations.orgId, [...orgIds]))
      .orderBy(
        desc(networkEinvoicingDeclarations.declaredAt),
        desc(networkEinvoicingDeclarations.id),
      );
    const latest = new Map<string, DeclarationRow>();
    for (const row of rows) if (!latest.has(row.orgId)) latest.set(row.orgId, row);
    return latest;
  }

  const viewOf = (row: DeclarationRow | undefined, thresholdPaise: number): EinvoicingView => ({
    band: row?.turnoverBand ?? null,
    declaredAt: row?.declaredAt ?? null,
    declaredBy: row?.declaredBy ?? null,
    applies: einvoicingApplies(row?.turnoverBand ?? null, thresholdPaise),
    thresholdPaise,
  });

  const thresholdNow = () => settings.at(EINVOICE_SUPPLIER_THRESHOLD, clock.now());

  async function einvoicingOf(orgId: string): Promise<EinvoicingView> {
    return viewOf((await latestOf([orgId])).get(orgId), thresholdNow());
  }

  return {
    einvoicingOf,

    /** Ops' list: each business's band and whether its documents need an IRN. */
    async einvoicingOfMany(orgIds: readonly string[]): Promise<Map<string, EinvoicingView>> {
      const threshold = thresholdNow();
      const latest = await latestOf(orgIds);
      return new Map(orgIds.map((id) => [id, viewOf(latest.get(id), threshold)]));
    },

    /**
     * The owner declares its band (the highest aggregate turnover in any year since 2017-18). The
     * band in force again changes nothing; a change is a new row, audited with the one before.
     */
    async declareEinvoicing(orgId: string, band: TurnoverBand, actor: Actor) {
      if (actor.type !== 'user' || !actor.id) {
        throw new AppError('FORBIDDEN', 403, 'Only the business’s owner declares its turnover.');
      }
      const party = await store.find(orgId);
      if (!party) throw partyNotFound();
      // Only a seller's own goods invoices are e-invoiced on its behalf (seller-invoicing.md §3).
      if (party.kind !== 'seller') {
        throw new AppError(
          'EINVOICING_NOT_SELLER',
          409,
          'Only a seller declares its turnover for e-invoicing here.',
        );
      }
      await db.transaction(async (tx) => {
        // The party's lock orders two declarations: the latest is always the last one made.
        await store.lock(tx, orgId);
        const [before] = await tx
          .select()
          .from(networkEinvoicingDeclarations)
          .where(eq(networkEinvoicingDeclarations.orgId, orgId))
          .orderBy(
            desc(networkEinvoicingDeclarations.declaredAt),
            desc(networkEinvoicingDeclarations.id),
          )
          .limit(1);
        if (before?.turnoverBand === band) return;
        // "Any year since 2017-18": an honest band only goes up. A lower one is a correction for
        // Ops, never the owner's click, so IRNs cannot be switched off by it (review, FG-06).
        if (before && TURNOVER_BANDS.indexOf(band) < TURNOVER_BANDS.indexOf(before.turnoverBand)) {
          throw new AppError(
            'EINVOICING_BAND_LOWER',
            409,
            'Your declared turnover band only goes up (the highest in any year since 2017-18); write to us to correct a mistake.',
            { band: before.turnoverBand },
          );
        }
        const [row] = await tx
          .insert(networkEinvoicingDeclarations)
          .values({
            id: newId('ned'),
            orgId,
            turnoverBand: band,
            declaredBy: actor.id!,
            declaredAt: clock.now(),
            requestId: actor.requestId ?? null,
          })
          .returning();
        await store.audit(
          tx,
          actor,
          'network.einvoicing.declared',
          { type: 'network_party', id: orgId },
          { id: row!.id, from: before?.turnoverBand ?? null, to: band },
        );
      });
      return einvoicingOf(orgId);
    },

    /**
     * Before a seller's goods invoice (FG-06): refuses without its authority
     * (`INVOICING_AUTHORITY_MISSING`), else says whether its documents need an IRN now.
     */
    async supplierInvoicing(orgId: string): Promise<{ einvoicing: boolean }> {
      await authority.assertInvoicingAuthority(orgId);
      return { einvoicing: (await einvoicingOf(orgId)).applies };
    },
  };
}
