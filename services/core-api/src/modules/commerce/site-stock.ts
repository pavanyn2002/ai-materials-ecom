// A business's site stock, kept by hand (docs/design/site-inventory.md S5 to S11; plan TD-26):
// goods issued to a crew, used, returned unused or wasted against the issue; a count of the store
// with its reason; a movement reversed once; goods sent to another site of the business and
// received there, a shortfall with its reason, or the sending cancelled; and the members an owner
// names to keep a site. Every write carries the keeper's `Idempotency-Key` (offline drafts send it
// again), is checked again under the site's lock, and is audited.
import { createHash } from 'node:crypto';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, eq, gt, inArray, or } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { isPriceUnit, itemKeyOf } from './outside-purchase-rules';
import type { CommercePorts } from './ports';
import type { PurchaseMembers } from './purchase-policies';
import { commerceProcurementContexts } from './schema-procurement';
import {
  commerceSiteCustodians,
  commerceSiteStockMovements,
  commerceSiteStockTransfers,
  type SiteStock,
  type SiteStockMovement,
  type SiteStockTransfer,
} from './schema-site-stock';
import type { SiteStockLedger } from './site-stock-ledger';
import {
  countDifference,
  countIsStale,
  KEEPING_ROLES,
  keepProblems,
  keepsSite,
  lotOf,
  MAX_LOT,
  MAX_QUANTITY,
  mayCorrect,
  MAX_NOTE,
  MIN_REASON,
  occurredAtOk,
  outstanding,
  pathOf,
  receiptOfTransfer,
  REVERSIBLE,
  transferProblems,
  type KeepInput,
  type TransferLine,
} from './site-stock-rules';
import {
  BACKDATE_DAYS,
  CORRECTIONS_BY,
  CUSTODIAN_SCOPE,
  DIRECT_CONSUMPTION,
} from './site-stock-settings';
import { orderStore, type Actor } from './store';

const m = commerceSiteStockMovements;
const tr = commerceSiteStockTransfers;
const cu = commerceSiteCustodians;
const pc = commerceProcurementContexts;

/** Most custodians named for one site. */
export const MAX_CUSTODIANS = 50;
const UNIQUE = '23505';

/** Who keeps: the member, and whether their role approves purchases (an owner). */
export interface Keeper {
  actor: Actor;
  owner: boolean;
}

/** FG-23 (off-platform-purchases.md O-R3): what a site held before the ledger knew it. */
export interface OpeningInput {
  /** A catalogue variant; absent: a free-text item, keyed by its words as outside orders are. */
  variantId?: string | null | undefined;
  description: string;
  unit: string;
  lot?: string | null | undefined;
  quantity: number;
  reason: string;
  occurredAt: string;
}

export interface TransferInput {
  toContextId: string;
  lines: { balanceId: string; quantity: number }[];
  note?: string | null | undefined;
}

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pgCode = (error: unknown): string | undefined => {
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  return typeof e?.code === 'string'
    ? e.code
    : typeof e?.cause?.code === 'string'
      ? e.cause.code
      : undefined;
};
const words = (s: string | null | undefined) => {
  const t = (s ?? '').trim();
  return t.length > 0 ? t : null;
};
const noSite = () => refused('NOT_FOUND', 404, 'No such site.');
const noLine = () => refused('NOT_FOUND', 404, 'No such stock line at this site.');
const mismatch = () =>
  refused('IDEMPOTENCY_MISMATCH', 409, 'This Idempotency-Key was used for another change.');

export function createSiteStock(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ledger: SiteStockLedger;
  /** Identity's members; custodians are named from them (503 when unset). */
  members?: PurchaseMembers | undefined;
  /** Catalogue's variants, for an opening's product (FG-23); unset, only free-text items. */
  ports?: Pick<CommercePorts, 'variants'> | undefined;
}) {
  const { db, clock, settings, ledger } = deps;
  const { audit } = orderStore(db, clock);
  const party = (orgId: string) => `party:${orgId}`;

  /** The business's own site; another business's is absent (404). */
  async function siteOf(orgId: string, contextId: string, exec: Db | Tx = db) {
    const [row] = await exec
      .select()
      .from(pc)
      .where(and(eq(pc.id, contextId), eq(pc.buyerOrgId, orgId)));
    if (!row) throw noSite();
    return row;
  }

  async function custodiansOf(contextId: string, exec: Db | Tx = db): Promise<string[]> {
    const rows = await exec
      .select({ userId: cu.userId })
      .from(cu)
      .where(eq(cu.contextId, contextId));
    return rows.map((r) => r.userId).sort();
  }

  /** S11: whether this keeper keeps the site under the business's scope. */
  async function keeps(orgId: string, contextId: string, who: Keeper): Promise<boolean> {
    const scope = settings.at(CUSTODIAN_SCOPE, clock.now(), party(orgId));
    return keepsSite(
      { owner: who.owner, userId: who.actor.id },
      scope,
      scope === 'assigned' ? await custodiansOf(contextId) : [],
    );
  }
  async function assertKeeps(orgId: string, contextId: string, who: Keeper) {
    if (!(await keeps(orgId, contextId, who))) {
      throw refused('NOT_CUSTODIAN', 403, 'You do not keep this site’s stock.');
    }
  }
  const corrects = (orgId: string, who: Keeper) =>
    mayCorrect(who, settings.at(CORRECTIONS_BY, clock.now(), party(orgId)));
  function assertCorrects(orgId: string, who: Keeper) {
    if (!corrects(orgId, who)) {
      throw refused('OWNERS_CORRECT', 403, 'Only owners count the store and reverse movements.');
    }
  }

  /** S9: the movement a key already made, or undefined; another body under it is refused. */
  async function replayed(orgId: string, key: string, hash: string, exec: Db | Tx = db) {
    const [row] = await exec
      .select()
      .from(m)
      .where(and(eq(m.buyerOrgId, orgId), eq(m.requestKey, key)));
    if (!row) return undefined;
    if (row.requestHash !== hash) throw mismatch();
    return row;
  }

  /** Runs a keyed write; a concurrent first use of the key answers what it made. */
  async function keyed(
    orgId: string,
    key: string,
    hash: string,
    work: () => Promise<SiteStockMovement | null>,
  ): Promise<SiteStockMovement | null> {
    const before = await replayed(orgId, key, hash);
    if (before) return before;
    try {
      return await work();
    } catch (error) {
      if (pgCode(error) === UNIQUE) {
        const again = await replayed(orgId, key, hash);
        if (again) return again;
      }
      throw error;
    }
  }

  function occurredAt(at: string): Date {
    const now = clock.now();
    const when = new Date(at);
    if (!occurredAtOk(when, now, settings.at(BACKDATE_DAYS, now))) {
      throw refused(
        'OCCURRED_AT_INVALID',
        422,
        `Say when it happened: not in the future, and no more than ${settings.at(BACKDATE_DAYS, now)} days ago.`,
      );
    }
    return when;
  }

  /** S5: an issue of the balance, and its movements so far, under the site's lock. */
  async function issueOf(tx: Tx, balance: SiteStock, issueId: string) {
    const rows = await tx
      .select()
      .from(m)
      .where(and(eq(m.balanceId, balance.id), or(eq(m.id, issueId), eq(m.issueId, issueId))));
    const issue = rows.find((r) => r.id === issueId && r.kind === 'issue');
    if (!issue) throw refused('NOT_FOUND', 404, 'No such issue of this stock line.');
    return { issue, left: outstanding(issueId, rows) };
  }

  /**
   * S5 to S7: a keeper's issue, use, unused return, waste or count. Answers the movement (null
   * for none) and the balance after it.
   */
  async function keep(
    orgId: string,
    contextId: string,
    input: KeepInput,
    key: string,
    who: Keeper,
  ): Promise<SiteStockMovement | null> {
    const direct = settings.at(DIRECT_CONSUMPTION, clock.now(), party(orgId));
    if (input.kind === 'consumption' && !input.issueId && !direct) {
      throw refused('ISSUE_REQUIRED', 422, 'Record use against the issue that took the goods.');
    }
    const problems = keepProblems(input, direct);
    if (problems.length > 0) throw refused('STOCK_MOVE_INVALID', 422, problems.join(' '));
    const when = occurredAt(input.occurredAt);
    const note = words(input.note);
    const hash = digest({ contextId, ...input, note });
    await siteOf(orgId, contextId);
    await assertKeeps(orgId, contextId, who);
    if (input.kind === 'count') assertCorrects(orgId, who);
    return keyed(orgId, key, hash, () =>
      db.transaction(async (tx) => {
        await ledger.lockSite(tx, contextId);
        // A draft sent twice at once: the second answers the first under the lock.
        const raced = await replayed(orgId, key, hash, tx);
        if (raced) return raced;
        const balance = await ledger.balanceById(tx, orgId, contextId, input.balanceId);
        if (!balance) throw noLine();
        const base = {
          recordedBy: who.actor.id,
          occurredAt: when,
          requestKey: key,
          requestHash: hash,
          note,
        };
        let posted: { movement: SiteStockMovement; balance: SiteStock };
        if (input.kind === 'count') {
          const counted = input.counted!;
          // Review 2: a count is of the store its keeper saw; anything moved since refuses it.
          const [since] = await tx
            .select({ id: m.id })
            .from(m)
            .where(and(eq(m.balanceId, balance.id), gt(m.recordedAt, when)))
            .limit(1);
          if (countIsStale(balance, input.expected!, Boolean(since))) {
            throw refused(
              'COUNT_STALE',
              409,
              'The store changed since this count was made: count it again.',
            );
          }
          const diff = countDifference(balance.available, counted);
          const kind = diff?.kind ?? 'count_match';
          posted = await ledger.post(tx, balance, {
            ...base,
            kind,
            ...pathOf(kind),
            quantity: diff?.quantity ?? 0,
            expected: input.expected!,
            counted,
          });
        } else if (input.kind === 'issue') {
          posted = await ledger.post(
            tx,
            balance,
            {
              ...base,
              kind: 'issue',
              ...pathOf('issue'),
              quantity: input.quantity!,
              crew: words(input.crew),
              workPackage: words(input.workPackage),
            },
            refused('SITE_STOCK_IN_USE', 409, `The store has ${balance.available} to issue.`),
          );
        } else {
          const fromIssue = Boolean(input.issueId);
          if (fromIssue) {
            const { left } = await issueOf(tx, balance, input.issueId!);
            if (input.quantity! > left) {
              throw refused('ISSUE_SHORT', 409, `This issue has ${left} still with its crew.`);
            }
          }
          posted = await ledger.post(
            tx,
            balance,
            {
              ...base,
              kind: input.kind,
              ...pathOf(input.kind, fromIssue),
              quantity: input.quantity!,
              issueId: input.issueId ?? null,
              reason: input.kind === 'waste' ? (input.reason ?? null) : null,
            },
            refused('SITE_STOCK_IN_USE', 409, `The store has ${balance.available}.`),
          );
        }
        await audit(
          tx,
          who.actor,
          'commerce.site_stock.kept',
          { type: 'site_stock', id: balance.id },
          {
            contextId,
            kind: posted.movement.kind,
            quantity: posted.movement.quantity,
            movementId: posted.movement.id,
            issueId: posted.movement.issueId,
          },
        );
        return posted.movement;
      }),
    );
  }

  /** S8: a keeper's movement reversed once, with a reason; both are kept. */
  async function reverse(
    orgId: string,
    contextId: string,
    movementId: string,
    reason: string,
    key: string,
    who: Keeper,
  ): Promise<SiteStockMovement | null> {
    const note = words(reason);
    if (!note || note.length < MIN_REASON || note.length > MAX_NOTE) {
      throw refused('REASON_INVALID', 422, `Say why, in ${MIN_REASON} to ${MAX_NOTE} characters.`);
    }
    const hash = digest({ contextId, movementId, note });
    await siteOf(orgId, contextId);
    await assertKeeps(orgId, contextId, who);
    assertCorrects(orgId, who);
    try {
      return await keyed(orgId, key, hash, () =>
        db.transaction(async (tx) => {
          await ledger.lockSite(tx, contextId);
          const raced = await replayed(orgId, key, hash, tx);
          if (raced) return raced;
          const [original] = await tx
            .select()
            .from(m)
            .where(and(eq(m.id, movementId), eq(m.buyerOrgId, orgId), eq(m.contextId, contextId)));
          if (!original) throw refused('NOT_FOUND', 404, 'No such movement at this site.');
          if (!REVERSIBLE.includes(original.kind)) {
            throw refused('NOT_REVERSIBLE', 409, 'This movement is corrected by its own flow.');
          }
          const [already] = await tx
            .select({ id: m.id })
            .from(m)
            .where(eq(m.reversesId, original.id));
          if (already) throw refused('REVERSED', 409, 'This movement was reversed already.');
          const balance = await ledger.balanceById(tx, orgId, contextId, original.balanceId);
          if (!balance) throw noLine();
          if (original.kind === 'issue') {
            const { left } = await issueOf(tx, balance, original.id);
            if (left !== original.quantity) {
              throw refused(
                'ISSUE_IN_USE',
                409,
                'Use, returns or waste were recorded against this issue: reverse those first.',
              );
            }
          }
          const posted = await ledger.post(tx, balance, {
            kind: 'reversal',
            from: original.toBucket,
            to: original.fromBucket,
            quantity: original.quantity,
            issueId: original.kind === 'issue' ? original.id : original.issueId,
            reversesId: original.id,
            note,
            recordedBy: who.actor.id,
            requestKey: key,
            requestHash: hash,
          });
          await audit(
            tx,
            who.actor,
            'commerce.site_stock.reversed',
            { type: 'site_stock', id: balance.id },
            {
              contextId,
              movementId: original.id,
              kind: original.kind,
              quantity: original.quantity,
            },
          );
          return posted.movement;
        }),
      );
    } catch (error) {
      if (pgCode(error) === UNIQUE) {
        throw refused('REVERSED', 409, 'This movement was reversed already.');
      }
      throw error;
    }
  }

  /** S10: the business's transfer by id; another's is absent. */
  async function transferOf(orgId: string, transferId: string, exec: Db | Tx = db) {
    const [row] = await exec
      .select()
      .from(tr)
      .where(and(eq(tr.id, transferId), eq(tr.buyerOrgId, orgId)));
    if (!row) throw refused('NOT_FOUND', 404, 'No such transfer.');
    return row;
  }

  /** S10: goods sent from one of the business's sites to another open one. */
  async function sendTransfer(
    orgId: string,
    fromContextId: string,
    input: TransferInput,
    key: string,
    who: Keeper,
  ): Promise<SiteStockTransfer> {
    const problems = transferProblems(input.lines);
    const note = words(input.note);
    if (note && note.length > MAX_NOTE) problems.push(`A note is at most ${MAX_NOTE} characters.`);
    if (input.toContextId === fromContextId) problems.push('Send to another site.');
    if (problems.length > 0) throw refused('TRANSFER_INVALID', 422, problems.join(' '));
    await siteOf(orgId, fromContextId);
    const to = await siteOf(orgId, input.toContextId);
    if (to.status !== 'open') throw refused('TRANSFER_INVALID', 422, 'Send to an open site.');
    await assertKeeps(orgId, fromContextId, who);
    const hash = digest({ fromContextId, ...input, note });
    const replay = async (exec: Db | Tx = db) => {
      const [row] = await exec
        .select()
        .from(tr)
        .where(and(eq(tr.buyerOrgId, orgId), eq(tr.requestKey, key)));
      if (row && row.requestHash !== hash) throw mismatch();
      return row;
    };
    const before = await replay();
    if (before) return before;
    try {
      return await db.transaction(async (tx) => {
        await ledger.lockSites(tx, [fromContextId, input.toContextId]);
        const raced = await replay(tx);
        if (raced) return raced;
        const id = newId('sst');
        // The transfer is written first (its movements name it), from its lines as read under
        // the lock; a line the store cannot give refuses the whole transfer below.
        const balances: { balance: SiteStock; quantity: number }[] = [];
        for (const l of input.lines) {
          const balance = await ledger.balanceById(tx, orgId, fromContextId, l.balanceId);
          if (!balance) throw noLine();
          balances.push({ balance, quantity: l.quantity });
        }
        const lines: TransferLine[] = balances.map(({ balance, quantity }) => ({
          balanceId: balance.id,
          variantId: balance.variantId,
          unit: balance.unit,
          lot: balance.lot,
          name: balance.name,
          sent: quantity,
          received: null,
        }));
        const now = clock.now();
        const [row] = await tx
          .insert(tr)
          .values({
            id,
            buyerOrgId: orgId,
            fromContextId,
            toContextId: input.toContextId,
            status: 'in_transit',
            lines,
            note,
            dispatchedBy: who.actor.id,
            dispatchedAt: now,
            requestKey: key,
            requestHash: hash,
            version: 1,
            updatedAt: now,
          })
          .returning();
        for (const { balance, quantity } of balances) {
          await ledger.post(
            tx,
            balance,
            {
              kind: 'transfer_out',
              ...pathOf('transfer_out'),
              quantity,
              transferId: id,
              note,
              recordedBy: who.actor.id,
            },
            refused(
              'SITE_STOCK_IN_USE',
              409,
              `${balance.name}: the store has ${balance.available}.`,
            ),
          );
        }
        await audit(
          tx,
          who.actor,
          'commerce.site_stock.transfer_sent',
          { type: 'site_stock_transfer', id },
          {
            from: fromContextId,
            to: input.toContextId,
            lines: lines.map((l) => ({ balanceId: l.balanceId, sent: l.sent })),
          },
        );
        return row!;
      });
    } catch (error) {
      if (pgCode(error) === UNIQUE) {
        const again = await replay();
        if (again) return again;
      }
      throw error;
    }
  }

  /**
   * S10: the destination's keeper records what arrived of each line; a shortfall, with its
   * reason, is lost at the sender. The same answer again is a replay.
   */
  async function receiveTransfer(
    orgId: string,
    transferId: string,
    input: { received: number[]; note?: string | null | undefined },
    who: Keeper,
  ): Promise<SiteStockTransfer> {
    const known = await transferOf(orgId, transferId);
    await assertKeeps(orgId, known.toContextId, who);
    const note = words(input.note);
    if (note && note.length > MAX_NOTE) {
      throw refused('TRANSFER_INVALID', 422, `A note is at most ${MAX_NOTE} characters.`);
    }
    return db.transaction(async (tx) => {
      await ledger.lockSites(tx, [known.fromContextId, known.toContextId]);
      const [row] = await tx.select().from(tr).where(eq(tr.id, transferId)).for('update');
      const t = row!;
      if (t.status === 'received') {
        const same = t.lines.every((l, i) => l.received === input.received[i]);
        if (same && t.lines.length === input.received.length) return t;
      }
      if (t.status !== 'in_transit') {
        throw refused('TRANSFER_DONE', 409, `This transfer was ${t.status} already.`);
      }
      const checked = receiptOfTransfer(t.lines, input.received, note);
      if ('problem' in checked) throw refused('TRANSFER_INVALID', 422, checked.problem);
      const lines: TransferLine[] = [];
      for (const [i, l] of t.lines.entries()) {
        const got = input.received[i]!;
        const lost = checked.lost[i]!;
        let sender = await ledger.balanceById(tx, orgId, t.fromContextId, l.balanceId);
        if (!sender) throw noLine();
        const base = { transferId, recordedBy: who.actor.id };
        if (got > 0) {
          sender = (
            await ledger.post(tx, sender, {
              ...base,
              kind: 'transfer_delivered',
              ...pathOf('transfer_delivered'),
              quantity: got,
            })
          ).balance;
          const into = await ledger.balanceFor(tx, {
            orgId,
            contextId: t.toContextId,
            variantId: l.variantId,
            unit: l.unit,
            lot: l.lot,
            name: l.name,
          });
          await ledger.post(tx, into, {
            ...base,
            kind: 'transfer_in',
            ...pathOf('transfer_in'),
            quantity: got,
          });
        }
        if (lost > 0) {
          await ledger.post(tx, sender, {
            ...base,
            kind: 'transfer_loss',
            ...pathOf('transfer_loss'),
            quantity: lost,
            note,
          });
        }
        lines.push({ ...l, received: got });
      }
      const now = clock.now();
      const [after] = await tx
        .update(tr)
        .set({
          status: 'received',
          lines,
          discrepancyNote: checked.lost.some((n) => n > 0) ? note : null,
          receivedBy: who.actor.id,
          receivedAt: now,
          version: t.version + 1,
          updatedAt: now,
        })
        .where(eq(tr.id, transferId))
        .returning();
      await audit(
        tx,
        who.actor,
        'commerce.site_stock.transfer_received',
        { type: 'site_stock_transfer', id: transferId },
        {
          lines: lines.map((l) => ({ balanceId: l.balanceId, sent: l.sent, received: l.received })),
        },
      );
      return after!;
    });
  }

  /** S10: the sender takes back a transfer not yet received. Cancelled already is a replay. */
  async function cancelTransfer(
    orgId: string,
    transferId: string,
    who: Keeper,
  ): Promise<SiteStockTransfer> {
    const known = await transferOf(orgId, transferId);
    await assertKeeps(orgId, known.fromContextId, who);
    return db.transaction(async (tx) => {
      await ledger.lockSites(tx, [known.fromContextId, known.toContextId]);
      const [row] = await tx.select().from(tr).where(eq(tr.id, transferId)).for('update');
      const t = row!;
      if (t.status === 'cancelled') return t;
      if (t.status !== 'in_transit') {
        throw refused('TRANSFER_DONE', 409, 'This transfer was received already.');
      }
      for (const l of t.lines) {
        const sender = await ledger.balanceById(tx, orgId, t.fromContextId, l.balanceId);
        if (!sender) throw noLine();
        await ledger.post(tx, sender, {
          kind: 'transfer_cancelled',
          ...pathOf('transfer_cancelled'),
          quantity: l.sent,
          transferId,
          recordedBy: who.actor.id,
        });
      }
      const now = clock.now();
      const [after] = await tx
        .update(tr)
        .set({
          status: 'cancelled',
          cancelledBy: who.actor.id,
          cancelledAt: now,
          version: t.version + 1,
          updatedAt: now,
        })
        .where(eq(tr.id, transferId))
        .returning();
      await audit(
        tx,
        who.actor,
        'commerce.site_stock.transfer_cancelled',
        { type: 'site_stock_transfer', id: transferId },
        { lines: t.lines.length },
      );
      return after!;
    });
  }

  /** S11: an owner names the members who keep the site (owners and custodians only). */
  async function setCustodians(
    orgId: string,
    contextId: string,
    userIds: readonly string[],
    actor: Actor,
  ): Promise<string[]> {
    const wanted = [...new Set(userIds)].sort();
    if (wanted.length > MAX_CUSTODIANS) {
      throw refused('CUSTODIAN_INVALID', 422, `Name at most ${MAX_CUSTODIANS} custodians.`);
    }
    await siteOf(orgId, contextId);
    if (!deps.members) {
      throw refused('MEMBERS_UNAVAILABLE', 503, 'The team is unavailable; try again.');
    }
    const members = await deps.members(orgId);
    const keepers = new Set(
      members.filter((x) => KEEPING_ROLES.includes(x.role)).map((x) => x.userId),
    );
    if (wanted.some((id) => !keepers.has(id))) {
      throw refused(
        'CUSTODIAN_INVALID',
        422,
        'Name members of the business whose role keeps stock (owner or custodian).',
      );
    }
    return db.transaction(async (tx) => {
      await ledger.lockSite(tx, contextId);
      const before = await custodiansOf(contextId, tx);
      await tx.delete(cu).where(eq(cu.contextId, contextId));
      if (wanted.length > 0) {
        const now = clock.now();
        await tx.insert(cu).values(
          wanted.map((userId) => ({
            contextId,
            userId,
            buyerOrgId: orgId,
            assignedBy: actor.id,
            assignedAt: now,
          })),
        );
      }
      await audit(
        tx,
        actor,
        'commerce.site_stock.custodians_set',
        { type: 'procurement_context', id: contextId },
        { before: before.length, after: wanted.length },
      );
      return wanted;
    });
  }

  /**
   * O-R3: opening stock entered by a keeper who may correct the site: one `opening` movement
   * (`count` → `available`, counted as the quantity, expected 0) under the site's lock, once per
   * balance (409 `OPENING_EXISTS`: count the store instead), with the keeper's key and reason.
   */
  async function opening(
    orgId: string,
    contextId: string,
    input: OpeningInput,
    key: string,
    who: Keeper,
  ): Promise<SiteStockMovement> {
    const description = words(input.description);
    const reason = words(input.reason);
    const unit = input.unit.trim().toUpperCase();
    const lot = lotOf(input.lot);
    const problems: string[] = [];
    if (!description || description.length > 300) problems.push('a description of the goods');
    if (!isPriceUnit(unit)) problems.push('a unit the price lists use');
    if (lot.length > MAX_LOT) problems.push(`a lot of at most ${MAX_LOT} characters`);
    if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_QUANTITY) {
      problems.push('a whole quantity counted of 1 or more');
    }
    if (!reason || reason.length < MIN_REASON || reason.length > MAX_NOTE) {
      problems.push(`a reason of ${MIN_REASON} to ${MAX_NOTE} characters`);
    }
    const variantId = input.variantId?.trim() || null;
    if (variantId !== null) {
      const known = (await deps.ports?.variants([variantId])) ?? [];
      if (!known.some((v) => v.id === variantId)) problems.push('a product of the catalogue');
    }
    if (problems.length > 0)
      throw refused('STOCK_MOVE_INVALID', 422, `Give ${problems.join('; ')}.`);
    const when = occurredAt(input.occurredAt);
    const hash = digest({ contextId, opening: { ...input, description, reason, unit, lot } });
    await siteOf(orgId, contextId);
    await assertKeeps(orgId, contextId, who);
    assertCorrects(orgId, who);
    const made = await keyed(orgId, key, hash, () =>
      db.transaction(async (tx) => {
        await ledger.lockSite(tx, contextId);
        const raced = await replayed(orgId, key, hash, tx);
        if (raced) return raced;
        const balance = await ledger.balanceFor(tx, {
          orgId,
          contextId,
          variantId: itemKeyOf(variantId, description!),
          unit,
          lot,
          name: description!,
        });
        const [before] = await tx
          .select({ id: m.id })
          .from(m)
          .where(and(eq(m.balanceId, balance.id), eq(m.kind, 'opening')))
          .limit(1);
        if (before) {
          throw refused(
            'OPENING_EXISTS',
            409,
            'This line’s opening stock was entered already; count the store instead.',
          );
        }
        const posted = await ledger.post(tx, balance, {
          kind: 'opening',
          ...pathOf('opening'),
          quantity: input.quantity,
          expected: 0,
          counted: input.quantity,
          note: reason,
          occurredAt: when,
          recordedBy: who.actor.id,
          requestKey: key,
          requestHash: hash,
        });
        await audit(
          tx,
          who.actor,
          'commerce.site_stock.opening',
          { type: 'site_stock', id: balance.id },
          { contextId, quantity: input.quantity, movementId: posted.movement.id },
        );
        return posted.movement;
      }),
    );
    return made!;
  }

  return {
    siteOf,
    custodiansOf,
    keeps,
    corrects,
    transferOf,
    keep,
    opening,
    reverse,
    sendTransfer,
    receiveTransfer,
    cancelTransfer,
    setCustodians,
    /** The sites' custodians for several sites at once (reads). */
    async custodiansAt(contextIds: readonly string[]): Promise<Map<string, string[]>> {
      const out = new Map<string, string[]>();
      if (contextIds.length === 0) return out;
      const rows = await db
        .select({ contextId: cu.contextId, userId: cu.userId })
        .from(cu)
        .where(inArray(cu.contextId, [...contextIds]));
      for (const r of rows) out.set(r.contextId, [...(out.get(r.contextId) ?? []), r.userId]);
      return out;
    },
  };
}

export type SiteStockKeeping = ReturnType<typeof createSiteStock>;
