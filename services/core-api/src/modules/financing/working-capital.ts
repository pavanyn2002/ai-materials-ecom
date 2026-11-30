// Working-capital credit (docs/design/working-capital-credit.md, R3-08): a verified contractor's
// owner applies to the lending partner for a line to buy materials, consenting first to share a
// summary of the business's record on {Brand} (WC1) and, while the line is open, the same summary
// again every 30 days (WC2) until an owner withdraws the consent. The line is the business's
// credit line of R2-20 (trade-credit.ts): drawn at checkout, its figures read from the lender,
// nothing owed to {Brand} (WC5) and nothing taken from payouts (WC6).
import { AppError, type Clock } from '@platform/kernel';
import type { ProviderSet } from '@platform/kernel/providers';
import type { Db } from '@platform/outbox';
import { and, asc, eq, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import {
  LINE_LOCK_WAIT_MS,
  withDeadline,
  type ContractorHistory,
  type LendingPartner,
} from './lending';
import {
  contractorSummary,
  historyShareDue,
  WC_CONSENT_FIELDS,
  WC_CONSENT_VERSION,
  WC_SHARE_EVERY_DAYS,
  type ContractorFacts,
} from './rules';
import { financingApplications, type Application } from './schema';
import type { FinancingCore, LineProduct, TradeAccount, TradeCredit } from './trade-credit';

interface Actor {
  type: 'user' | 'staff';
  id: string;
  requestId?: string | undefined;
}

/** What working capital reads of other modules, wired in app.ts (working-capital-credit.md §6). */
export interface WorkingCapitalPorts {
  /** Network: the organisation as a verified vendor (a contractor), else null. */
  contractor(orgId: string): Promise<TradeAccount | null>;
  /** Projects, Reviews, Network and Payments: the facts the summary is made of. */
  history(orgId: string, now: Date): Promise<ContractorFacts>;
}

const DAY_MS = 86_400_000;
const SWEEP_BATCH = 50;
/**
 * A monthly send that failed is tried again no sooner than this: lines that keep failing (each
 * costs twelve Payments reads) never crowd the others out of a sweep's batch.
 */
const SHARE_RETRY_MS = 6 * 3_600_000;

const unavailable = () =>
  new AppError('FINANCING_UNAVAILABLE', 503, 'Working capital is unavailable just now; try again.');
const notFound = () => new AppError('NOT_FOUND', 404, 'No such application.');

/** R3-08's product of the business line: a verified contractor and its record (WC1, WC3). */
export function workingCapitalProduct(
  ports: WorkingCapitalPorts | undefined,
  clock: Clock,
): LineProduct {
  return {
    product: 'working_capital',
    consentVersion: WC_CONSENT_VERSION,
    consentFields: WC_CONSENT_FIELDS,
    account: async (orgId) => (await ports?.contractor(orgId)) ?? null,
    ineligible: () =>
      new AppError(
        'CONTRACTOR_UNVERIFIED',
        409,
        'Working capital is for a contractor verified on the platform.',
      ),
    async purpose(orgId) {
      return { kind: 'working_capital', ref: orgId, history: await summaryOf(ports, clock, orgId) };
    },
  };
}

/** WC1: the summary as sent, read now; any port failing is the lender's path being unavailable. */
async function summaryOf(
  ports: WorkingCapitalPorts | undefined,
  clock: Clock,
  orgId: string,
): Promise<ContractorHistory> {
  if (!ports) throw unavailable();
  const now = clock.now();
  try {
    return contractorSummary(await ports.history(orgId, now), now);
  } catch {
    throw unavailable();
  }
}

export function createWorkingCapital(deps: {
  db: Db;
  clock: Clock;
  /** The lender instances (adaptability.md §8): each line's calls go to its own. */
  lenders: ProviderSet<LendingPartner>;
  ports: WorkingCapitalPorts | undefined;
  core: FinancingCore;
  lines: TradeCredit;
  product: LineProduct;
  /** A send or notice that failed and waits for the sweep: logged, never with personal data. */
  onError?: ((message: string, fields: Record<string, unknown>) => void) | undefined;
  /** The most a lender call under the application's row lock may take (§7). */
  deadlineMs: number;
}) {
  const { db, clock, core, lines, product, deadlineMs } = deps;
  const failed = (message: string, applicationId: string, error: unknown) =>
    deps.onError?.(message, {
      applicationId,
      error: error instanceof Error ? error.message : String(error),
    });

  /** The business's own working-capital application, else 404 (IDOR). */
  const ownLine = (app: Application, orgId: string) =>
    app.subjectKind === 'trade_account' &&
    app.subjectId === orgId &&
    app.product === 'working_capital';

  /**
   * WC2: the summary again, under the application's row lock (a withdrawal waits for a send in
   * flight, and none starts after it). The facts are read first, outside the lock: reading them
   * sends nothing. `shared_at` and the audit are written first and the lender's call is the last
   * step before the commit, within the deadline: a failure, or no answer in time, rolls them
   * back, so the next sweep tries again (no sooner than `SHARE_RETRY_MS`).
   */
  async function shareAgain(id: string): Promise<boolean> {
    const [row] = await db
      .select()
      .from(financingApplications)
      .where(eq(financingApplications.id, id));
    if (!row?.partnerRef || !historyShareDue(row, clock.now())) return false;
    // §8: the line's own lender; one whose instance is gone waits.
    const lender = deps.lenders.of(row.providerInstance);
    if (!lender) return false;
    // Tried now, whatever comes of it: the sweep's turn moves on to the other lines.
    await db
      .update(financingApplications)
      .set({ shareAttemptedAt: clock.now() })
      .where(eq(financingApplications.id, id));
    const history = await summaryOf(deps.ports, clock, row.subjectId);
    return db.transaction(async (tx) => {
      const app = await core.lockApplication(tx, id);
      if (!app.partnerRef || !historyShareDue(app, clock.now())) return false;
      await tx
        .update(financingApplications)
        .set({ sharedAt: clock.now() })
        .where(eq(financingApplications.id, id));
      await core.audit(tx, null, 'financing.application.shared', app, {
        consentVersion: app.consentVersion,
        fields: app.consentFields,
      });
      const partnerRef = app.partnerRef;
      await withDeadline(deadlineMs, 'share', (signal) =>
        lender.updateHistory({ partnerRef, applicationId: app.id, history, signal }),
      );
      return true;
    });
  }

  /** The lender hears of the withdrawal; a failure is told again by the sweep (D-R3-08-7). */
  async function tell(id: string): Promise<boolean> {
    const [row] = await db
      .select()
      .from(financingApplications)
      .where(eq(financingApplications.id, id));
    if (!row?.partnerRef || !row.consentWithdrawnAt || row.consentNoticeAt) return false;
    const lender = deps.lenders.of(row.providerInstance);
    if (!lender) return false;
    const partnerRef = row.partnerRef;
    try {
      await withDeadline(deadlineMs, 'consent notice', () => lender.consentWithdrawn(partnerRef));
    } catch (error) {
      failed('lender not told of a consent withdrawal', id, error);
      return false;
    }
    return db.transaction(async (tx) => {
      const app = await core.lockApplication(tx, id);
      if (app.consentNoticeAt) return false;
      await tx
        .update(financingApplications)
        .set({ consentNoticeAt: clock.now() })
        .where(eq(financingApplications.id, id));
      await core.audit(tx, null, 'financing.application.consent_notice_sent', app, {});
      return true;
    });
  }

  return {
    /** Pro's working-capital page: whether it is offered, the line and its applications. */
    async overview(orgId: string) {
      const account = await product.account(orgId);
      return {
        offered: deps.lenders.current({ key: orgId }) !== null && account !== null,
        account,
        ...(await lines.lineView(orgId)),
      };
    },

    /** WC1, WC3: consent first, then the summary; one open line per business. */
    apply: (
      actor: Actor,
      orgId: string,
      input: { amountPaise: bigint; consent: { accepted: boolean; version: string } },
    ) => lines.applyFor(actor, orgId, input, product),

    /**
     * WC2: any owner withdraws the consent of an accepted line; nothing is sent after it and the
     * lender is told. A repeat answers the same.
     */
    async withdrawConsent(actor: Actor, orgId: string, id: string) {
      const changed = await db.transaction(async (tx) => {
        // A send in flight holds the lock until it ends (within its deadline); never longer.
        const app = await core.lockApplication(tx, id, LINE_LOCK_WAIT_MS);
        if (!ownLine(app, orgId)) throw notFound();
        if (app.consentWithdrawnAt) return false;
        if (app.status !== 'accepted') {
          throw new AppError(
            'INVALID_TRANSITION',
            409,
            'Withdraw the application instead: nothing more is sent once it is withdrawn.',
            { from: app.status },
          );
        }
        await tx
          .update(financingApplications)
          .set({ consentWithdrawnAt: clock.now() })
          .where(eq(financingApplications.id, id));
        await core.audit(tx, actor, 'financing.application.consent_withdrawn', app, {
          consentVersion: app.consentVersion,
          fields: app.consentFields,
        });
        return true;
      });
      if (changed) await tell(id);
      const view = await lines.lineView(orgId);
      const found = view.applications.find((v) => v.application.id === id);
      if (!found) throw notFound();
      return found;
    },

    /**
     * WC2, D-R3-08-7: the summaries due again (accepted, consent standing, 30 days on, not tried
     * in the last 6 hours; the longest untried first) and the withdrawals the lender has not
     * heard of. Each failure is logged and tried next time; one row's never stops the rest.
     */
    async sweep(): Promise<{ shared: number; told: number }> {
      const now = clock.now();
      const due = await db
        .select({ id: financingApplications.id })
        .from(financingApplications)
        .where(
          and(
            eq(financingApplications.product, 'working_capital'),
            eq(financingApplications.status, 'accepted'),
            isNull(financingApplications.consentWithdrawnAt),
            or(
              isNull(financingApplications.sharedAt),
              lte(
                financingApplications.sharedAt,
                new Date(now.getTime() - WC_SHARE_EVERY_DAYS * DAY_MS),
              ),
            ),
            or(
              isNull(financingApplications.shareAttemptedAt),
              lte(financingApplications.shareAttemptedAt, new Date(now.getTime() - SHARE_RETRY_MS)),
            ),
          ),
        )
        .orderBy(
          sql`${financingApplications.shareAttemptedAt} asc nulls first`,
          sql`${financingApplications.sharedAt} asc nulls first`,
        )
        .limit(SWEEP_BATCH);
      let shared = 0;
      for (const { id } of due) {
        try {
          if (await shareAgain(id)) shared += 1;
        } catch (error) {
          failed('working-capital summary not sent', id, error);
        }
      }
      const unheard = await db
        .select({ id: financingApplications.id })
        .from(financingApplications)
        .where(
          and(
            eq(financingApplications.product, 'working_capital'),
            isNotNull(financingApplications.consentWithdrawnAt),
            isNull(financingApplications.consentNoticeAt),
          ),
        )
        .orderBy(asc(financingApplications.consentWithdrawnAt))
        .limit(SWEEP_BATCH);
      let told = 0;
      for (const { id } of unheard) {
        try {
          if (await tell(id)) told += 1;
        } catch (error) {
          failed('consent withdrawal notice not recorded', id, error);
        }
      }
      return { shared, told };
    },
  };
}

export type WorkingCapital = ReturnType<typeof createWorkingCapital>;
