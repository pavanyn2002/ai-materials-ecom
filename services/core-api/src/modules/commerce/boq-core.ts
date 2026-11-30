// What BOQ imports' services share (docs/design/boq.md): matching rows to variants (§5) with their
// quantities converted (B4) and the working kept (TD-02), the row lock (for those who may use the
// BOQ, B11: boq-owners.ts), a move along §3 with its audit row, and the owner's room for another
// BOQ (§7). Split out of boqs.ts so the intake
// (boq-intake.ts), the cart (boq-cart.ts) and the review (boqs.ts) stay small.
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, count, eq, ne } from 'drizzle-orm';
import type { AiDrafts } from '../ai';
import type { SettingsReader } from '../settings';
import {
  BOQ,
  convert,
  conversionDetail,
  decide,
  MAX_ROW_CANDIDATES,
  rank,
  skuTokens,
  wordsOf,
  type BoqAiCall,
  type BoqRow,
  type BoqRowInput,
  type BoqStatus,
  type BoqVariant,
  type MatchSource,
  type Wastage,
} from './boq-rules';
import { readRowInput, type ReadRow } from './boq-source-rules';
import { mayUse, ownedBy, type BoqAccess, type BoqNeed, type BoqOwner } from './boq-owners';
import type { Cart } from './cart';
import type { CommercePorts } from './ports';
import type { ProcurementContexts } from './procurement-contexts';
import { commerceBoqImports, type BoqImport } from './schema-boqs';
import { BOQ_LIVE, BOQ_PAINT_WASTAGE, BOQ_TILE_WASTAGE } from './settings';
import type { Actor, OrderStore } from './store';

/** A published platform BOQ template (templates.md, the `boq` type). */
export interface BoqTemplate {
  key: string;
  name: string;
  rooms: {
    room: string;
    rows: { item: string; size?: string | undefined; quantity: string; unit: string }[];
  }[];
}

/** What BOQ imports read from other modules (§6), wired in commerce-wiring.ts. */
export interface BoqPorts {
  /**
   * Catalogue: for each word set, sellable variants whose product's title, brand or category has
   * any word (≤ 200 each, most words first); a repeated word set is asked once.
   */
  candidates(wordSets: readonly (readonly string[])[]): Promise<BoqVariant[][]>;
  /** Catalogue: these variants, the sellable ones only. */
  variants(ids: readonly string[]): Promise<BoqVariant[]>;
  /** Templates: the published platform `boq` templates. */
  boqTemplates(): Promise<BoqTemplate[]>;
  /** Boards: the owner's board's items; undefined when the board is not theirs. */
  boardItems(
    ownerId: string,
    boardId: string,
  ): Promise<{ title: string; sku: string | null }[] | undefined>;
  /** Media (B6): whether the id is the buyer's own live `boq_source` upload. Unset, none is kept. */
  ownsSource?(ownerId: string, mediaId: string): Promise<boolean>;
  /**
   * Media (B6): the buyer's own `boq_source` upload, kept until `until` (now, to let it go); false
   * when it is not theirs, not that purpose, or gone.
   */
  keepSource?(ownerId: string, mediaId: string, until: Date): Promise<boolean>;
  /**
   * Media (B9): the bytes of the buyer's own ready `boq_source` PDF, for the AI to read into draft
   * rows when they ask; undefined for anything else (another person's, a workbook, gone).
   */
  sourcePdf?(ownerId: string, mediaId: string): Promise<Uint8Array | undefined>;
}

export const noBoqPorts: BoqPorts = {
  candidates: async (wordSets) => wordSets.map(() => []),
  variants: async () => [],
  boqTemplates: async () => [],
  boardItems: async () => undefined,
};

export interface BoqDeps {
  db: Db;
  /** B11: a business's open sites, for the BOQs made for one (purchasing.md P2). */
  contexts: Pick<ProcurementContexts, 'openOf'>;
  clock: Clock;
  ports: CommercePorts;
  store: OrderStore;
  cart: Cart;
  boq?: BoqPorts | undefined;
  ai?: AiDrafts | undefined;
  settings: SettingsReader;
}

export const boqNotFound = () => new AppError('NOT_FOUND', 404, 'No such BOQ.');
export const boqInvalid = (message: string) => new AppError('BOQ_INVALID', 422, message);
/** An owner's BOQs not discarded (B11: a person's own exclude the businesses' they made). */
export const live = (owner: BoqOwner) =>
  and(ownedBy(owner), ne(commerceBoqImports.status, 'discarded'));
export const byId = (variants: readonly BoqVariant[]) =>
  new Map(variants.map((v) => [v.variantId, v]));

/** B4 with its working (TD-02): nothing to convert while the quantity waits for review. */
export function quantitiesOf(row: BoqRow, variant: BoqVariant, wastage: Wastage) {
  if (row.quantity === null) {
    return { cartQuantity: null, conversion: null, conversionDetail: null };
  }
  return {
    ...convert(row, variant, wastage),
    conversionDetail: conversionDetail(row, variant, wastage),
  };
}

/** A row matched to `variant`, its quantity converted (B4). */
export function matched(
  row: BoqRow,
  variant: BoqVariant,
  source: MatchSource,
  confirmed: boolean,
  wastage: Wastage,
  ai: BoqAiCall | null = null,
): BoqRow {
  const candidates = [
    variant.variantId,
    ...row.match.candidates.filter((id) => id !== variant.variantId),
  ].slice(0, MAX_ROW_CANDIDATES);
  return {
    ...row,
    match: { status: 'matched', variantId: variant.variantId, source, confirmed, candidates, ai },
    ...quantitiesOf(row, variant, wastage),
  };
}

/** A read row, numbered, before matching. */
export type NumberedRow = ReadRow & { rowNo: number };

const unmatchedRow = (read: NumberedRow): BoqRow => ({
  rowNo: read.rowNo,
  item: read.item,
  size: read.size,
  quantity: read.quantity,
  unit: read.unit,
  room: read.room,
  source: read.source,
  review: read.review,
  match: {
    status: 'unmatched',
    variantId: null,
    source: null,
    confirmed: false,
    candidates: [],
    ai: null,
  },
  cartQuantity: null,
  conversion: null,
  conversionDetail: null,
});

export function createBoqCore(deps: BoqDeps) {
  const { db, clock, ports, store, settings } = deps;
  const boq = deps.boq ?? noBoqPorts;

  /** B4's wastage in force now. */
  const wastage = (): Wastage => ({
    tileBps: settings.at(BOQ_TILE_WASTAGE),
    paintBps: settings.at(BOQ_PAINT_WASTAGE),
  });

  /**
   * §5: SKUs first, then the rules, row by row; every row kept in order (B1). A heading (B7) is
   * kept but never matched: it names no product. A PDF draft (B9) is matched once the buyer has
   * saved it: nothing the AI read is used before they look.
   */
  async function matchRead(reads: readonly NumberedRow[]): Promise<BoqRow[]> {
    const unmatchable = (r: NumberedRow) =>
      r.review.includes('heading') || r.review.includes('pdf_draft');
    const tokens = reads.map((r) => (unmatchable(r) ? [] : skuTokens(r.item)));
    const bySku = await ports.variantIdsBySku([...new Set(tokens.flat())]);
    const skuVariants = byId(await boq.variants([...new Set(bySku.values())]));
    const skuHits = tokens.map((t) =>
      t.map((s) => skuVariants.get(bySku.get(s) ?? '')).find(Boolean),
    );
    // One Catalogue call for the rows no SKU settles (§5.2).
    const pool = await boq.candidates(
      reads.map((r, i) => (skuHits[i] || unmatchable(r) ? [] : wordsOf(r.item))),
    );
    const w = wastage();
    return reads.map((read, i) => {
      const row = unmatchedRow(read);
      if (unmatchable(read)) return row;
      const hit = skuHits[i];
      if (hit) return matched(row, hit, 'sku', true, w);
      const ranked = rank(row, pool[i] ?? []);
      const decided = decide(ranked);
      const withCandidates = { ...row, match: { ...row.match, ...decided } };
      const best = decided.variantId ? ranked[0]!.variant : undefined;
      return best ? matched(withCandidates, best, 'rules', false, w) : withCandidates;
    });
  }

  /** B6, B7, §5: rows as given, read and numbered from `firstRowNo`, then matched. */
  const match = (inputs: readonly BoqRowInput[], firstRowNo = 1): Promise<BoqRow[]> =>
    matchRead(
      inputs.map((input, i) => ({
        ...readRowInput(input, firstRowNo + i),
        rowNo: firstRowNo + i,
      })),
    );

  /** B11: the BOQ when `access` may `need` it; 404 otherwise, as for a BOQ that is not there. */
  function usable(row: BoqImport | undefined, access: BoqAccess, need: BoqNeed): BoqImport {
    if (!row || row.status === 'discarded' || !mayUse(row, access, need)) throw boqNotFound();
    return row;
  }

  /** The BOQ locked for a change; preparing it is what a change needs (B11). */
  async function lock(tx: Tx, access: BoqAccess, id: string): Promise<BoqImport> {
    const [row] = await tx
      .select()
      .from(commerceBoqImports)
      .where(eq(commerceBoqImports.id, id))
      .for('update');
    return usable(row, access, 'prepare');
  }

  /** The BOQ as `access` may `need` it: read to look, prepare to work on it (B11). */
  async function ofAccess(access: BoqAccess, id: string, need: BoqNeed = 'read') {
    const [row] = await db.select().from(commerceBoqImports).where(eq(commerceBoqImports.id, id));
    return usable(row, access, need);
  }

  /** One move along §3 with its audit row. */
  async function save(
    tx: Tx,
    current: BoqImport,
    to: BoqStatus,
    actor: Actor,
    action: string,
    after: Record<string, unknown>,
    set: Partial<BoqImport> = {},
  ): Promise<BoqImport> {
    BOQ.assert(current.status, to);
    const [row] = await tx
      .update(commerceBoqImports)
      .set({ ...set, status: to, version: current.version + 1, updatedAt: clock.now() })
      .where(eq(commerceBoqImports.id, current.id))
      .returning();
    await store.audit(
      tx,
      actor,
      action,
      { type: 'boq', id: current.id },
      { from: current.status, ...after },
    );
    return row!;
  }

  /**
   * TD-02: work read before a transaction (matching, ADR-0023) holds only if the BOQ did not
   * change meanwhile; otherwise the buyer is asked to try again on what is there now.
   */
  function assertUnchanged(read: BoqImport, locked: BoqImport): void {
    if (read.version !== locked.version) {
      throw new AppError('BOQ_CHANGED', 409, 'The BOQ changed meanwhile; look again and retry.');
    }
  }

  /** §7: an owner keeps at most `commerce.boq.max_live`; checked again under their lock. */
  async function checkRoom(exec: Db | Tx, owner: BoqOwner): Promise<void> {
    const [held] = await exec.select({ n: count() }).from(commerceBoqImports).where(live(owner));
    const most = settings.at(BOQ_LIVE);
    if ((held?.n ?? 0) >= most) {
      throw new AppError(
        'BOQ_LIMIT',
        409,
        `Keep at most ${most} BOQs; delete one you no longer need.`,
      );
    }
  }

  return {
    boq,
    wastage,
    match,
    matchRead,
    lock,
    ofAccess,
    save,
    assertUnchanged,
    checkRoom,
  };
}

export type BoqCore = ReturnType<typeof createBoqCore>;
