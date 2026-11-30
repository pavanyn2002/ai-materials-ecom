// Trade credit (docs/design/trade-credit.md, R2-20): a verified trade account's owner applies to
// the lending partner for a credit line, consenting first to what is shared (TC1); the lender's
// decision and key fact statement are recorded and accepted as for a project loan. At checkout
// the business's lender pays the checkout's intent on its behalf from the line (TC3, TC4), into
// the same holds a customer's payment funds. The limit, what is owed, repayments and statements
// are the lender's, read from it when shown; nothing here is a limit, loan or receivable (TC6).
// A contractor's working-capital line (R3-08, working-capital-credit.md) is the same business line
// with its own product, consent and summary (`LineProduct`): applied for, drawn and read here.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { ProviderSet } from '@platform/kernel/providers';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq } from 'drizzle-orm';
import {
  LINE_LOCK_WAIT_MS,
  type CreditLine,
  type CreditStatement,
  type LendingApplication,
  type LendingPartner,
} from './lending';
import {
  assertApplicationAllowance,
  creditLeft,
  CREDIT_LINE_MAX_PAISE,
  CREDIT_LINE_MONTHS,
  HISTORY_MONTHS,
  OPEN,
  TRADE_CONSENT_FIELDS,
  TRADE_CONSENT_VERSION,
  type ConsentField,
  type DisbursalStatus,
} from './rules';
import {
  financingApplications,
  financingDisbursals,
  type Application,
  type Disbursal,
} from './schema';

interface Actor {
  type: 'user' | 'staff';
  id: string;
  requestId?: string | undefined;
}

/** A caller of the checkout's steps: a service's call is audited as the system's. */
interface AnyActor {
  type: 'user' | 'staff' | 'service';
  id: string;
  requestId?: string | undefined;
}

/** The business, when Network vouches for it as a verified trade buyer (or vendor). */
export interface TradeAccount {
  orgId: string;
  legalName: string;
}

/** What trade credit reads of other modules, wired in app.ts (trade-credit.md §6). */
export interface TradeCreditPorts {
  /** Network: the organisation as a verified business buying on trade terms, else null. */
  account(orgId: string): Promise<TradeAccount | null>;
  /** Commerce: the goods its paid checkouts bought since then, and what of them was paid out. */
  history(orgId: string, since: Date): Promise<{ purchasesPaise: bigint; completedPaise: bigint }>;
}

/**
 * A kind of business credit line: who may apply, what they consent to, and what is sent once the
 * consent has committed (trade-credit.md TC1; working-capital-credit.md WC1).
 */
export interface LineProduct {
  product: 'credit_line' | 'working_capital';
  consentVersion: string;
  consentFields: readonly ConsentField[];
  /** The business as this product needs it, else null (refused with `ineligible`). */
  account(orgId: string): Promise<TradeAccount | null>;
  ineligible(): AppError;
  /** The consented purpose, read only after the consent committed; throws when unreadable. */
  purpose(orgId: string): Promise<LendingApplication['purpose']>;
}

/** What the line could pay when a checkout was priced: re-checked under its lock (TC5). */
export interface PreparedDraw {
  applicationId: string;
  partnerRef: string;
  /** The lender's available limit then, never above its sanction. */
  availablePaise: bigint;
  /**
   * The drawdowns already paid when the lender was read: its figure counts them. One paid since
   * may not be counted yet, so the drawdown's check counts it as on its way.
   */
  settledIds: readonly string[];
}

/** A checkout's view of the business's line before it offers paying with it. */
export type CreditForCheckout =
  | { kind: 'none' }
  | { kind: 'unavailable' }
  | { kind: 'ready'; lender: string; availablePaise: bigint };

/** The pieces of the financing service trade credit shares (service.ts). */
export interface FinancingCore {
  audit(
    tx: Tx,
    actor: Actor | null,
    action: string,
    app: Pick<Application, 'id'>,
    after: unknown,
  ): Promise<unknown>;
  /** With `waitMs`, gives up waiting for the lock after that long (`FINANCING_UNAVAILABLE`). */
  lockApplication(tx: Tx, id: string, waitMs?: number): Promise<Application>;
  moveDisbursal(
    tx: Tx,
    d: Disbursal,
    to: DisbursalStatus,
    patch?: Partial<Disbursal>,
  ): Promise<void>;
  disbursalsOf(exec: Db | Tx, ids: readonly string[]): Promise<Disbursal[]>;
  sendWith(
    app: Application,
    purpose: LendingApplication['purpose'],
    actor: Actor | null,
  ): Promise<Application>;
  /** Asked of the lender the application was sent to (`providerInstance`, §8). */
  ask(
    d: Disbursal,
    on: { partnerRef: string; providerInstance: string | null },
    opened?: { checkout: Record<string, unknown>; status: string; expiresAt: Date },
  ): Promise<Disbursal>;
  acceptById(actor: Actor, id: string, kfsVersion: string): Promise<Application>;
  withdrawById(actor: Actor, id: string): Promise<Application>;
  expireIfDue(id: string): Promise<void>;
}

export interface TradeApplicationView {
  application: Application;
  drawdowns: Disbursal[];
}

const MONTH_MS = 30 * 86_400_000;
const LIST_LIMIT = 20;

const unavailable = () =>
  new AppError('FINANCING_UNAVAILABLE', 503, 'Trade credit is unavailable just now; try again.');
const notFound = () => new AppError('NOT_FOUND', 404, 'No such application.');
const noLine = () =>
  new AppError(
    'TRADE_CREDIT_NONE',
    409,
    'This business has no accepted credit line; apply on its trade credit page.',
  );
const insufficient = (left: bigint) =>
  new AppError(
    'FINANCING_INSUFFICIENT',
    409,
    'What is left of the credit line does not cover this order; pay it another way.',
    { leftToUsePaise: left.toString() },
  );
const asAuditActor = (actor: AnyActor): Actor | null =>
  actor.type === 'service' ? null : { type: actor.type, id: actor.id, requestId: actor.requestId };

export function createTradeCredit(deps: {
  db: Db;
  clock: Clock;
  /** The lender instances (adaptability.md §8): new lines take the one taking new work. */
  lenders: ProviderSet<LendingPartner>;
  ports: TradeCreditPorts | undefined;
  core: FinancingCore;
  /** The working-capital product (working-capital-credit.md), when its ports are wired. */
  workingCapital?: LineProduct | undefined;
}) {
  const { db, clock, core, lenders } = deps;
  /** The lender a line was made with, whatever takes new work now (§8); null: unavailable. */
  const lenderOf = (app: Pick<Application, 'providerInstance'>) => lenders.of(app.providerInstance);

  /** R2-20's product: a verified trade account's purchases over the history window (TC1). */
  const tradeLine: LineProduct = {
    product: 'credit_line',
    consentVersion: TRADE_CONSENT_VERSION,
    consentFields: TRADE_CONSENT_FIELDS,
    account: async (orgId) => (await deps.ports?.account(orgId)) ?? null,
    ineligible: () =>
      new AppError(
        'TRADE_ACCOUNT_UNVERIFIED',
        409,
        'Trade credit is for a verified trade account.',
      ),
    async purpose(orgId) {
      if (!deps.ports) throw unavailable();
      const since = new Date(clock.now().getTime() - HISTORY_MONTHS * MONTH_MS);
      const history = await deps.ports.history(orgId, since);
      return { kind: 'trade', ref: orgId, history: { windowMonths: HISTORY_MONTHS, ...history } };
    },
  };
  const productOf = (app: Application): LineProduct => {
    if (app.product === 'credit_line') return tradeLine;
    if (app.product === 'working_capital' && deps.workingCapital) return deps.workingCapital;
    throw unavailable();
  };

  /** The business's applications, newest first; approvals past their offer lapse first. */
  async function applicationsOf(orgId: string): Promise<Application[]> {
    const read = () =>
      db
        .select()
        .from(financingApplications)
        .where(
          and(
            eq(financingApplications.subjectKind, 'trade_account'),
            eq(financingApplications.subjectId, orgId),
          ),
        )
        .orderBy(desc(financingApplications.createdAt))
        .limit(LIST_LIMIT);
    const rows = await read();
    const now = clock.now().getTime();
    const due = rows.filter(
      (r) => r.status === 'approved' && r.offerExpiresAt && r.offerExpiresAt.getTime() <= now,
    );
    if (due.length === 0) return rows;
    for (const r of due) await core.expireIfDue(r.id);
    return read();
  }

  async function ownApplication(orgId: string, id: string): Promise<Application> {
    const [row] = await db
      .select()
      .from(financingApplications)
      .where(eq(financingApplications.id, id));
    if (!row || row.subjectKind !== 'trade_account' || row.subjectId !== orgId) throw notFound();
    return row;
  }

  const acceptedOf = async (orgId: string) =>
    (await applicationsOf(orgId)).find((a) => a.status === 'accepted' && a.partnerRef);

  /** TC1, WC1: the consented purpose, read now (after the consent committed), and sent. */
  async function send(app: Application, actor: Actor | null): Promise<Application> {
    return core.sendWith(app, await productOf(app).purpose(app.subjectId), actor);
  }

  async function viewsOf(rows: readonly Application[]): Promise<TradeApplicationView[]> {
    const all = await core.disbursalsOf(
      db,
      rows.map((r) => r.id),
    );
    return rows.map((application) => ({
      application,
      drawdowns: all.filter((d) => d.applicationId === application.id),
    }));
  }

  /** The lender's account of the line, or null when it cannot be read just now. */
  async function lineOf(app: Application): Promise<CreditLine | null> {
    const lender = lenderOf(app);
    if (!lender || !app.partnerRef) return null;
    try {
      return await lender.creditLine(app.partnerRef);
    } catch {
      return null;
    }
  }

  /** The business's line, of either product: its applications and the lender's figures. */
  async function lineView(orgId: string) {
    const views = await viewsOf(await applicationsOf(orgId));
    const accepted = views.find(
      (v) => v.application.status === 'accepted' && v.application.partnerRef,
    );
    const line = accepted ? await lineOf(accepted.application) : null;
    const onTheWay = (accepted?.drawdowns ?? [])
      .filter((d) => d.status === 'requested')
      .reduce((sum, d) => sum + d.amountPaise, 0n);
    return {
      // An accepted line's own lender; else the one taking new applications.
      lender: accepted
        ? (lenderOf(accepted.application)?.displayName ?? null)
        : (lenders.current({ key: orgId })?.provider.displayName ?? null),
      applications: views,
      accepted: accepted ?? null,
      line,
      /** An accepted line whose lender could not be read just now. */
      lineUnavailable: accepted !== undefined && line === null,
      onTheWayPaise: onTheWay,
      leftToUsePaise:
        accepted && line
          ? creditLeft(
              accepted.application.sanctionedPaise,
              line.availablePaise,
              accepted.drawdowns,
            )
          : 0n,
    };
  }

  /**
   * TC1, WC1, F4: the consent is recorded and committed first; then the lender gets the consented
   * fields (the owner's phone, the product's history, the limit and term). One open application
   * per business, of either product; the same ask the lender never received is sent again.
   */
  async function applyFor(
    actor: Actor,
    orgId: string,
    input: { amountPaise: bigint; consent: { accepted: boolean; version: string } },
    line: LineProduct,
  ): Promise<TradeApplicationView> {
    // §8: the lender taking new lines for this business; kept on the application.
    const chosen = lenders.current({ key: orgId });
    if (!chosen) throw unavailable();
    const account = await line.account(orgId);
    if (!account) throw line.ineligible();
    if (!input.consent.accepted || input.consent.version !== line.consentVersion) {
      throw new AppError(
        'CONSENT_REQUIRED',
        422,
        'Agree to share these details with the lender to apply.',
      );
    }
    if (input.amountPaise <= 0n || input.amountPaise > CREDIT_LINE_MAX_PAISE) {
      throw new AppError('FINANCING_AMOUNT', 422, 'Ask for a limit up to ₹1 crore.', {
        maxPaise: CREDIT_LINE_MAX_PAISE.toString(),
      });
    }
    const existing = await applicationsOf(orgId);
    const open = existing.find((a) => OPEN.includes(a.status));
    if (open) {
      const same =
        open.product === line.product &&
        open.customerId === actor.id &&
        open.status === 'submitted' &&
        open.partnerRef === null &&
        open.amountPaise === input.amountPaise;
      if (!same) {
        throw new AppError(
          'FINANCING_OPEN',
          409,
          'This business has a credit line or an application in progress.',
        );
      }
      return (await viewsOf([await send(open, actor)]))[0]!;
    }
    assertApplicationAllowance(existing, clock.now());
    const now = clock.now();
    let app: Application;
    try {
      app = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(financingApplications)
          .values({
            id: newId('fin'),
            customerId: actor.id,
            subjectKind: 'trade_account',
            subjectId: orgId,
            product: line.product,
            amountPaise: input.amountPaise,
            tenureMonths: CREDIT_LINE_MONTHS,
            provider: chosen.provider.name,
            providerInstance: chosen.instance,
            status: 'submitted',
            consentVersion: line.consentVersion,
            consentedAt: now,
            consentFields: [...line.consentFields],
            version: 1,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        // F4: the consent, with what it covers, before anything leaves {Brand}.
        await core.audit(tx, actor, 'financing.application.consented', row!, {
          consentVersion: line.consentVersion,
          fields: line.consentFields,
          amountPaise: input.amountPaise.toString(),
          tenureMonths: CREDIT_LINE_MONTHS,
        });
        return row as Application;
      });
    } catch (error) {
      if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
        throw new AppError('FINANCING_OPEN', 409, 'This business has an application in progress.');
      }
      throw error;
    }
    return (await viewsOf([await send(app, actor)]))[0]!;
  }

  return {
    /** The business's trade credit page: whether it is offered, its line and applications. */
    async overview(orgId: string) {
      const account = await tradeLine.account(orgId);
      return {
        offered: lenders.current({ key: orgId }) !== null && account !== null,
        account,
        ...(await lineView(orgId)),
      };
    },

    /** The business's line and applications, of either product (working-capital-credit.md §4). */
    lineView,

    /** R2-20: a verified trade account's owner applies for a credit line (TC1). */
    apply: (
      actor: Actor,
      orgId: string,
      input: { amountPaise: bigint; consent: { accepted: boolean; version: string } },
    ) => applyFor(actor, orgId, input, tradeLine),

    /** Another product's application through the same consent-first path (R3-08). */
    applyFor,

    async accept(actor: Actor, orgId: string, id: string, kfsVersion: string) {
      const app = await ownApplication(orgId, id);
      // The owner who applied, and consented, accepts the lender's terms (review M2); any owner
      // may withdraw.
      if (app.customerId !== actor.id) {
        throw new AppError(
          'FINANCING_NOT_APPLICANT',
          403,
          'Only the owner who applied accepts the lender’s terms.',
        );
      }
      return (await viewsOf([await core.acceptById(actor, id, kfsVersion)]))[0]!;
    },

    async withdraw(actor: Actor, orgId: string, id: string) {
      await ownApplication(orgId, id);
      return (await viewsOf([await core.withdrawById(actor, id)]))[0]!;
    },

    /** The lender's statements of the business's line (the one accepted last), newest first. */
    async statements(orgId: string): Promise<CreditStatement[]> {
      const used = (await applicationsOf(orgId)).find((a) => a.kfsAcceptedAt && a.partnerRef);
      if (!used) return [];
      const lender = lenderOf(used);
      if (!lender) throw unavailable();
      try {
        return await lender.statements(used.partnerRef!);
      } catch {
        // The lender is down or refused: nothing is shown in its place.
        throw unavailable();
      }
    },

    /** For the checkout page: what the business's line can pay now, if it has one. */
    async forCheckout(orgId: string): Promise<CreditForCheckout> {
      const accepted = await acceptedOf(orgId);
      if (!accepted) return { kind: 'none' };
      const lender = lenderOf(accepted);
      // The default gone from this deployment: no line here; an instance's: not just now.
      if (!lender) return accepted.providerInstance ? { kind: 'unavailable' } : { kind: 'none' };
      const line = await lineOf(accepted);
      if (!line) return { kind: 'unavailable' };
      return {
        kind: 'ready',
        lender: lender.displayName,
        availablePaise: creditLeft(
          accepted.sanctionedPaise,
          line.availablePaise,
          await core.disbursalsOf(db, [accepted.id]),
        ),
      };
    },

    /**
     * TC5, before the checkout's transaction: the business's accepted line, and what the lender
     * says it can pay now, enough for this amount with the drawdowns on their way.
     */
    async prepareDraw(orgId: string, amountPaise: bigint): Promise<PreparedDraw> {
      const accepted = await acceptedOf(orgId);
      if (!accepted) throw lenders.current() === null ? unavailable() : noLine();
      // §8: drawn on the line's own lender, whatever takes new lines now.
      if (!lenderOf(accepted)) throw unavailable();
      // Our drawdowns before the lender's figure, so every one paid here is in that figure.
      const rows = await core.disbursalsOf(db, [accepted.id]);
      const line = await lineOf(accepted);
      if (!line) throw unavailable();
      const left = creditLeft(accepted.sanctionedPaise, line.availablePaise, rows);
      if (left < amountPaise) throw insufficient(left);
      const sanctioned = accepted.sanctionedPaise ?? 0n;
      return {
        applicationId: accepted.id,
        partnerRef: accepted.partnerRef!,
        availablePaise: line.availablePaise < sanctioned ? line.availablePaise : sanctioned,
        settledIds: rows.filter((d) => d.status === 'paid').map((d) => d.id),
      };
    },

    /**
     * TC5, in the checkout's transaction: the drawdown recorded under the line's lock, checked
     * again against the drawdowns since, so two checkouts at once never overdraw it.
     */
    async draw(
      tx: Tx,
      prepared: PreparedDraw,
      input: { checkoutId: string; intentId: string; amountPaise: bigint; actor: AnyActor },
    ): Promise<Disbursal> {
      // A lender call under the lock ends within its deadline; a checkout never waits longer.
      const app = await core.lockApplication(tx, prepared.applicationId, LINE_LOCK_WAIT_MS);
      if (app.status !== 'accepted') throw noLine();
      // On its way: asked for and not yet paid, or paid since the lender was read.
      const settled = new Set(prepared.settledIds);
      const onTheWay = (await core.disbursalsOf(tx, [app.id]))
        .filter((d) => d.status === 'requested' || (d.status === 'paid' && !settled.has(d.id)))
        .map((d) => ({ amountPaise: d.amountPaise, status: 'requested' as const }));
      const left = creditLeft(app.sanctionedPaise, prepared.availablePaise, onTheWay);
      if (left < input.amountPaise) throw insufficient(left);
      const now = clock.now();
      const [row] = await tx
        .insert(financingDisbursals)
        .values({
          id: newId('fdb'),
          applicationId: app.id,
          milestoneId: null,
          checkoutId: input.checkoutId,
          intentId: input.intentId,
          holdId: null,
          amountPaise: input.amountPaise,
          status: 'requested',
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      await core.audit(tx, asAuditActor(input.actor), 'financing.disbursal.requested', app, {
        disbursalId: row!.id,
        checkoutId: input.checkoutId,
        amountPaise: input.amountPaise.toString(),
      });
      return row!;
    },

    /** After the checkout commits: the lender is asked to pay its account (the sweep retries). */
    async requestPayment(
      checkoutId: string,
      intent?: { checkout: Record<string, unknown>; status: string; expiresAt: Date },
    ): Promise<void> {
      const [found] = await db
        .select({
          d: financingDisbursals,
          partnerRef: financingApplications.partnerRef,
          providerInstance: financingApplications.providerInstance,
        })
        .from(financingDisbursals)
        .innerJoin(
          financingApplications,
          eq(financingApplications.id, financingDisbursals.applicationId),
        )
        .where(eq(financingDisbursals.checkoutId, checkoutId));
      if (!found?.partnerRef || found.d.status !== 'requested' || found.d.partnerDisbursalRef) {
        return;
      }
      const on = { partnerRef: found.partnerRef, providerInstance: found.providerInstance };
      await core.ask(found.d, on, intent);
    },

    /** The checkout's holds were funded (its first share held): the drawdown is paid. */
    async onCheckoutPaid(tx: Tx, checkoutId: string): Promise<void> {
      await settle(tx, checkoutId, 'paid');
    },

    /** The checkout lapsed unpaid (its window closed, or the lender's failure gave it up). */
    async onCheckoutLapsed(tx: Tx, checkoutId: string): Promise<void> {
      await settle(tx, checkoutId, 'lapsed');
    },
  };

  async function settle(tx: Tx, checkoutId: string, to: 'paid' | 'lapsed') {
    const [d] = await tx
      .select()
      .from(financingDisbursals)
      .where(eq(financingDisbursals.checkoutId, checkoutId))
      .for('update');
    if (!d || d.status !== 'requested') return;
    await core.moveDisbursal(tx, d, to);
  }
}

export type TradeCredit = ReturnType<typeof createTradeCredit>;
