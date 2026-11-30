// Sample and specification approval (docs/design/goods-receiving.md R9; plan TD-10). A
// business asks that a variant, for a BOQ row and a site (or every site), be approved from its
// sample or its specification before the bulk goes out; one who approves decides it: approved
// (in a named batch or any), rejected, or revision required. While the latest request for a line
// is not approved, or the line buys a substitute of the approved variant, the bulk does not leave
// and the site accepts none of it; goods of another batch than the approved one are held. An
// approval is the business's judgment of the sample: it never certifies structural suitability.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, count, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { CommercePorts } from './ports';
import {
  normalisedRef,
  specAllows,
  specVerdict,
  type PartLine,
  type SpecApprovalFacts,
  type SpecDecision,
  type SpecVerdict,
} from './receiving-rules';
import {
  SPECS_ENABLED,
  SPECS_PENDING,
  SPECS_SELF_DECIDE,
  SPECS_SUBSTITUTION_VOIDS,
} from './receiving-settings';
import { materialsOrders, type MaterialsOrder } from './schema';
import { commerceBoqImports } from './schema-boqs';
import { commerceCheckouts } from './schema-marketplace';
import { commerceProcurementContexts } from './schema-procurement';
import { commerceSpecApprovals, type SpecApproval } from './schema-receiving';
import { PROOF_PHOTOS } from './settings';
import type { Actor, OrderStore } from './store';

const t = commerceSpecApprovals;
const notFound = () => new AppError('NOT_FOUND', 404, 'No such specification request.');
const invalid = (message: string) => new AppError('SPEC_INVALID', 422, message);
const LIST_LIMIT = 200;

export interface SpecRequestInput {
  variantId: string;
  procurementContextId?: string | null | undefined;
  boqImportId?: string | null | undefined;
  boqRowNo?: number | null | undefined;
  specRevision: string;
  specification: string;
  batch?: string | null | undefined;
  sampleOrderId?: string | null | undefined;
  attachmentIds?: readonly string[] | undefined;
}

/** Whom a seller order was bought for, as its checkout froze it. */
export interface OrderBuyer {
  buyerOrgId: string | null;
  procurementContextId: string | null;
}

export function createSpecApprovals(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: CommercePorts;
  store: Pick<OrderStore, 'audit'>;
}) {
  const { db, clock, settings, ports, store } = deps;
  const target = (id: string) => ({ type: 'spec_approval', id });
  const party = (orgId: string) => `party:${orgId}`;

  async function own(orgId: string, id: string, exec: Db | Tx = db): Promise<SpecApproval> {
    const [row] = await exec
      .select()
      .from(t)
      .where(and(eq(t.id, id), eq(t.buyerOrgId, orgId)));
    if (!row) throw notFound();
    return row;
  }

  async function buyerOf(order: MaterialsOrder, exec: Db | Tx = db): Promise<OrderBuyer> {
    if (!order.checkoutId) return { buyerOrgId: null, procurementContextId: null };
    const [row] = await exec
      .select({
        buyerOrgId: commerceCheckouts.buyerOrgId,
        procurementContextId: commerceCheckouts.procurementContextId,
      })
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, order.checkoutId));
    return row ?? { buyerOrgId: null, procurementContextId: null };
  }

  /**
   * M6: the business's latest live request (withdrawn ones left out) at the order's site or for
   * every site, for each of these lines' variants and for each of their BOQ rows: every one, with
   * no limit that could drop the only request for a variant.
   */
  async function approvalsFor(
    orgId: string,
    contextId: string | null,
    lines: MaterialsOrder['lines'],
    exec: Db | Tx = db,
  ): Promise<SpecApprovalFacts[]> {
    const variants = [...new Set(lines.map((l) => l.variantId))];
    const boqs = [...new Set(lines.flatMap((l) => (l.sources ?? []).map((s) => s.boqId)))];
    const live = and(
      eq(t.buyerOrgId, orgId),
      ne(t.status, 'withdrawn'),
      contextId
        ? or(isNull(t.procurementContextId), eq(t.procurementContextId, contextId))
        : isNull(t.procurementContextId),
    );
    const byVariant = await exec
      .selectDistinctOn([t.variantId])
      .from(t)
      .where(and(live, inArray(t.variantId, variants)))
      .orderBy(t.variantId, desc(t.requestedAt), desc(t.id));
    const byRow =
      boqs.length === 0
        ? []
        : await exec
            .selectDistinctOn([t.boqImportId, t.boqRowNo])
            .from(t)
            .where(and(live, inArray(t.boqImportId, boqs)))
            .orderBy(t.boqImportId, t.boqRowNo, desc(t.requestedAt), desc(t.id));
    return [...new Map([...byVariant, ...byRow].map((row) => [row.id, row])).values()];
  }

  /** R9: each line's verdict; every line `none` for a person's own order or with the switch off. */
  async function verdicts(
    order: MaterialsOrder,
    exec: Db | Tx = db,
  ): Promise<Map<number, SpecVerdict>> {
    const out = new Map<number, SpecVerdict>(
      order.lines.map((l) => [l.lineNo, { state: 'none' } as SpecVerdict]),
    );
    const buyer = await buyerOf(order, exec);
    if (!buyer.buyerOrgId) return out;
    const now = clock.now();
    if (!settings.at(SPECS_ENABLED, now, party(buyer.buyerOrgId))) return out;
    const approvals = await approvalsFor(
      buyer.buyerOrgId,
      buyer.procurementContextId,
      order.lines,
      exec,
    );
    if (approvals.length === 0) return out;
    const voids = settings.at(SPECS_SUBSTITUTION_VOIDS, now, party(buyer.buyerOrgId));
    for (const line of order.lines) {
      out.set(line.lineNo, specVerdict(line, approvals, buyer.procurementContextId, voids));
    }
    return out;
  }

  /**
   * R9: refuses goods leaving (409 `SPEC_NOT_APPROVED`) while a line waits for its approval, was
   * substituted, or (for a part naming its batch) is of another batch than the approved one. A
   * whole order names no batch: the site checks it at receipt.
   */
  async function gate(order: MaterialsOrder, part: readonly PartLine[] | null): Promise<void> {
    const judged = await verdicts(order);
    const lines = part
      ? part.map((p) => ({ lineNo: p.lineNo, batch: p.batch ?? null, named: true }))
      : order.lines.map((l) => ({ lineNo: l.lineNo, batch: null, named: false }));
    for (const line of lines) {
      const verdict = judged.get(line.lineNo) ?? { state: 'none' };
      const allowed = line.named
        ? specAllows(verdict, line.batch)
        : verdict.state === 'none' || verdict.state === 'approved';
      if (!allowed) {
        throw new AppError(
          'SPEC_NOT_APPROVED',
          409,
          verdict.state === 'approved'
            ? `Line ${line.lineNo}: the buyer approved batch ${verdict.batch}; send that batch.`
            : `Line ${line.lineNo}: the buyer’s sample or specification approval is not given yet.`,
        );
      }
    }
  }

  async function check(orgId: string, input: SpecRequestInput, actor: Actor) {
    const [variant] = await ports.variants([input.variantId]);
    if (!variant) throw invalid('No such product variant.');
    if (input.procurementContextId) {
      const [context] = await db
        .select({ id: commerceProcurementContexts.id })
        .from(commerceProcurementContexts)
        .where(
          and(
            eq(commerceProcurementContexts.id, input.procurementContextId),
            eq(commerceProcurementContexts.buyerOrgId, orgId),
          ),
        );
      if (!context) throw invalid('No such site of the business.');
    }
    if ((input.boqImportId == null) !== (input.boqRowNo == null)) {
      throw invalid('Name the BOQ and its row together.');
    }
    if (input.boqImportId) {
      const [boq] = await db
        .select({ rows: commerceBoqImports.rows })
        .from(commerceBoqImports)
        .where(
          and(
            eq(commerceBoqImports.id, input.boqImportId),
            eq(commerceBoqImports.buyerOrgId, orgId),
          ),
        );
      if (!boq?.rows.some((r) => r.rowNo === input.boqRowNo)) {
        throw invalid('No such row in a BOQ of the business.');
      }
    }
    if (input.sampleOrderId) {
      const [sample] = await db
        .select({ order: materialsOrders, buyerOrgId: commerceCheckouts.buyerOrgId })
        .from(materialsOrders)
        .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
        .where(and(eq(materialsOrders.id, input.sampleOrderId), eq(materialsOrders.sample, true)));
      const mine =
        sample &&
        (sample.buyerOrgId === orgId || sample.order.customerId === actor.id) &&
        sample.order.lines.some((l) => l.variantId === input.variantId);
      if (!mine)
        throw invalid('No such sample order of this variant, bought by you or the business.');
    }
    const photos = [...new Set(input.attachmentIds ?? [])];
    if (photos.length > 0) {
      const owned = await ports.sitePhotos(actor.id, photos);
      if (owned.size !== photos.length || photos.length > Math.min(10, settings.at(PROOF_PHOTOS))) {
        throw invalid('Attach your own uploaded photos of the sample or the specification.');
      }
    }
    const revision = input.specRevision.trim();
    const text = input.specification.trim();
    const batch = normalisedRef(input.batch);
    if (revision.length < 1 || revision.length > 40)
      throw invalid('Name the revision in 1 to 40 characters.');
    if (text.length < 3 || text.length > 1000)
      throw invalid('Describe the specification in 3 to 1,000 characters.');
    if (batch && batch.length > 60) throw invalid('A batch is at most 60 characters.');
    return { revision, text, batch, photos };
  }

  return {
    verdicts,
    gate,
    buyerOf,

    async list(
      orgId: string,
      filter: { status?: SpecApproval['status'] | undefined; variantId?: string | undefined },
    ): Promise<SpecApproval[]> {
      return db
        .select()
        .from(t)
        .where(
          and(
            eq(t.buyerOrgId, orgId),
            filter.status ? eq(t.status, filter.status) : undefined,
            filter.variantId ? eq(t.variantId, filter.variantId) : undefined,
          ),
        )
        .orderBy(desc(t.requestedAt))
        .limit(LIST_LIMIT);
    },

    get: own,

    /** R9: a request, pending until decided; at most `commerce.specs.pending_limit` undecided. */
    async request(orgId: string, input: SpecRequestInput, actor: Actor): Promise<SpecApproval> {
      const valid = await check(orgId, input, actor);
      return db.transaction(async (tx) => {
        // One business's requests in turn, so two at once cannot pass the limit together.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.specs:${orgId}`}))`);
        const [pending] = await tx
          .select({ n: count() })
          .from(t)
          .where(and(eq(t.buyerOrgId, orgId), eq(t.status, 'pending')));
        if (Number(pending?.n ?? 0) >= settings.at(SPECS_PENDING)) {
          throw new AppError(
            'SPEC_LIMIT',
            409,
            'The business has too many undecided specification requests.',
          );
        }
        const now = clock.now();
        const [row] = await tx
          .insert(t)
          .values({
            id: newId('spe'),
            buyerOrgId: orgId,
            procurementContextId: input.procurementContextId ?? null,
            variantId: input.variantId,
            boqImportId: input.boqImportId ?? null,
            boqRowNo: input.boqRowNo ?? null,
            specRevision: valid.revision,
            specification: valid.text,
            batch: valid.batch,
            sampleOrderId: input.sampleOrderId ?? null,
            attachmentIds: valid.photos,
            status: 'pending',
            requestedBy: actor.id,
            requestedAt: now,
            version: 1,
            updatedAt: now,
          })
          .returning();
        await store.audit(tx, actor, 'commerce.spec_approval.requested', target(row!.id), {
          variantId: row!.variantId,
          procurementContextId: row!.procurementContextId,
          specRevision: row!.specRevision,
          batch: row!.batch,
        });
        return row!;
      });
    },

    /**
     * R9: one who approves decides a pending request once; the requester only when the business
     * allows it (`commerce.specs.self_decide`). 409 `SPEC_DECIDED`; 403 `SELF_DECISION`.
     */
    async decide(
      orgId: string,
      id: string,
      input: { decision: SpecDecision; note?: string | undefined },
      actor: Actor,
    ): Promise<SpecApproval> {
      const note = input.note?.trim() || null;
      if (note !== null && (note.length < 3 || note.length > 500)) {
        throw invalid('A note is 3 to 500 characters.');
      }
      if (input.decision !== 'approved' && !note) {
        throw invalid('Say why it was rejected or what must be revised.');
      }
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(t)
          .where(and(eq(t.id, id), eq(t.buyerOrgId, orgId)))
          .for('update');
        if (!row) throw notFound();
        if (row.status === input.decision) return row;
        if (row.status !== 'pending') {
          throw new AppError('SPEC_DECIDED', 409, 'This request was decided or withdrawn.');
        }
        if (
          row.requestedBy === actor.id &&
          !settings.at(SPECS_SELF_DECIDE, clock.now(), party(orgId))
        ) {
          throw new AppError(
            'SELF_DECISION',
            403,
            'Another person who approves decides your request.',
          );
        }
        const now = clock.now();
        const [next] = await tx
          .update(t)
          .set({
            status: input.decision,
            decidedBy: actor.id,
            decidedAt: now,
            decisionNote: note,
            version: row.version + 1,
            updatedAt: now,
          })
          .where(eq(t.id, id))
          .returning();
        await store.audit(tx, actor, `commerce.spec_approval.${input.decision}`, target(id), {
          variantId: row.variantId,
          batch: row.batch,
        });
        return next!;
      });
    },

    /** R9: a pending request withdrawn by one who prepares; a decided one stays as decided. */
    async withdraw(orgId: string, id: string, actor: Actor): Promise<SpecApproval> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(t)
          .where(and(eq(t.id, id), eq(t.buyerOrgId, orgId)))
          .for('update');
        if (!row) throw notFound();
        if (row.status === 'withdrawn') return row;
        if (row.status !== 'pending') {
          throw new AppError('SPEC_DECIDED', 409, 'This request was decided; ask again instead.');
        }
        const [next] = await tx
          .update(t)
          .set({ status: 'withdrawn', version: row.version + 1, updatedAt: clock.now() })
          .where(eq(t.id, id))
          .returning();
        await store.audit(tx, actor, 'commerce.spec_approval.withdrawn', target(id), {});
        return next!;
      });
    },
  };
}

export type SpecApprovals = ReturnType<typeof createSpecApprovals>;
