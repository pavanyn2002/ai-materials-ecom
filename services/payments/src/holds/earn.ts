// Earning an inspection fee (docs/design/inspection-fees.md §1 IF2, IF3, §4; TF-13). Until the
// inspection is done the fee is the customer's, held in escrow (a hold, purpose `inspection`);
// once it is, core-api asks Payments to earn the hold: in one transaction the hold is released
// to {Brand} (F-earn, no payout), {Brand}'s own invoice of kind `platform_service` is issued to
// the customer, and `payments.hold.released.v1` is published. Once per hold; once per key.
import { HoldReleasedV1 } from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, eq } from 'drizzle-orm';
import { holds, invoices } from '../db/schema';
import { einvoiceStatusFor } from '../einvoice/applicability';
import {
  nextNumber,
  splitGst,
  type Invoice,
  type InvoiceService,
  type ReleaseInvoiceSettings,
} from '../invoices/invoices';
import { postEntry } from '../ledger/journal';
import { taxAt } from '../billing/rules';
import { assertReleasable } from '../releases/releases';
import { earnEntry } from './flows';
import {
  audit,
  hashOf,
  idempotencyMismatch,
  isUniqueViolation,
  lockHold,
  scopedKey,
  updateHold,
  type Actor,
  type Hold,
} from './shared';

/** What core-api pinned on the fee (IF1, IF2): its taxable value and GST add up to the hold. */
export interface EarnInput {
  /** The invoice's line text (≤ 200), e.g. "Site inspection and report". */
  description: string;
  /** SAC of the service, 4 to 8 digits (`projects.inspections.fee_sac`, CA to confirm). */
  sacCode: string;
  taxablePaise: bigint;
  gstPaise: bigint;
  /** The GST rate the fee was split at, in basis points (0 to 10,000). */
  gstRateBps: number;
  /** The customer's state, two digits: the place of supply of a consumer's service. */
  customerStateCode: string;
}

export interface EarnResult {
  hold: Hold;
  invoice: Invoice;
}

/** The payee the release event names for an earned hold: {Brand} itself, never a party. */
export const PLATFORM_PAYEE = 'platform';

/**
 * The invoices of `platform_service` are numbered in {Brand}'s platform-fee series (its prefix
 * and layout, `invoice.series.platform_fee.prefix`), one consecutive series with them (Rule 46), as
 * ad invoices are: no new series setting is needed in core-api's register.
 */
const SERIES_KIND = 'platform_fee';

const SAC = /^\d{4,8}$/;
const STATE = /^\d{2}$/;
const MAX_RATE_BPS = 10_000;
/** `inclusiveSplit` rounds the taxable value; the GST it leaves is within a paisa of the rate's. */
const ROUNDING_PAISE = 1n;

const invalid = (message: string, field: string) =>
  new AppError('EARN_INVALID', 422, message, { field });

/** IF2: the amounts are a GST-inclusive fee split at its rate; the rest is the invoice's text. */
export function checkEarn(input: EarnInput): void {
  const description = input.description.trim();
  if (description.length < 3 || description.length > 200) {
    throw invalid('The description is 3 to 200 characters.', 'description');
  }
  if (!SAC.test(input.sacCode)) throw invalid('The SAC is 4 to 8 digits.', 'sacCode');
  if (!STATE.test(input.customerStateCode)) {
    throw invalid('The state code is two digits.', 'customerStateCode');
  }
  if (input.taxablePaise <= 0n) throw invalid('The taxable value is above zero.', 'taxablePaise');
  if (
    !Number.isInteger(input.gstRateBps) ||
    input.gstRateBps < 0 ||
    input.gstRateBps > MAX_RATE_BPS
  ) {
    throw invalid('The GST rate is 0 to 10,000 basis points.', 'gstRateBps');
  }
  const expected = taxAt(input.taxablePaise, input.gstRateBps);
  const off = input.gstPaise - expected;
  if (input.gstPaise < 0n || off > ROUNDING_PAISE || off < -ROUNDING_PAISE) {
    throw invalid(
      `The GST is not the taxable value at ${input.gstRateBps} basis points (${expected} paise).`,
      'gstPaise',
    );
  }
}

/**
 * Only an undisputed, held `inspection` hold with nothing unsettled (a release's checks), held at
 * the aggregator, without {Brand}'s money in it, whose amount less refunds is exactly the fee.
 */
async function assertEarnable(tx: Tx, hold: Hold, input: EarnInput): Promise<void> {
  if (hold.purpose !== 'inspection') {
    throw new AppError('HOLD_PURPOSE_INVALID', 422, 'Only an inspection hold is earned.');
  }
  if (hold.status === 'released') {
    const [earned] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.holdId, hold.id), eq(invoices.kind, 'platform_service')));
    if (earned) throw new AppError('HOLD_ALREADY_EARNED', 409, 'This hold was earned already.');
  }
  await assertReleasable(tx, hold);
  // An inspection is paid by checkout; bank escrow is a milestone's (bank-escrow.md EB2).
  if (hold.custody !== 'pa') {
    throw new AppError('CUSTODY_UNSUPPORTED', 409, 'Only a hold at the aggregator is earned.');
  }
  // {Brand}'s own promotion money is never its revenue (promotions.md P5).
  if (hold.contributionPaise > 0n) {
    throw new AppError(
      'CONTRIBUTION_UNSUPPORTED',
      409,
      "A hold with the platform's contribution in it is not earned.",
    );
  }
  const left = hold.amountPaise - hold.refundedPaise;
  if (left !== input.taxablePaise + input.gstPaise) {
    throw new AppError(
      'EARN_AMOUNT_MISMATCH',
      422,
      `The hold has ${left} paise left; the taxable value and GST add up to ${input.taxablePaise + input.gstPaise}.`,
      { heldPaise: left.toString() },
    );
  }
}

export function createEarnService(deps: { db: Db; clock: Clock; invoices: InvoiceService }) {
  const { db, clock } = deps;

  /** The earn a key made: the same request replays it; another is refused. */
  async function byKey(requestKey: string, hash: string): Promise<EarnResult | null> {
    const [invoice] = await db.select().from(invoices).where(eq(invoices.requestKey, requestKey));
    if (!invoice) return null;
    if (invoice.requestHash !== hash) throw idempotencyMismatch();
    const [hold] = await db.select().from(holds).where(eq(holds.id, invoice.holdId));
    return { hold: hold as Hold, invoice };
  }

  async function post(
    tx: Tx,
    holdId: string,
    input: EarnInput,
    actor: Actor,
    request: { key: string; hash: string },
    settings: ReleaseInvoiceSettings,
  ): Promise<EarnResult> {
    const hold = await lockHold(tx, holdId);
    await assertEarnable(tx, hold, input);
    const at = settings.at;
    const entry = await postEntry(
      tx,
      earnEntry(
        {
          holdId,
          customerRef: hold.customerRef,
          taxablePaise: input.taxablePaise,
          gstPaise: input.gstPaise,
        },
        actor.ref,
        actor.requestId,
      ),
      clock,
    );
    const { issuer, headOffice } = settings;
    const place = input.customerStateCode;
    const [invoice] = await tx
      .insert(invoices)
      .values({
        id: newId('inv'),
        number: await nextNumber(
          tx,
          SERIES_KIND,
          at,
          null,
          settings.series,
          headOffice ? null : issuer.gstin,
        ),
        kind: 'platform_service',
        issuerGstin: issuer.gstin,
        platformIssuer: issuer,
        // A consumer's (B2C) invoice: no GSTIN, named by its reference.
        recipientKind: 'customer',
        recipientRef: hold.customerRef,
        recipientGstin: null,
        placeOfSupply: place,
        sacCode: input.sacCode,
        description: input.description.trim(),
        taxablePaise: input.taxablePaise,
        ...splitGst(input.gstPaise, place === issuer.gstin.slice(0, 2)),
        totalPaise: input.taxablePaise + input.gstPaise,
        holdId,
        entryId: entry.id,
        requestKey: request.key,
        requestHash: request.hash,
        issuedAt: at,
        // §4.4: a consumer's invoice needs no IRN; the rules say so, not this code.
        ...einvoiceStatusFor(settings.einvoice, {
          kind: 'platform_service',
          issuerRef: null,
          recipientGstin: null,
          issuedAt: at,
        }),
      })
      .returning();
    const releasing = await updateHold(
      tx,
      hold,
      { status: 'releasing', autoReleaseAt: null, scheduledBreakdown: null },
      clock,
    );
    // Nothing is paid out: the release is complete at once, as a release with no payout is.
    const released = await updateHold(
      tx,
      releasing,
      { status: 'released', releasedAt: clock.now() },
      clock,
    );
    await enqueueEvent(
      tx,
      HoldReleasedV1,
      {
        data: {
          holdId,
          customerRef: hold.customerRef,
          purpose: hold.purpose,
          purposeRef: hold.purposeRef,
          payeeRef: PLATFORM_PAYEE,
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
      'hold.earned',
      { type: 'hold', id: holdId },
      { entryId: entry.id, invoiceId: invoice!.id, number: invoice!.number },
      clock,
    );
    return { hold: released, invoice: invoice! };
  }

  return {
    /**
     * §4: earns an inspection hold, once. The same key and body replays the first answer; the same
     * key with another body is `IDEMPOTENCY_MISMATCH`; a second earn of the hold is refused.
     */
    async earn(
      holdId: string,
      input: EarnInput,
      actor: Actor,
      idempotencyKey: string,
    ): Promise<EarnResult> {
      checkEarn(input);
      const key = `earn:${scopedKey(actor, idempotencyKey)}`;
      const hash = hashOf([
        holdId,
        input.description.trim(),
        input.sacCode,
        input.taxablePaise,
        input.gstPaise,
        input.gstRateBps,
        input.customerStateCode,
      ]);
      const replay = await byKey(key, hash);
      if (replay) return replay;
      // Read before the transaction: no call to core-api while the hold is locked. The customer's
      // state picks {Brand}'s issuing registration (cities.md C5).
      const settings = await deps.invoices.settingsAt(clock.now(), input.customerStateCode);
      try {
        return await db.transaction((tx) =>
          post(tx, holdId, input, actor, { key, hash }, settings),
        );
      } catch (error) {
        // The same request twice at once: the second answers what the first did.
        if (!isUniqueViolation(error)) throw error;
        const winner = await byKey(key, hash);
        if (winner) return winner;
        throw new AppError('HOLD_ALREADY_EARNED', 409, 'This hold was earned already.');
      }
    },
  };
}

export type EarnService = ReturnType<typeof createEarnService>;
