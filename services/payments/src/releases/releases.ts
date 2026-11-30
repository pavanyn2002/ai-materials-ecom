// Releases (payments-ledger.md §4.1, §5 F2/F3, §10). Releasing a hold posts F2 or F3 from the
// caller's breakdown, adds to the payee's financial-year totals and creates the payout, all in
// one transaction; the aggregator transfer is asked for after the commit.
import { HoldReleasedV1 } from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, isNull, lte, notExists, sql } from 'drizzle-orm';
import { paiseOf, SETTING_KEYS, type SettingsReader, type SettingValue } from '../settings';
import {
  holdDisputes,
  holds,
  partyFyTotals,
  paymentIntents,
  payouts,
  reconciliationBreaks,
  refunds,
  releaseBreakdowns,
  subMerchants,
  withholdingTotals,
} from '../db/schema';
import type { EscrowService } from '../escrow/escrow';
import { releaseEntry } from '../holds/flows';
import { openDisputes } from '../holds/holds';
import {
  audit,
  hashOf,
  idempotencyMismatch,
  instanceOfHold,
  isUniqueViolation,
  lockHold,
  scopedKey,
  SYSTEM,
  updateHold,
  type Actor,
  type Hold,
} from '../holds/shared';
import type { LinkService } from '../holds/links';
import { checkAgainstGoods, type GoodsInvoices } from '../invoices/goods';
import type { InvoiceService, ReleaseInvoiceSettings } from '../invoices/invoices';
import { postEntry } from '../ledger/journal';
import {
  breakdownFromWire,
  breakdownToWire,
  checkBreakdown,
  linesWire,
  financialYearOf,
  type Breakdown,
  type BreakdownContext,
  type BreakdownWire,
  platformLevies,
} from './breakdown';
import type { AdInvoices } from '../ads/ad-invoices';
import { levyTotal } from '../invoices/levies';
import { assertPartFits, remainingOf, suppliedOf, type SuppliedSoFar } from './part-rules';
import type { SetOffService } from './set-offs';
import {
  LABOUR_LEVY_KEYS,
  LEVY_DEFINITION_KEYS,
  levyDefinitionOf,
  type LabourLevyDefinition,
} from './labour-levies';
import type { Payout, PayoutService } from './payouts';
import { assertPayable, openSubMerchantOn } from './submerchants';
import {
  appliesTo,
  definitionOf,
  HEAD_KEYS,
  headUnknown,
  isLegacyHead,
  LEGACY_APPLIES_TO,
  LEGACY_HEADS,
  newHeadsOf,
  withholdingsOf,
  type HeadDefinition,
} from './withholding';

const AUTO_RELEASE_BATCH = 50;
/** What a supplier-credit release's breakdown row names for the ledger entry and sub-merchant it has none of. */
const NO_MONEY_MOVED = 'supplier_credit';
/** Refusals that clear by themselves; the auto-release job tries again instead of giving up. */
const TRANSIENT = new Set(['REFUND_IN_PROGRESS', 'HOLD_DISPUTED', 'SUBMERCHANT_OUTDATED']);

export interface ReleaseResult {
  hold: Hold;
  payouts: Payout[];
}

/** A part release (money-edges.md M1): its number on the hold, the hold still held. */
export interface PartReleaseResult extends ReleaseResult {
  part: number;
  releasedPaise: bigint;
}

/** What a breakdown takes out of the hold: the supply, s.9(5) GST and levies, and the fee. */
const totalOf = (b: Breakdown): bigint =>
  b.supplyPaise +
  b.gst95Paise +
  levyTotal(platformLevies(b)) +
  b.platformFeePaise +
  b.platformFeeGstPaise;

export type TaxSummary = typeof partyFyTotals.$inferSelect;

type Rows = ReadonlyMap<string, SettingValue>;

type Heads = ReadonlyMap<string, HeadDefinition> | undefined;

/** What a release reads from core-api, read before its transaction locks the hold. */
interface Prefetched {
  rows: Rows;
  invoices: ReleaseInvoiceSettings;
  /** The definitions of the heads it names besides today's two (adaptability.md §4.3). */
  heads: Heads;
  /** TC-07: the labour levies on at the release; [] while every levy is off. */
  levies: LabourLevyDefinition[];
}

/** A register value read in a scope (a head's rate at `head:<code>`), or in the default. */
interface KeyRef {
  key: string;
  scope?: string | undefined;
}

/**
 * The heads list is not readable because core-api does not have it yet: a core-api older than
 * heads does not know the key (its values route leaves it out), or knows it before its 0134 seed
 * gives it a row (SETTING_MISSING). Anything else (core-api down, a malformed list) is not this.
 */
function headsListAbsent(error: unknown, key: string = HEAD_KEYS.heads): boolean {
  if (!(error instanceof AppError)) return false;
  if (error.code === 'SETTING_MISSING') return true;
  const missing = (error.details as { missing?: unknown } | undefined)?.missing;
  return error.code === 'SETTINGS_UNAVAILABLE' && Array.isArray(missing) && missing.includes(key);
}

/** How a value read in a scope is found among the rows read: `key#scope`, or the key alone. */
const refId = (ref: KeyRef): string => (ref.scope ? `${ref.key}#${ref.scope}` : ref.key);

/** The register keys a breakdown is checked against: its refs, and the ceiling it claims. */
const keysOf = (b: Breakdown): KeyRef[] => [
  ...(b.settingRefs ?? []).map((r) => ({ key: r.key, scope: r.scope })),
  ...(b.tdsExemptReason ? [{ key: SETTING_KEYS.tdsExemptionCeiling }] : []),
];

/**
 * configuration.md §6: each row the breakdown was priced with must be the row in force now, with
 * its value. A rate changed since the pricing (an auto-release priced at completion) is refused,
 * never posted: core-api prices it afresh.
 */
function assertRefsCurrent(b: Breakdown, rows: Rows): void {
  for (const ref of b.settingRefs ?? []) {
    const current = rows.get(refId(ref));
    if (current?.rowId === ref.rowId && JSON.stringify(current.value) === JSON.stringify(ref.value))
      continue;
    throw new AppError(
      'SETTING_REF_INVALID',
      422,
      `The breakdown was priced with ${ref.key} row ${ref.rowId ?? 'default'}, which is not the row in force now; price it again.`,
      { key: ref.key, rowId: ref.rowId, current: current?.rowId ?? null },
    );
  }
}

/**
 * Release is refused while anything about the hold's money is unsettled (ADR-0011); an earn too
 * (inspection-fees.md §4), which takes the hold out as a release does.
 */
export async function assertReleasable(
  tx: Db | Tx,
  hold: Hold,
  /**
   * A part release (money-edges.md M1): the caller's own dispute of this reference keeps the rest
   * held and does not stop the part; any other open dispute does.
   */
  part?: { disputeRef: string; openedBy: string },
): Promise<void> {
  // The rows are the truth: any party's open dispute freezes the hold (R1-52).
  const disputes = await openDisputes(tx, hold.id);
  const others = part
    ? disputes.filter((d) => d.disputeRef !== part.disputeRef || d.openedBy !== part.openedBy)
    : disputes;
  if ((!part && hold.disputed) || others.length > 0) {
    throw new AppError('HOLD_DISPUTED', 409, 'This hold is disputed and cannot be released.');
  }
  if (hold.status !== 'held') {
    throw new AppError('HOLD_INVALID_TRANSITION', 409, `A ${hold.status} hold cannot be released.`);
  }
  const [mismatch] = await tx
    .select({ id: reconciliationBreaks.id })
    .from(reconciliationBreaks)
    .where(
      and(
        eq(reconciliationBreaks.holdId, hold.id),
        eq(reconciliationBreaks.kind, 'AMOUNT_MISMATCH'),
        eq(reconciliationBreaks.status, 'open'),
      ),
    );
  if (mismatch) {
    throw new AppError(
      'AMOUNT_MISMATCH',
      409,
      'The captured amount differs from the order; Finance must explain it first.',
    );
  }
  // partial-payments.md D9: part of a split refund failed and its money is in the hold again,
  // owed to the customer, not to the payee, until Finance has settled the break.
  const [partFailed] = await tx
    .select({ id: reconciliationBreaks.id })
    .from(reconciliationBreaks)
    .where(
      and(
        eq(reconciliationBreaks.holdId, hold.id),
        eq(reconciliationBreaks.kind, 'REFUND_PART_FAILED'),
        eq(reconciliationBreaks.status, 'open'),
      ),
    );
  if (partFailed) {
    throw new AppError(
      'REFUND_IN_PROGRESS',
      409,
      'Part of a refund on this hold failed; Finance must settle it first.',
    );
  }
  // A refund that later fails would put money back into a hold that is already releasing.
  const [open] = await tx
    .select({ id: refunds.id })
    .from(refunds)
    .where(
      and(
        eq(refunds.holdId, hold.id),
        inArray(refunds.status, ['awaiting_approval', 'requested', 'instructed']),
      ),
    );
  if (open) {
    throw new AppError('REFUND_IN_PROGRESS', 409, 'A refund on this hold is not finished yet.');
  }
}

export function createReleaseService(deps: {
  db: Db;
  clock: Clock;
  providerName: string;
  payouts: PayoutService;
  invoices: InvoiceService;
  goods: GoodsInvoices;
  links: LinkService;
  /** The 194-O exemption ceiling and the breakdown's refs, from core-api's register (§6). */
  settings: SettingsReader;
  /**
   * Bank escrow (bank-escrow.md EB4): an escrow hold's payout is the bank's, under its name, and
   * {Brand}'s share of the release leaves the escrow account too.
   */
  escrow?:
    { name: string; shares: Pick<EscrowService, 'recordShare' | 'instructSharesOf'> } | undefined;
  /** Sellers' open ad invoices, recovered from their payouts (sponsored-placement.md §6, A9). */
  ads?: Pick<AdInvoices, 'recover'> | undefined;
  /** Refunds after payout the payee owes back (money-edges.md M2), recovered from its payouts. */
  setOffs?: Pick<SetOffService, 'recover'> | undefined;
}) {
  const { db, clock } = deps;

  /**
   * The rows a breakdown is checked against at `at`, by `refId`; none read when it names none.
   * The default scope's in one read (as before heads), each other scope's (a head's) in one more.
   */
  const rowsFor = async (b: Breakdown, at: Date): Promise<Rows> => {
    const refs = keysOf(b);
    const found = new Map<string, SettingValue>();
    for (const scope of [...new Set(refs.map((r) => r.scope))]) {
      const keys = refs.filter((r) => r.scope === scope).map((r) => r.key);
      const read = scope
        ? await deps.settings.rows(keys, at, scope)
        : await deps.settings.rows(keys, at);
      for (const [key, value] of read) found.set(refId({ key, scope }), value);
    }
    return found;
  };

  /**
   * A release naming a head Payments cannot post is held for Finance (adaptability.md §13): a
   * break on Finance's queue, once per hold while it is open; the release itself is refused. Under
   * the hold's lock, which finds the hold: none for a hold that does not exist or is not held, and
   * one however many attempts race (the lock, and 0030's partial unique index behind it). Opened
   * outside a run, it is announced by the next daily run (`ReconciliationBreakFoundV1` carries
   * the run), as every such break is; a later release of the hold closes it.
   */
  async function holdForFinance(holdId: string, b: Breakdown, error: AppError): Promise<void> {
    const head = (error.details as { head?: string } | undefined)?.head;
    const amount =
      b.withholdings?.find((w) => w.head === head)?.amountPaise ??
      b.labourLevies?.find((l) => l.head === head)?.amountPaise ??
      0n;
    await db.transaction(async (tx) => {
      const hold = await lockHold(tx, holdId);
      if (hold.status !== 'held') return;
      await tx
        .insert(reconciliationBreaks)
        .values({
          id: newId('rb'),
          runId: null,
          kind: 'WITHHOLDING_HEAD_UNKNOWN',
          amountPaise: amount,
          holdId,
          status: 'open',
          note: error.message.slice(0, 500),
          createdAt: clock.now(),
        })
        .onConflictDoNothing();
    });
  }

  /**
   * The heads in force at `at`. A breakdown sent before heads needs nothing from the list but its
   * own two: while core-api does not have the list yet (Payments deployed first), those two are
   * the heads in force for it, so no release or auto-release stops. One sent with heads fails
   * closed.
   */
  async function headsInForce(b: Breakdown, at: Date): Promise<Set<string>> {
    let listed: unknown;
    try {
      listed = (await deps.settings.rows([HEAD_KEYS.heads], at)).get(HEAD_KEYS.heads)?.value;
    } catch (error) {
      if (!b.withholdings && headsListAbsent(error)) return new Set(LEGACY_HEADS);
      throw error;
    }
    if (!Array.isArray(listed)) {
      throw new AppError('SETTINGS_UNAVAILABLE', 503, 'The withholding heads cannot be read.');
    }
    const inForce = new Set(listed.filter((c): c is string => typeof c === 'string'));
    // Today's two are always placeable: a breakdown sent before heads carries them by default.
    if (!b.withholdings) for (const code of LEGACY_HEADS) inForce.add(code);
    return inForce;
  }

  /**
   * The register's definitions of the heads a breakdown names, at `at` (adaptability.md §4.3):
   * each must be in force, and each besides today's two of a kind and to accounts this release
   * knows; else it is held for Finance. A head in force that applies to the release and is left
   * out is refused, so nothing is under-withheld. A breakdown sent before heads is today's two
   * from its old fields: it is refused only when another head in force applies to it.
   */
  async function headsFor(holdId: string, b: Breakdown, at: Date): Promise<Heads> {
    const sent = b.withholdings ?? withholdingsOf(b);
    try {
      const inForce = await headsInForce(b, at);
      const named = new Set(sent.map((w) => w.head));
      const heads = new Map<string, HeadDefinition>();
      for (const code of named) {
        if (!inForce.has(code)) throw headUnknown(code, 'it is not a head in force at the release');
        if (isLegacyHead(code)) continue;
        const exempt = sent.some((w) => w.head === code && w.exemptReason);
        const keys = [
          HEAD_KEYS.computation,
          HEAD_KEYS.exemption,
          HEAD_KEYS.appliesTo,
          HEAD_KEYS.ledgerAccounts,
          ...(exempt ? [HEAD_KEYS.exemptionCeiling] : []),
        ];
        const values = await deps.settings.rows(keys, at, `head:${code}`);
        const definition = definitionOf(
          code,
          new Map([...values].map(([key, value]): [string, unknown] => [key, value.value])),
        );
        if ('held' in definition) throw headUnknown(code, definition.held);
        heads.set(code, definition);
      }
      for (const code of inForce) {
        if (named.has(code)) continue;
        const classes = isLegacyHead(code)
          ? LEGACY_APPLIES_TO[code]
          : (await deps.settings.rows([HEAD_KEYS.appliesTo], at, `head:${code}`)).get(
              HEAD_KEYS.appliesTo,
            )?.value;
        if (appliesTo(b, classes)) {
          throw new AppError(
            'WITHHOLDING_HEAD_MISSING',
            422,
            `Withholding head ${code} is in force and applies to this release; price it again.`,
            { head: code },
          );
        }
      }
      return heads;
    } catch (error) {
      if (error instanceof AppError && error.code === 'WITHHOLDING_HEAD_UNKNOWN') {
        await holdForFinance(holdId, b, error);
      }
      throw error;
    }
  }

  /**
   * TC-07: the labour levies on at `at`, as the register defines them (adaptability.md §4.3.1). A
   * core-api that does not have the list yet means none for a breakdown that carries none; a
   * breakdown that carries one fails closed. A levy that is on but cannot be placed (borne by the
   * customer, or unreadable) is held for Finance, never posted.
   */
  async function leviesFor(
    holdId: string,
    b: Breakdown,
    at: Date,
  ): Promise<LabourLevyDefinition[]> {
    const carries = Boolean(b.labourLevies?.length || b.labourLevyScope);
    let listed: unknown;
    try {
      listed = (await deps.settings.rows([LABOUR_LEVY_KEYS.heads], at)).get(
        LABOUR_LEVY_KEYS.heads,
      )?.value;
    } catch (error) {
      if (!carries && headsListAbsent(error, LABOUR_LEVY_KEYS.heads)) return [];
      throw error;
    }
    if (!Array.isArray(listed)) {
      throw new AppError('SETTINGS_UNAVAILABLE', 503, 'The labour levies cannot be read.');
    }
    const on: LabourLevyDefinition[] = [];
    try {
      for (const code of new Set(listed.filter((c): c is string => typeof c === 'string'))) {
        const values = await deps.settings.rows(LEVY_DEFINITION_KEYS, at, `head:${code}`);
        const definition = levyDefinitionOf(
          code,
          new Map([...values].map(([key, value]): [string, unknown] => [key, value.value])),
        );
        if (definition === null) continue;
        if ('held' in definition) throw headUnknown(code, definition.held);
        on.push(definition);
      }
    } catch (error) {
      if (error instanceof AppError && error.code === 'WITHHOLDING_HEAD_UNKNOWN') {
        await holdForFinance(holdId, b, error);
      }
      throw error;
    }
    return on;
  }

  /** Everything a release reads from core-api, before its transaction (fail closed if not). */
  async function prefetch(holdId: string, b: Breakdown): Promise<Prefetched> {
    const at = clock.now();
    // The supply's state picks the platform's issuing registration (cities.md C5).
    const [rows, invoices, heads, levies] = await Promise.all([
      rowsFor(b, at),
      deps.invoices.settingsAt(at, b.customerStateCode),
      headsFor(holdId, b, at),
      leviesFor(holdId, b, at),
    ]);
    return { rows, invoices, heads, levies };
  }

  /**
   * The money goes only to the payee the hold is for, where that is known: a link's vendor (I6),
   * or the payee its auto-release was scheduled for. Neither a release nor a reschedule can
   * point the hold at someone else (R1-52).
   */
  async function assertPayee(tx: Db | Tx, hold: Hold, b: Breakdown): Promise<void> {
    // An inspection fee is {Brand}'s own supply: earned with its invoice (holds/earn.ts), never
    // released or scheduled to a payee (inspection-fees.md §4).
    if (hold.purpose === 'inspection') {
      throw new AppError(
        'HOLD_PURPOSE_INVALID',
        422,
        'An inspection hold is earned, never released to a payee.',
      );
    }
    if (hold.purpose === 'payment_link') {
      const linkPayee = await deps.links.payeeForHold(tx, hold.id);
      if (linkPayee !== b.payeeRef) {
        throw new AppError('LINK_PAYEE_MISMATCH', 422, 'This hold belongs to another payee.');
      }
    }
    const scheduled = hold.scheduledBreakdown?.payeeRef;
    if (scheduled && scheduled !== b.payeeRef) {
      throw new AppError('PAYEE_MISMATCH', 422, 'This hold is to be paid to another payee.', {
        line: 'payeeRef',
      });
    }
  }

  /**
   * What the breakdown is checked against, and the payee's open sub-merchant: activated and not
   * outdated (SVC-17), at the aggregator instance the hold's money was taken on (adaptability.md
   * §8), where its payout is made. With `lock`, the payee's year totals are locked.
   */
  async function contextFor(
    tx: Db | Tx,
    hold: Hold,
    b: Breakdown,
    lock: boolean,
    rows: Rows,
    heads: Heads,
    levies: readonly LabourLevyDefinition[],
  ): Promise<BreakdownContext & { subMerchantId: string }> {
    const instance = await instanceOfHold(tx, hold.id);
    const [payee] = await tx
      .select()
      .from(subMerchants)
      .where(openSubMerchantOn(b.payeeRef, instance));
    assertPayable(payee);
    if (payee.partyKind !== b.payeeKind) {
      throw new AppError('BREAKDOWN_INVALID_LINE', 422, `The payee is a ${payee.partyKind}.`, {
        line: 'payeeKind',
      });
    }
    const key = { partyRef: b.payeeRef, financialYear: financialYearOf(clock.now()) };
    const where = and(
      eq(partyFyTotals.partyRef, key.partyRef),
      eq(partyFyTotals.financialYear, key.financialYear),
    );
    if (lock) {
      // The 194-O ceiling check must see every earlier release this year.
      await tx
        .insert(partyFyTotals)
        .values({ ...key, grossPaise: 0n, tdsPaise: 0n, tcsPaise: 0n, updatedAt: clock.now() })
        .onConflictDoNothing();
    }
    const query = tx.select().from(partyFyTotals).where(where);
    const [totals] = lock ? await query.for('update') : await query;
    // Read only when the breakdown claims the 194-O exemption; unreadable refuses (fail closed).
    const ceiling = b.tdsExemptReason ? paiseOf(rows, SETTING_KEYS.tdsExemptionCeiling) : undefined;
    return {
      customerRef: hold.customerRef,
      tdsExemptionCeilingPaise: ceiling,
      // M1: less what part releases already took.
      releasablePaise: remainingOf(hold),
      payeeClassification: payee.gstClassification,
      payeeGrossThisYearPaise: totals?.grossPaise ?? 0n,
      payeeGstin: payee.gstin,
      subMerchantId: payee.id,
      heads,
      purpose: hold.purpose,
      labourLevies: levies,
    };
  }

  /** A hold releases once; the same breakdown again replays, a different one is refused. */
  async function existing(holdId: string, hash: string): Promise<ReleaseResult | null> {
    const [row] = await db
      .select({ hash: releaseBreakdowns.linesHash })
      .from(releaseBreakdowns)
      .where(and(eq(releaseBreakdowns.holdId, holdId), isNull(releaseBreakdowns.part)));
    if (!row) return null;
    if (row.hash !== hash) {
      throw new AppError(
        'ALREADY_RELEASED',
        409,
        'This hold was already released with a different breakdown.',
      );
    }
    const [hold] = await db.select().from(holds).where(eq(holds.id, holdId));
    return { hold: hold as Hold, payouts: await deps.payouts.listForHold(holdId) };
  }

  /** The payee's financial-year totals, and by head (adaptability.md §4.3), with a release. */
  async function addToYear(
    tx: Tx,
    b: Breakdown,
    checked: ReturnType<typeof checkBreakdown>,
    now: Date,
  ): Promise<void> {
    await tx
      .update(partyFyTotals)
      .set({
        grossPaise: sql`${partyFyTotals.grossPaise} + ${b.supplyPaise}`,
        tdsPaise: sql`${partyFyTotals.tdsPaise} + ${b.tdsPaise}`,
        tcsPaise: sql`${partyFyTotals.tcsPaise} + ${checked.tcsPaise}`,
        updatedAt: now,
      })
      .where(
        and(
          eq(partyFyTotals.partyRef, b.payeeRef),
          eq(partyFyTotals.financialYear, financialYearOf(now)),
        ),
      );
    // The same year by head (adaptability.md §4.3): today's two equal the columns above.
    for (const w of checked.withholdings) {
      await tx
        .insert(withholdingTotals)
        .values({
          payeeRef: b.payeeRef,
          financialYear: financialYearOf(now),
          head: w.head,
          grossPaise: b.supplyPaise,
          basePaise: w.basePaise,
          withheldPaise: w.amountPaise,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            withholdingTotals.payeeRef,
            withholdingTotals.financialYear,
            withholdingTotals.head,
          ],
          set: {
            grossPaise: sql`${withholdingTotals.grossPaise} + ${b.supplyPaise}`,
            basePaise: sql`${withholdingTotals.basePaise} + ${w.basePaise}`,
            withheldPaise: sql`${withholdingTotals.withheldPaise} + ${w.amountPaise}`,
            updatedAt: now,
          },
        });
    }
  }

  /** M1: what the hold's part releases supplied so far, for the goods invoice's check (C7). */
  async function partsSupplied(tx: Db | Tx, holdId: string): Promise<SuppliedSoFar> {
    const rows = await tx
      .select({ lines: releaseBreakdowns.lines })
      .from(releaseBreakdowns)
      .where(and(eq(releaseBreakdowns.holdId, holdId), isNotNull(releaseBreakdowns.part)));
    return suppliedOf(rows.map((r) => breakdownFromWire(r.lines)));
  }

  /** M2: the payee's open set-offs out of a release's payout; never from an escrow hold's money. */
  async function recoverSetOffs(
    tx: Tx,
    hold: Hold,
    b: Breakdown,
    releaseId: string,
    availablePaise: bigint,
    actor: Actor,
  ): Promise<bigint> {
    if (!deps.setOffs || hold.custody !== 'pa') return 0n;
    return deps.setOffs.recover(tx, {
      holdId: hold.id,
      releaseId,
      payeeRef: b.payeeRef,
      availablePaise,
      actor,
    });
  }

  /**
   * supplier-credit.md D1, SC1: the release of an order on the supplier's credit. No money is in
   * the hold, so nothing is posted or paid out and no withholding total moves (Q3 is the CA's);
   * the breakdown is kept as sent, for the fee's billing later, and the hold is released
   * at once. {Brand}'s fee on the order is billed to the supplier separately (Q2, left).
   */
  async function postCreditRelease(tx: Tx, hold: Hold, b: Breakdown, hash: string, actor: Actor) {
    const now = clock.now();
    await tx.insert(releaseBreakdowns).values({
      id: newId('rbd'),
      holdId: hold.id,
      payeeRef: b.payeeRef,
      subMerchantId: NO_MONEY_MOVED,
      lines: breakdownToWire(b),
      linesHash: hash,
      entryId: NO_MONEY_MOVED,
      submittedBy: actor.ref,
      createdAt: now,
    });
    const releasing = await updateHold(tx, hold, { status: 'releasing' }, clock);
    const released = await updateHold(
      tx,
      releasing,
      { status: 'released', releasedAt: now },
      clock,
    );
    await enqueueEvent(
      tx,
      HoldReleasedV1,
      {
        data: {
          holdId: hold.id,
          customerRef: hold.customerRef,
          purpose: hold.purpose,
          purposeRef: hold.purposeRef,
          payeeRef: b.payeeRef,
          releasedPaise: (hold.amountPaise - hold.refundedPaise).toString(),
          payoutIds: [],
        },
        producer: 'payments',
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );
    await audit(
      tx,
      actor,
      'hold.released',
      { type: 'hold', id: hold.id },
      { payeeRef: b.payeeRef, payoutIds: [], custody: 'supplier_credit' },
      clock,
    );
    return { hold: released, payouts: [] as Payout[] };
  }

  async function postRelease(
    tx: Tx,
    holdId: string,
    b: Breakdown,
    hash: string,
    actor: Actor,
    pre: Prefetched,
  ) {
    const hold = await lockHold(tx, holdId);
    await assertReleasable(tx, hold);
    await assertPayee(tx, hold, b);
    assertRefsCurrent(b, pre.rows);
    if (hold.custody === 'supplier_credit') return postCreditRelease(tx, hold, b, hash, actor);
    const ctx = await contextFor(tx, hold, b, true, pre.rows, pre.heads, pre.levies);
    const checked = checkBreakdown(b, ctx);
    // C7: an order invoiced at dispatch releases what its invoice still stands for, less what its
    // part releases supplied (M1).
    checkAgainstGoods(
      b,
      await deps.goods.standing(holdId, tx),
      ctx.payeeGstin,
      await partsSupplied(tx, holdId),
    );
    const entry = await postEntry(
      tx,
      releaseEntry(
        { holdId, lines: checked.lines, unregistered: b.gstClassification === 'unregistered' },
        actor.ref,
        actor.requestId,
      ),
      clock,
    );
    const now = clock.now();
    const releaseId = newId('rbd');
    await tx.insert(releaseBreakdowns).values({
      id: releaseId,
      holdId,
      payeeRef: b.payeeRef,
      subMerchantId: ctx.subMerchantId,
      lines: breakdownToWire(b),
      linesHash: hash,
      entryId: entry.id,
      submittedBy: actor.ref,
      createdAt: now,
    });
    // {Brand}'s invoices for this release, numbered in this transaction (invoices-and-tax.md §4).
    await deps.invoices.issueForRelease(tx, {
      holdId,
      entryId: entry.id,
      customerRef: hold.customerRef,
      breakdown: b,
      payeeGstin: ctx.payeeGstin ?? null,
      settings: pre.invoices,
    });
    await addToYear(tx, b, checked, now);

    // A head once held for Finance on this hold: the hold is released now, so the break closes.
    const closed = await tx
      .update(reconciliationBreaks)
      .set({
        status: 'explained',
        note: sql`coalesce(${reconciliationBreaks.note}, '') || ${` Closed: the hold was released (entry ${entry.id}).`}`,
        resolvedBy: actor.ref,
        resolvedAt: now,
      })
      .where(
        and(
          eq(reconciliationBreaks.holdId, holdId),
          eq(reconciliationBreaks.kind, 'WITHHOLDING_HEAD_UNKNOWN'),
          eq(reconciliationBreaks.status, 'open'),
        ),
      )
      .returning({ id: reconciliationBreaks.id });

    // A9: a seller's open ad invoices come out of what it is paid here, oldest first; never out
    // of an escrow hold, whose money is the project's (D-R3-05-7).
    const recovered =
      b.payeeKind === 'seller' && hold.custody !== 'escrow_bank' && deps.ads
        ? await deps.ads.recover(tx, {
            holdId,
            payeeRef: b.payeeRef,
            availablePaise: checked.vendorPayablePaise,
            actor,
          })
        : 0n;
    // M2: then its refunds owed back after earlier payouts, from what is left of this one.
    const setOff = await recoverSetOffs(
      tx,
      hold,
      b,
      releaseId,
      checked.vendorPayablePaise - recovered,
      actor,
    );
    const payable = checked.vendorPayablePaise - recovered - setOff;
    const created: Payout[] = [];
    if (payable > 0n) {
      // The aggregator the money was taken on (its intent's, §8) makes the transfer.
      const [source] = await tx
        .select({ provider: paymentIntents.provider })
        .from(paymentIntents)
        .where(eq(paymentIntents.id, hold.paymentIntentId));
      const [payout] = await tx
        .insert(payouts)
        .values({
          id: newId('pay'),
          payeeRef: b.payeeRef,
          payeeKind: b.payeeKind,
          holdId,
          amountPaise: payable,
          status: 'pending',
          provider:
            hold.custody === 'escrow_bank'
              ? (deps.escrow?.name ?? 'escrow_bank')
              : (source?.provider ?? deps.providerName),
          idempotencyKey: `payout:${holdId}`,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      created.push(payout as Payout);
    }
    // EB4: what of an escrow hold is not the payee's is {Brand}'s, paid out to its own bank.
    if (hold.custody === 'escrow_bank') {
      const share = remainingOf(hold) - checked.vendorPayablePaise;
      if (!deps.escrow) throw new AppError('ESCROW_BANK_NOT_CONFIGURED', 422, 'No escrow bank.');
      await deps.escrow.shares.recordShare(tx, hold, share, actor);
    }
    let updated = await updateHold(tx, hold, { status: 'releasing' }, clock);
    // Nothing to pay out (deductions took it all): the release is complete at once.
    if (created.length === 0) {
      updated = await updateHold(tx, updated, { status: 'released', releasedAt: now }, clock);
    }
    await enqueueEvent(
      tx,
      HoldReleasedV1,
      {
        data: {
          holdId,
          customerRef: hold.customerRef,
          purpose: hold.purpose,
          purposeRef: hold.purposeRef,
          payeeRef: b.payeeRef,
          releasedPaise: remainingOf(hold).toString(),
          payoutIds: created.map((p) => p.id),
        },
        producer: 'payments',
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );
    await audit(
      tx,
      actor,
      'hold.released',
      { type: 'hold', id: holdId },
      {
        entryId: entry.id,
        payeeRef: b.payeeRef,
        payoutIds: created.map((p) => p.id),
        ...(closed.length > 0 ? { closedBreakIds: closed.map((c) => c.id) } : {}),
      },
      clock,
    );
    return { hold: updated, payouts: created };
  }

  /**
   * M1 (money-edges.md, FG-12): the accepted part of an order released while the rest stays held
   * under the caller's own dispute. Posts F2 for the part, issues its commission invoice, adds to
   * the payee's year, takes its set-offs and makes its payout, all in one transaction; the hold
   * stays `held` with less left in it. Only an order's hold paid at the aggregator, without a
   * promotion's contribution (whose share would have to be split), and only a part: something
   * stays held.
   */
  async function postPart(
    tx: Tx,
    holdId: string,
    b: Breakdown,
    request: { disputeRef: string; key: string; hash: string },
    actor: Actor,
    pre: Prefetched,
  ): Promise<PartReleaseResult> {
    const { disputeRef } = request;
    const hold = await lockHold(tx, holdId);
    await assertReleasable(tx, hold, { disputeRef, openedBy: actor.ref });
    if (hold.purpose !== 'order' || hold.custody !== 'pa' || hold.contributionPaise > 0n) {
      throw new AppError(
        'PART_RELEASE_UNSUPPORTED',
        409,
        'Only an order paid at the aggregator, without a promotion, is released in parts.',
      );
    }
    await assertPayee(tx, hold, b);
    assertRefsCurrent(b, pre.rows);
    const partPaise = totalOf(b);
    assertPartFits(hold, partPaise);
    const ctx = await contextFor(tx, hold, b, true, pre.rows, pre.heads, pre.levies);
    const checked = checkBreakdown(b, { ...ctx, releasablePaise: partPaise });
    checkAgainstGoods(
      b,
      await deps.goods.standing(holdId, tx),
      ctx.payeeGstin,
      await partsSupplied(tx, holdId),
      'atMost',
    );
    const [counted] = await tx
      .select({ parts: sql<number>`count(*)::int` })
      .from(releaseBreakdowns)
      .where(and(eq(releaseBreakdowns.holdId, holdId), isNotNull(releaseBreakdowns.part)));
    const part = (counted?.parts ?? 0) + 1;
    const entry = await postEntry(
      tx,
      {
        ...releaseEntry(
          { holdId, lines: checked.lines, unregistered: b.gstClassification === 'unregistered' },
          actor.ref,
          actor.requestId,
        ),
        idempotencyKey: `release:${holdId}:part-${part}`,
        kind: 'release_part',
        description: 'Accepted part of the hold released to the payee; the rest stays held',
      },
      clock,
    );
    const now = clock.now();
    const releaseId = newId('rbd');
    await tx.insert(releaseBreakdowns).values({
      id: releaseId,
      holdId,
      part,
      requestKey: request.key,
      requestHash: request.hash,
      payeeRef: b.payeeRef,
      subMerchantId: ctx.subMerchantId,
      lines: breakdownToWire(b),
      linesHash: hashOf(linesWire(b)),
      entryId: entry.id,
      submittedBy: actor.ref,
      createdAt: now,
    });
    await deps.invoices.issueForRelease(tx, {
      holdId,
      entryId: entry.id,
      customerRef: hold.customerRef,
      breakdown: b,
      payeeGstin: ctx.payeeGstin ?? null,
      settings: pre.invoices,
    });
    await addToYear(tx, b, checked, now);
    // M2: refunds the payee owes back come out of this payout too (ad invoices wait for the rest).
    const setOff = await recoverSetOffs(tx, hold, b, releaseId, checked.vendorPayablePaise, actor);
    const payable = checked.vendorPayablePaise - setOff;
    const created: Payout[] = [];
    if (payable > 0n) {
      const [source] = await tx
        .select({ provider: paymentIntents.provider })
        .from(paymentIntents)
        .where(eq(paymentIntents.id, hold.paymentIntentId));
      const [payout] = await tx
        .insert(payouts)
        .values({
          id: newId('pay'),
          payeeRef: b.payeeRef,
          payeeKind: b.payeeKind,
          holdId,
          amountPaise: payable,
          status: 'pending',
          provider: source?.provider ?? deps.providerName,
          idempotencyKey: `payout:${holdId}:part-${part}`,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      created.push(payout as Payout);
    }
    // The schedule priced the whole hold; it no longer matches, so the owner prices the rest.
    const updated = await updateHold(
      tx,
      hold,
      {
        releasedInPartsPaise: hold.releasedInPartsPaise + partPaise,
        autoReleaseAt: null,
        scheduledBreakdown: null,
        autoReleaseError: null,
      },
      clock,
    );
    await audit(
      tx,
      actor,
      'hold.part_released',
      { type: 'hold', id: holdId },
      {
        part,
        entryId: entry.id,
        payeeRef: b.payeeRef,
        releasedPaise: partPaise.toString(),
        disputeRef,
        payoutIds: created.map((p) => p.id),
        ...(setOff > 0n ? { setOffPaise: setOff.toString() } : {}),
      },
      clock,
    );
    return { hold: updated, payouts: created, part, releasedPaise: partPaise };
  }

  /** A part release made under this key, replayed; another request under it is refused. */
  async function existingPart(key: string, hash: string): Promise<PartReleaseResult | null> {
    const [row] = await db
      .select()
      .from(releaseBreakdowns)
      .where(eq(releaseBreakdowns.requestKey, key));
    if (!row) return null;
    if (row.requestHash !== hash) throw idempotencyMismatch();
    const [hold] = await db.select().from(holds).where(eq(holds.id, row.holdId));
    const [payout] = await db
      .select()
      .from(payouts)
      .where(eq(payouts.idempotencyKey, `payout:${row.holdId}:part-${row.part}`));
    return {
      hold: hold as Hold,
      payouts: payout ? [payout as Payout] : [],
      part: row.part!,
      releasedPaise: totalOf(breakdownFromWire(row.lines)),
    };
  }

  /** Instructing calls the aggregator after the commit; a failure leaves the payout pending. */
  async function instructAll(result: ReleaseResult): Promise<ReleaseResult> {
    const instructed: Payout[] = [];
    for (const payout of result.payouts) instructed.push(await deps.payouts.instruct(payout.id));
    if (result.hold.custody === 'escrow_bank') {
      await deps.escrow?.shares.instructSharesOf(result.hold.id);
    }
    return { hold: result.hold, payouts: instructed };
  }

  /**
   * The auto-release of one hold, decided under its lock (SVC-23): the breakdown is the one stored
   * when the lock is taken, so a reschedule since the job's query wins. Null when no longer due.
   */
  async function releaseScheduled(holdId: string): Promise<ReleaseResult | null> {
    // The register is read for the breakdown stored now, before the lock is taken.
    const [read] = await db
      .select({ wire: holds.scheduledBreakdown })
      .from(holds)
      .where(eq(holds.id, holdId));
    if (!read?.wire) return null;
    const pre = await prefetch(holdId, breakdownFromWire(read.wire));
    const result = await db.transaction(async (tx) => {
      const hold = await lockHold(tx, holdId);
      const due =
        hold.status === 'held' &&
        hold.autoReleaseAt !== null &&
        hold.autoReleaseAt <= clock.now() &&
        hold.autoReleaseError === null;
      if (!due || !hold.scheduledBreakdown) return null;
      const b = breakdownFromWire(hold.scheduledBreakdown);
      // Rescheduled since with keys or heads not read: the next run reads them.
      if (keysOf(b).some((ref) => !pre.rows.has(refId(ref)))) return null;
      if (newHeadsOf(b).some((head) => !pre.heads?.has(head))) return null;
      return postRelease(tx, holdId, b, hashOf(linesWire(b)), SYSTEM, pre);
    });
    return result && instructAll(result);
  }

  const service = {
    async release(holdId: string, b: Breakdown, actor: Actor): Promise<ReleaseResult> {
      const hash = hashOf(linesWire(b));
      const replay = await existing(holdId, hash);
      if (replay) return replay;
      const pre = await prefetch(holdId, b);
      let result: ReleaseResult;
      try {
        result = await db.transaction((tx) => postRelease(tx, holdId, b, hash, actor, pre));
      } catch (error) {
        // A concurrent identical release wins the lock first; this one then replays it.
        const lost = error instanceof AppError && error.code === 'HOLD_INVALID_TRANSITION';
        if (!isUniqueViolation(error) && !lost) throw error;
        const winner = await existing(holdId, hash);
        if (!winner) throw error;
        return winner;
      }
      return instructAll(result);
    },

    /**
     * M1: releases the accepted part of an order's hold now, by the caller's Idempotency-Key; the
     * rest stays held under the caller's own dispute `disputeRef`.
     */
    async releasePart(
      holdId: string,
      b: Breakdown,
      disputeRef: string,
      actor: Actor,
      idempotencyKey: string,
    ): Promise<PartReleaseResult> {
      const key = scopedKey(actor, idempotencyKey);
      const hash = hashOf([holdId, disputeRef, linesWire(b)]);
      const replay = await existingPart(key, hash);
      if (replay) return replay;
      const pre = await prefetch(holdId, b);
      let result: PartReleaseResult;
      try {
        result = await db.transaction((tx) =>
          postPart(tx, holdId, b, { disputeRef, key, hash }, actor, pre),
        );
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = await existingPart(key, hash);
        if (!winner) throw error;
        return winner;
      }
      const instructed: Payout[] = [];
      for (const payout of result.payouts) instructed.push(await deps.payouts.instruct(payout.id));
      return { ...result, payouts: instructed };
    },

    /** M1: a hold's part releases, oldest first, as their breakdowns were sent. */
    async partsOf(holdId: string) {
      const rows = await db
        .select()
        .from(releaseBreakdowns)
        .where(and(eq(releaseBreakdowns.holdId, holdId), isNotNull(releaseBreakdowns.part)))
        .orderBy(asc(releaseBreakdowns.part));
      return rows.map((r) => {
        const b = breakdownFromWire(r.lines);
        return {
          part: r.part!,
          releasedAt: r.createdAt,
          releasedPaise: totalOf(b),
          supplyPaise: b.supplyPaise,
          payeeRef: r.payeeRef,
        };
      });
    },

    /** Projects marks the work complete: release at `autoReleaseAt` unless a dispute comes first. */
    async schedule(holdId: string, autoReleaseAt: Date, b: Breakdown, actor: Actor): Promise<Hold> {
      const [rows, heads, levies] = await Promise.all([
        rowsFor(b, clock.now()),
        headsFor(holdId, b, clock.now()),
        leviesFor(holdId, b, clock.now()),
      ]);
      return db.transaction(async (tx) => {
        const hold = await lockHold(tx, holdId);
        await assertReleasable(tx, hold);
        await assertPayee(tx, hold, b);
        // Checked now so the caller hears about a bad breakdown today, not in seven days.
        assertRefsCurrent(b, rows);
        // supplier-credit.md D1: nothing is paid out of a credit hold, so no payee account is needed.
        if (hold.custody !== 'supplier_credit') {
          const ctx = await contextFor(tx, hold, b, false, rows, heads, levies);
          checkBreakdown(b, ctx);
          checkAgainstGoods(
            b,
            await deps.goods.standing(holdId, tx),
            ctx.payeeGstin,
            await partsSupplied(tx, holdId),
          );
        }
        const updated = await updateHold(
          tx,
          hold,
          { autoReleaseAt, scheduledBreakdown: breakdownToWire(b), autoReleaseError: null },
          clock,
        );
        await audit(
          tx,
          actor,
          'hold.auto_release_scheduled',
          { type: 'hold', id: holdId },
          { autoReleaseAt: autoReleaseAt.toISOString(), payeeRef: b.payeeRef },
          clock,
        );
        return updated;
      });
    },

    /**
     * The auto-release job: releases due, undisputed holds; returns how many it released. Holds
     * whose payee waits for a new account (SVC-17) wait too, without taking the batch.
     */
    async releaseDue(): Promise<number> {
      const due = await db
        .select({ id: holds.id })
        .from(holds)
        .where(
          and(
            eq(holds.status, 'held'),
            eq(holds.disputed, false),
            notExists(
              db
                .select({ id: holdDisputes.id })
                .from(holdDisputes)
                .where(and(eq(holdDisputes.holdId, holds.id), isNull(holdDisputes.clearedAt))),
            ),
            notExists(
              db
                .select({ id: subMerchants.id })
                .from(subMerchants)
                .where(
                  and(
                    eq(subMerchants.partyRef, sql`${holds.scheduledBreakdown}->>'payeeRef'`),
                    isNull(subMerchants.closedAt),
                    isNotNull(subMerchants.outdatedAt),
                  ),
                ),
            ),
            lte(holds.autoReleaseAt, clock.now()),
            isNotNull(holds.scheduledBreakdown),
            isNull(holds.autoReleaseError),
          ),
        )
        .orderBy(asc(holds.autoReleaseAt))
        .limit(AUTO_RELEASE_BATCH);
      let released = 0;
      for (const { id } of due) {
        try {
          // The breakdown and the disputes are read again under the row lock: a dispute wins.
          if (await releaseScheduled(id)) released += 1;
        } catch (error) {
          const code = error instanceof AppError ? error.code : 'INTERNAL';
          if (TRANSIENT.has(code)) continue;
          const message = error instanceof Error ? error.message : String(error);
          // Parked until Projects reschedules with a corrected breakdown.
          await db
            .update(holds)
            .set({ autoReleaseError: `${code}: ${message}`.slice(0, 500), updatedAt: clock.now() })
            .where(eq(holds.id, id));
        }
      }
      return released;
    },

    async taxSummary(partyRef: string, financialYear: string): Promise<TaxSummary> {
      const [row] = await db
        .select()
        .from(partyFyTotals)
        .where(
          and(eq(partyFyTotals.partyRef, partyRef), eq(partyFyTotals.financialYear, financialYear)),
        );
      return (
        row ?? {
          partyRef,
          financialYear,
          grossPaise: 0n,
          tdsPaise: 0n,
          tcsPaise: 0n,
          updatedAt: clock.now(),
        }
      );
    },

    /** The payee's year by withholding head (adaptability.md §4.3), by head code. */
    async withholdingTotals(partyRef: string, financialYear: string) {
      return db
        .select()
        .from(withholdingTotals)
        .where(
          and(
            eq(withholdingTotals.payeeRef, partyRef),
            eq(withholdingTotals.financialYear, financialYear),
          ),
        )
        .orderBy(asc(withholdingTotals.head));
    },

    currentFinancialYear: () => financialYearOf(clock.now()),

    /**
     * The breakdown a hold was released with, as Pricing sent it, and when: a seller's statement
     * shows what it was paid even though the hold, now empty, could not be priced again (C6).
     */
    async breakdownOf(holdId: string): Promise<{ lines: BreakdownWire; releasedAt: Date }> {
      const [row] = await db
        .select({ lines: releaseBreakdowns.lines, createdAt: releaseBreakdowns.createdAt })
        .from(releaseBreakdowns)
        .where(and(eq(releaseBreakdowns.holdId, holdId), isNull(releaseBreakdowns.part)));
      if (!row) throw new AppError('RELEASE_NOT_FOUND', 404, 'This hold has not been released.');
      return { lines: row.lines, releasedAt: row.createdAt };
    },
  };
  return service;
}

export type ReleaseService = ReturnType<typeof createReleaseService>;
