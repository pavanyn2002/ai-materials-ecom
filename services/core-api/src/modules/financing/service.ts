// Project financing (docs/design/financing.md): a customer applies to a lending partner for a
// loan towards their contracted project, after consenting to what is shared (F4); the lender's
// decision and key fact statement are recorded; an accepted loan pays a milestone's virtual
// account on the customer's behalf (F5), into the same hold a customer's payment funds (F6). A
// declined, withdrawn or lapsed application, or a failed disbursal, leaves the milestone to the
// normal payment path (F7). Nothing here is a loan, limit or receivable (F8).
import { FinancingApplicationDecidedV1, type KnownEvent } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import { staticProviderSet, type ProviderSet } from '@platform/kernel/providers';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { MilestonePayments } from '../payments-client';
import type { MilestoneStatus } from '@platform/contracts/statuses';
import {
  LenderUnavailableError,
  LENDER_DEADLINE_MS,
  LINE_LOCK_WAIT_MS,
  type Decision,
  type LendingApplication,
  type LendingPartner,
} from './lending';
import {
  APPLICATION,
  assertApplicationAllowance,
  CONSENT_FIELDS,
  CONSENT_VERSION,
  DISBURSAL,
  leftToUse,
  OPEN,
  type ApplicationStatus,
  type DisbursalStatus,
} from './rules';
import {
  financingApplications,
  financingDisbursals,
  type Application,
  type Disbursal,
} from './schema';
import { shippedSettings, type SettingsReader } from '../settings';
import { tenureRange } from './settings';
import { createTradeCredit, type TradeCreditPorts } from './trade-credit';
import {
  createWorkingCapital,
  workingCapitalProduct,
  type WorkingCapitalPorts,
} from './working-capital';

/**
 * A contracted project as financing reads it (financing.md §6): Projects' record through a port,
 * so this split module imports no product (editions.md §2.2, E7).
 */
export interface FinancedProject {
  id: string;
  city: string;
  status: string;
}

/** A milestone as financing reads it. */
export interface FinancedMilestone {
  id: string;
  status: MilestoneStatus;
  fundMethod: string | null;
  amountPaise: bigint;
  intentId: string | null;
}

/** A milestone's funding as Projects prepares it: the intent the lender pays. */
export interface FinancedFunding {
  intent: OpenedIntent & { amountPaise: bigint; intentId: string; holdId: string };
}

/** Projects' service and milestones, as project financing asks them. */
export interface FinancingProjectPorts {
  get(projectId: string): Promise<FinancedProject>;
  ofCustomer(customerId: string, projectId: string): Promise<FinancedProject>;
}

export interface FinancingMilestonePorts {
  ofProject(projectId: string): Promise<FinancedMilestone[]>;
  fundingPaise(project: FinancedProject, milestone: FinancedMilestone): Promise<bigint>;
  prepareFunding(
    project: FinancedProject,
    milestoneId: string,
    method: 'lending_partner',
  ): Promise<FinancedFunding>;
  commitFunding(
    tx: Tx,
    projectId: string,
    funding: FinancedFunding,
    actor: FinancingActor,
  ): Promise<FinancedMilestone>;
}

export interface FinancingActor {
  type: 'user' | 'staff';
  id: string;
  requestId?: string | undefined;
}

export interface FinancingDeps {
  db: Db;
  clock: Clock;
  /** The lending partner; unset means financing is not offered (503). */
  lender: LendingPartner | undefined;
  /**
   * The lender instances (adaptability.md §8): a new application goes to the one taking new work
   * and keeps it for every later call and webhook. Unset: `lender` alone.
   */
  lenders?: ProviderSet<LendingPartner> | undefined;
  projectService: FinancingProjectPorts;
  milestones: FinancingMilestonePorts;
  payments: Pick<MilestonePayments, 'cancelIntent' | 'intent'>;
  /** The customer's verified phone from Identity, read at the call and never stored (F4). */
  phoneOf: (userId: string) => Promise<string | null>;
  /** A lender call that failed and waits for the sweep: logged, never with personal data. */
  onError?: ((message: string, fields: Record<string, unknown>) => void) | undefined;
  /** Trade credit's reads of Network and Commerce (trade-credit.md §6); none offered unset. */
  trade?: TradeCreditPorts | undefined;
  /** Working capital's reads (working-capital-credit.md §6); none offered unset. */
  workingCapital?: WorkingCapitalPorts | undefined;
  /** How long a lender call under an application's row lock may take; 10 s unset (tests). */
  lenderDeadlineMs?: number | undefined;
  /** The register (loan terms, adaptability.md §7); unset (tools, tests): the shipped defaults. */
  settings?: SettingsReader | undefined;
}

/** An intent as the lender is asked to pay it: its account, state and window. */
export interface OpenedIntent {
  checkout: Record<string, unknown>;
  status: string;
  expiresAt: Date;
}

export interface ApplicationView {
  application: Application;
  disbursals: Disbursal[];
  leftToUsePaise: bigint;
}

/** A lender not answering a disbursal is asked again after this long (§7). */
const ASK_AGAIN_MS = 15 * 60_000;
/**
 * A lender is not asked to pay an intent closing within this long (review M1): its transfer
 * would arrive late and go back to it (B3); the window's end lapses the disbursal instead.
 */
const ASK_MARGIN_MS = 5 * 60_000;
/** A submitted application whose decision has not come is asked about after this long (M2). */
const POLL_AFTER_MS = 15 * 60_000;
const SWEEP_BATCH = 50;
/** Milestones still to be paid for: what an application may cover. */
const UNPAID = new Set(['pending', 'funding']);

const unavailable = () =>
  new AppError('FINANCING_UNAVAILABLE', 503, 'Financing is unavailable just now; try again.');
const notFound = () => new AppError('NOT_FOUND', 404, 'No such application.');
/** What pins an application to its lender (adaptability.md §8): null is the default. */
export interface LenderRef {
  providerInstance: string | null;
}
const isCode = (error: unknown, code: string) => error instanceof AppError && error.code === code;
/** Postgres gave up waiting for a row lock (`lock_timeout`, SQLSTATE 55P03). */
const isLockTimeout = (error: unknown) => {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code === '55P03' || e?.cause?.code === '55P03';
};
const busy = () =>
  new AppError(
    'FINANCING_UNAVAILABLE',
    503,
    'The credit line is busy with the lender just now; try again in a minute.',
  );
const insufficient = (left: bigint) =>
  new AppError(
    'FINANCING_INSUFFICIENT',
    409,
    'What is left of your loan does not cover this milestone (with its fee); pay it another way.',
    { leftToUsePaise: left.toString() },
  );

export function createFinancing(deps: FinancingDeps) {
  const { db, clock } = deps;
  const settings = deps.settings ?? shippedSettings;
  const lenders = deps.lenders ?? staticProviderSet('lender', deps.lender, (p) => p.name);
  /** The lender an application was sent to, whatever takes new work now; null: unavailable. */
  const lenderOf = (app: LenderRef) => lenders.of(app.providerInstance);
  /** The terms the lender takes now (`financing.tenure.*`, scoped to the lender when set). */
  const tenure = (key?: string) => {
    const taking = lenders.current(key ? { key } : undefined);
    return tenureRange(settings, taking?.provider.name ?? null, clock.now());
  };

  const audit = (
    tx: Tx,
    actor: FinancingActor | null,
    action: string,
    app: Pick<Application, 'id'>,
    after: unknown,
  ) =>
    writeAudit(
      tx,
      {
        actor: actor ? { type: actor.type, id: actor.id } : { type: 'system' },
        action,
        aggregate: { type: 'financing_application', id: app.id },
        after,
        ...(actor?.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /**
   * The application's row lock. With `waitMs`, a caller that must not hang behind another holder
   * (a checkout's drawdown, a withdrawal) gives up after that long with `FINANCING_UNAVAILABLE`.
   */
  async function lockApplication(tx: Tx, id: string, waitMs?: number): Promise<Application> {
    if (waitMs !== undefined) {
      const wait = `${Math.trunc(waitMs)}ms`;
      await tx.execute(sql`select set_config('lock_timeout', ${wait}, true)`);
    }
    let row: Application | undefined;
    try {
      [row] = await tx
        .select()
        .from(financingApplications)
        .where(eq(financingApplications.id, id))
        .for('update');
    } catch (error) {
      if (isLockTimeout(error)) throw busy();
      throw error;
    }
    // The rest of the caller's transaction waits as it would have.
    if (waitMs !== undefined) await tx.execute(sql`set local lock_timeout to default`);
    if (!row) throw notFound();
    return row;
  }

  /** §3: an application's move, checked, audited and announced in the transaction. */
  async function move(
    tx: Tx,
    app: Application,
    to: ApplicationStatus,
    actor: FinancingActor | null,
    patch: Partial<Application> = {},
  ): Promise<Application> {
    APPLICATION.assert(app.status, to);
    const [row] = await tx
      .update(financingApplications)
      .set({ ...patch, status: to, version: app.version + 1, updatedAt: clock.now() })
      .where(eq(financingApplications.id, app.id))
      .returning();
    await audit(tx, actor, `financing.application.${to}`, app, {
      from: app.status,
      ...(patch.declineReason ? { reason: patch.declineReason } : {}),
      ...(patch.sanctionedPaise ? { sanctionedPaise: patch.sanctionedPaise.toString() } : {}),
      ...(patch.kfsVersion ? { kfsVersion: patch.kfsVersion } : {}),
    });
    if (to !== 'submitted') {
      await enqueueEvent(
        tx,
        FinancingApplicationDecidedV1,
        {
          data: {
            applicationId: app.id,
            customerId: app.customerId,
            subjectKind: app.subjectKind,
            subjectId: app.subjectId,
            status: to,
          },
          producer: 'core-api',
        },
        clock,
      );
    }
    return row as Application;
  }

  async function moveDisbursal(
    tx: Tx,
    d: Disbursal,
    to: DisbursalStatus,
    patch: Partial<Disbursal> = {},
  ): Promise<void> {
    DISBURSAL.assert(d.status, to);
    await tx
      .update(financingDisbursals)
      .set({ ...patch, status: to, updatedAt: clock.now() })
      .where(eq(financingDisbursals.id, d.id));
    await writeAudit(
      tx,
      {
        actor: { type: 'system' },
        action: `financing.disbursal.${to}`,
        aggregate: { type: 'financing_application', id: d.applicationId },
        after: {
          disbursalId: d.id,
          ...(d.milestoneId ? { milestoneId: d.milestoneId } : {}),
          ...(d.checkoutId ? { checkoutId: d.checkoutId } : {}),
          ...(patch.failureReason ? { reason: patch.failureReason } : {}),
        },
      },
      clock,
    );
  }

  /** The lender's decision on a submitted (or approved) application, in its transaction. */
  async function applyDecision(
    tx: Tx,
    app: Application,
    decision: Decision,
    actor: FinancingActor | null,
  ): Promise<Application> {
    if (decision.status === 'pending') return app;
    if (decision.status === 'declined') {
      if (!APPLICATION.can(app.status, 'declined')) return ignored(tx, app, decision);
      return move(tx, app, 'declined', actor, { declineReason: decision.reason });
    }
    // An approval for more than was asked, or for another term, is the lender's error: the
    // application is held to its ask, and the approval waits for one that matches.
    const sanctioned = BigInt(decision.kfs.sanctionedPaise);
    if (
      app.status !== 'submitted' ||
      sanctioned > app.amountPaise ||
      decision.kfs.tenureMonths !== app.tenureMonths
    ) {
      return ignored(tx, app, decision);
    }
    return move(tx, app, 'approved', actor, {
      sanctionedPaise: sanctioned,
      kfs: decision.kfs,
      offerExpiresAt: new Date(decision.offerExpiresAt),
    });
  }

  /** §7: a decision for an application past deciding (a repeat, a late one) changes nothing. */
  async function ignored(tx: Tx, app: Application, decision: Decision) {
    await audit(tx, null, 'financing.application.decision_ignored', app, {
      status: app.status,
      decision: decision.status,
    });
    return app;
  }

  /**
   * What is left unpaid of the project (§5): its milestones still to be paid, each as funding it
   * takes now, the platform fee and its GST included (the basis the disbursals use).
   */
  async function unpaidPaise(project: FinancedProject): Promise<bigint> {
    const rows = await deps.milestones.ofProject(project.id);
    let total = 0n;
    for (const m of rows) {
      if (!UNPAID.has(m.status) || m.fundMethod === 'lending_partner') continue;
      total += await deps.milestones.fundingPaise(project, m);
    }
    return total;
  }

  async function disbursalsOf(exec: Db | Tx, ids: readonly string[]): Promise<Disbursal[]> {
    if (ids.length === 0) return [];
    return exec
      .select()
      .from(financingDisbursals)
      .where(inArray(financingDisbursals.applicationId, [...ids]))
      .orderBy(asc(financingDisbursals.createdAt));
  }

  async function viewsOf(rows: readonly Application[]): Promise<ApplicationView[]> {
    const all = await disbursalsOf(
      db,
      rows.map((r) => r.id),
    );
    return rows.map((application) => {
      const disbursals = all.filter((d) => d.applicationId === application.id);
      return {
        application,
        disbursals,
        leftToUsePaise:
          application.status === 'accepted'
            ? leftToUse(application.sanctionedPaise, disbursals)
            : 0n,
      };
    });
  }

  /** §3: an approval past its offer's end lapses, here or by the sweep. */
  async function expireIfDue(id: string): Promise<void> {
    await db.transaction(async (tx) => {
      const app = await lockApplication(tx, id);
      if (app.status !== 'approved' || !app.offerExpiresAt) return;
      if (app.offerExpiresAt.getTime() > clock.now().getTime()) return;
      await move(tx, app, 'expired', null);
    });
  }

  async function applicationsOf(projectId: string, customerId?: string) {
    const rows = await db
      .select()
      .from(financingApplications)
      .where(
        and(
          eq(financingApplications.subjectKind, 'project'),
          eq(financingApplications.subjectId, projectId),
          customerId ? eq(financingApplications.customerId, customerId) : undefined,
        ),
      )
      .orderBy(desc(financingApplications.createdAt))
      .limit(50);
    const now = clock.now().getTime();
    const due = rows.filter(
      (r) => r.status === 'approved' && r.offerExpiresAt && r.offerExpiresAt.getTime() <= now,
    );
    if (due.length === 0) return rows;
    for (const r of due) await expireIfDue(r.id);
    return applicationsOf(projectId, customerId);
  }

  async function ownApplication(customerId: string, projectId: string, id: string) {
    const [row] = await db
      .select()
      .from(financingApplications)
      .where(eq(financingApplications.id, id));
    if (!row || row.customerId !== customerId || row.subjectId !== projectId) throw notFound();
    return row;
  }

  /** Sends a submitted project application to the lender (after F4's commit). */
  async function send(app: Application, project: FinancedProject, actor: FinancingActor | null) {
    const contract = (await deps.milestones.ofProject(project.id))
      .filter((m) => m.status !== 'cancelled')
      .reduce((sum, m) => sum + m.amountPaise, 0n);
    return sendWith(
      app,
      { kind: 'project', ref: project.id, city: project.city, valuePaise: contract },
      actor,
    );
  }

  /**
   * Sends a submitted application with its consented purpose to the lender and records its
   * answer (after F4's commit): a project's, or a trade account's history (R2-20).
   */
  async function sendWith(
    app: Application,
    purpose: LendingApplication['purpose'],
    actor: FinancingActor | null,
  ) {
    // §8: always the lender the application was made for, never another one.
    const lender = lenderOf(app);
    if (!lender) throw unavailable();
    // The verified phone when the account has one; the lender's own journey asks otherwise.
    const phone = await deps.phoneOf(app.customerId);
    let answer: Awaited<ReturnType<LendingPartner['apply']>>;
    try {
      answer = await lender.apply({
        applicationId: app.id,
        product: app.product,
        amountPaise: app.amountPaise,
        tenureMonths: app.tenureMonths,
        borrower: { ref: app.customerId, phone },
        purpose,
      });
    } catch (error) {
      if (error instanceof LenderUnavailableError) throw unavailable();
      throw error;
    }
    return db.transaction(async (tx) => {
      const locked = await lockApplication(tx, app.id);
      const [row] = await tx
        .update(financingApplications)
        .set({
          partnerRef: answer.partnerRef,
          continueUrl: answer.continueUrl ?? null,
          // When the lender last received the consented data (working-capital-credit.md WC2).
          sharedAt: clock.now(),
          updatedAt: clock.now(),
        })
        .where(eq(financingApplications.id, app.id))
        .returning();
      if (locked.partnerRef === null) {
        await audit(tx, actor, 'financing.application.sent', app, {
          partnerRef: answer.partnerRef,
          fields: app.consentFields,
        });
      }
      return applyDecision(tx, row as Application, answer.decision, actor);
    });
  }

  /**
   * Asks the lender to pay a disbursal's account (a milestone's, or a trade credit checkout's);
   * a failure waits for the sweep. Never once the intent is paid, closed or about to close.
   */
  async function ask(d: Disbursal, on: LenderRef & { partnerRef: string }, opened?: OpenedIntent) {
    const { partnerRef } = on;
    const lender = lenderOf(on);
    if (!lender) return d;
    await db
      .update(financingDisbursals)
      .set({ askedAt: clock.now() })
      .where(eq(financingDisbursals.id, d.id));
    try {
      const intent = opened ?? (await deps.payments.intent(d.intentId));
      const left = intent.expiresAt.getTime() - clock.now().getTime();
      if (intent.status !== 'created' || left <= ASK_MARGIN_MS) {
        // Too late to pay into: its expiry (or its payment) settles the disbursal.
        deps.onError?.('lender not asked: the payment window is closing or closed', {
          disbursalId: d.id,
          intentStatus: intent.status,
        });
        return d;
      }
      const checkout = intent.checkout;
      const text = (key: string) => {
        const value = checkout[key];
        return typeof value === 'string' && value.trim() !== '' ? value : null;
      };
      const [accountNumber, ifsc, beneficiaryName] = [
        text('accountNumber'),
        text('ifsc'),
        text('beneficiaryName'),
      ];
      // Never ask a lender to pay an account we cannot name in full.
      if (!accountNumber || !ifsc || !beneficiaryName) {
        throw new Error('the milestone account has no complete transfer details');
      }
      const { disbursalRef } = await lender.disburse({
        disbursalId: d.id,
        partnerRef,
        amountPaise: d.amountPaise,
        // An escrow deposit names its own reference for the bank to match (bank-escrow.md).
        payee: { accountNumber, ifsc, beneficiaryName, reference: text('reference') ?? d.intentId },
      });
      const [row] = await db
        .update(financingDisbursals)
        .set({ partnerDisbursalRef: disbursalRef, updatedAt: clock.now() })
        .where(eq(financingDisbursals.id, d.id))
        .returning();
      return row as Disbursal;
    } catch (error) {
      // The lender (or Payments, for the account) is down or refused: the sweep asks again in
      // 15 minutes while the milestone waits, and the window's end lapses it (§7).
      deps.onError?.('lender disbursal not made', {
        disbursalId: d.id,
        error: error instanceof Error ? error.message : String(error),
      });
      return d;
    }
  }

  /** §3: the customer accepts the lender's key fact statement as shown (ownership checked). */
  async function acceptById(actor: FinancingActor, id: string, kfsVersion: string) {
    await expireIfDue(id);
    return db.transaction(async (tx) => {
      const app = await lockApplication(tx, id);
      if (app.status === 'accepted' && app.kfsVersion === kfsVersion) return app;
      if (app.status === 'expired') {
        throw new AppError('FINANCING_EXPIRED', 409, "The lender's offer has lapsed; apply again.");
      }
      if (app.status !== 'approved' || !app.kfs) {
        throw new AppError('INVALID_TRANSITION', 409, 'There is no approval to accept.');
      }
      if (app.kfs.version !== kfsVersion) {
        throw new AppError('KFS_CHANGED', 409, "The lender's terms changed; read them again.");
      }
      return move(tx, app, 'accepted', actor, { kfsAcceptedAt: clock.now(), kfsVersion });
    });
  }

  /** §3: the customer withdraws; never while a disbursal is on its way or paid. */
  async function withdrawById(actor: FinancingActor, id: string) {
    const row = await db.transaction(async (tx) => {
      const app = await lockApplication(tx, id, LINE_LOCK_WAIT_MS);
      if (app.status === 'withdrawn') return app;
      const inUse = (await disbursalsOf(tx, [app.id])).some(
        (d) => d.status === 'requested' || d.status === 'paid',
      );
      if (inUse) {
        throw new AppError(
          'FINANCING_IN_USE',
          409,
          'The lender has paid (or is paying) from this; contact the lender.',
        );
      }
      return move(tx, app, 'withdrawn', actor);
    });
    const lender = lenderOf(row);
    if (row.partnerRef && lender) {
      // The lender hears of it; a failure here leaves its application to lapse on its side.
      await lender.withdraw(row.partnerRef).catch(() => undefined);
    }
    return row;
  }

  // Trade credit (R2-20, trade-credit.md): the same applications, consent, KFS and disbursals.
  const core = {
    audit,
    lockApplication,
    moveDisbursal,
    disbursalsOf,
    sendWith,
    ask,
    acceptById,
    withdrawById,
    expireIfDue,
  };
  // Working capital (R3-08, working-capital-credit.md): the business line's second product.
  const wcProduct = workingCapitalProduct(deps.workingCapital, clock);
  const trade = createTradeCredit({
    db,
    clock,
    lenders,
    ports: deps.trade,
    core,
    workingCapital: deps.workingCapital ? wcProduct : undefined,
  });
  const workingCapital = createWorkingCapital({
    db,
    clock,
    lenders,
    ports: deps.workingCapital,
    core,
    lines: trade,
    product: wcProduct,
    onError: deps.onError,
    deadlineMs: deps.lenderDeadlineMs ?? LENDER_DEADLINE_MS,
  });

  return {
    /** Trade credit lines and their drawdowns at checkout (trade-credit.md). */
    trade,
    /** Contractors' working-capital lines (working-capital-credit.md), drawn as trade's. */
    workingCapital,
    /** Whether financing is offered at all (a lender takes new applications). */
    offered: () => lenders.current() !== null,
    /** The lender taking new applications (for a project, by its id: §8's routing). */
    lenderName: (key?: string) =>
      lenders.current(key ? { key } : undefined)?.provider.displayName ?? null,
    tenure,
    /** The lender instances, for the webhook route (§8). */
    lenders,

    /** §5: the customer's view of financing for their project. */
    async overview(customerId: string, projectId: string) {
      const project = await deps.projectService.ofCustomer(customerId, projectId);
      const rows = await applicationsOf(project.id, customerId);
      return {
        project,
        offered: lenders.current({ key: project.id }) !== null && project.status === 'contracted',
        unpaidPaise: project.status === 'contracted' ? await unpaidPaise(project) : 0n,
        applications: await viewsOf(rows),
      };
    },

    /** Ops' view of a project's applications and disbursals (`projects:read`). */
    async forStaff(projectId: string) {
      const project = await deps.projectService.get(projectId);
      return viewsOf(await applicationsOf(project.id));
    },

    /**
     * §5, F4: the consent is recorded and committed first; then the lender gets the consented
     * fields and its decision is recorded. One open application per project; applying again
     * with the same ask while the lender has not answered sends it again (the lender's call is
     * idempotent on the application).
     */
    async apply(
      actor: FinancingActor,
      projectId: string,
      input: {
        amountPaise: bigint;
        tenureMonths: number;
        consent: { accepted: boolean; version: string };
      },
    ): Promise<ApplicationView> {
      const project = await deps.projectService.ofCustomer(actor.id, projectId);
      // §8: the lender taking new applications for this project; kept on the application.
      const chosen = lenders.current({ key: project.id });
      if (!chosen) throw unavailable();
      if (project.status !== 'contracted') {
        throw new AppError('PROJECT_CLOSED', 409, 'Financing is for a project under contract.');
      }
      if (!input.consent.accepted || input.consent.version !== CONSENT_VERSION) {
        throw new AppError(
          'CONSENT_REQUIRED',
          422,
          'Agree to share these details with the lender to apply.',
        );
      }
      const range = tenure(project.id);
      if (
        !Number.isInteger(input.tenureMonths) ||
        input.tenureMonths < range.min ||
        input.tenureMonths > range.max
      ) {
        throw new AppError('FINANCING_TENURE', 422, `Choose ${range.min} to ${range.max} months.`);
      }
      const unpaid = await unpaidPaise(project);
      if (input.amountPaise <= 0n || input.amountPaise > unpaid) {
        throw new AppError(
          'FINANCING_AMOUNT',
          422,
          'Ask for at most what is left to pay on the project.',
          { unpaidPaise: unpaid.toString() },
        );
      }
      const existing = await applicationsOf(project.id);
      const open = existing.find((a) => OPEN.includes(a.status));
      if (open) {
        // A retry of the same ask the lender never received is sent again.
        const same =
          open.customerId === actor.id &&
          open.status === 'submitted' &&
          open.partnerRef === null &&
          open.amountPaise === input.amountPaise &&
          open.tenureMonths === input.tenureMonths;
        if (!same) {
          throw new AppError(
            'FINANCING_OPEN',
            409,
            'This project has an application in progress; withdraw it to apply again.',
          );
        }
        const sent = await send(open, project, actor);
        return (await viewsOf([sent]))[0]!;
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
              subjectKind: 'project',
              subjectId: project.id,
              product: 'project_loan',
              amountPaise: input.amountPaise,
              tenureMonths: input.tenureMonths,
              provider: chosen.provider.name,
              providerInstance: chosen.instance,
              status: 'submitted',
              consentVersion: CONSENT_VERSION,
              consentedAt: now,
              consentFields: [...CONSENT_FIELDS],
              version: 1,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          // F4: the consent, with what it covers, before anything leaves {Brand}.
          await audit(tx, actor, 'financing.application.consented', row!, {
            consentVersion: CONSENT_VERSION,
            fields: CONSENT_FIELDS,
            amountPaise: input.amountPaise.toString(),
            tenureMonths: input.tenureMonths,
          });
          return row as Application;
        });
      } catch (error) {
        if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
          throw new AppError('FINANCING_OPEN', 409, 'This project has an application in progress.');
        }
        throw error;
      }
      const sent = await send(app, project, actor);
      return (await viewsOf([sent]))[0]!;
    },

    /** §3: the customer accepts the lender's key fact statement as shown. */
    async accept(actor: FinancingActor, projectId: string, id: string, kfsVersion: string) {
      await ownApplication(actor.id, projectId, id);
      return (await viewsOf([await acceptById(actor, id, kfsVersion)]))[0]!;
    },

    /** §3: the customer withdraws; never while a disbursal is on its way or paid. */
    async withdraw(actor: FinancingActor, projectId: string, id: string) {
      await ownApplication(actor.id, projectId, id);
      return (await viewsOf([await withdrawById(actor, id)]))[0]!;
    },

    /**
     * F5: the accepted loan pays this milestone. The milestone's funding opens a virtual account
     * for it alone (Payments' bank transfer, no minimum for a lender); the disbursal is recorded
     * with the funding's commit; then the lender is asked to pay the account. A repeat returns
     * the same disbursal (and asks the lender again if it never answered).
     */
    async fundMilestone(actor: FinancingActor, projectId: string, milestoneId: string) {
      const project = await deps.projectService.ofCustomer(actor.id, projectId);
      const accepted = (await applicationsOf(project.id, actor.id)).find(
        (a) => a.status === 'accepted',
      );
      // §8: the loan's own lender pays, whatever takes new applications now.
      if (!lenderOf(accepted ?? { providerInstance: null })) throw unavailable();
      if (!accepted?.partnerRef) {
        throw new AppError(
          'FINANCING_NOT_ACCEPTED',
          409,
          "Accept your lender's approved loan before it pays a milestone.",
        );
      }
      const current = (await deps.milestones.ofProject(project.id)).find(
        (m) => m.id === milestoneId,
      );
      if (!current) throw new AppError('NOT_FOUND', 404, 'No such milestone.');
      if (current.status === 'funding' && current.fundMethod === 'lending_partner') {
        const [existing] = await db
          .select()
          .from(financingDisbursals)
          .where(eq(financingDisbursals.intentId, current.intentId ?? ''));
        if (existing) {
          const asked = existing.partnerDisbursalRef
            ? existing
            : await ask(existing, { ...accepted, partnerRef: accepted.partnerRef });
          return { milestone: current, disbursal: asked };
        }
      }
      // M1: checked on the basis the disbursal will carry (the fee and its GST included), before
      // anything is opened or a customer's open checkout is given up for it.
      const before = leftToUse(accepted.sanctionedPaise, await disbursalsOf(db, [accepted.id]));
      const needed = await deps.milestones.fundingPaise(project, current);
      if (before < needed) {
        throw insufficient(before);
      }
      const funding = await deps.milestones.prepareFunding(project, milestoneId, 'lending_partner');
      const amount = funding.intent.amountPaise;
      const intentId = funding.intent.intentId;
      let made: {
        milestone: FinancedMilestone;
        disbursal: Disbursal;
      };
      try {
        made = await db.transaction(async (tx) => {
          // The loan's row serialises requests for it: a repeat of this one finds its disbursal.
          const app = await lockApplication(tx, accepted.id);
          const [existing] = await tx
            .select()
            .from(financingDisbursals)
            .where(eq(financingDisbursals.intentId, intentId));
          if (existing) {
            const milestone = await deps.milestones.commitFunding(tx, project.id, funding, actor);
            return { milestone, disbursal: existing };
          }
          // Checked again under the lock: a withdrawal or another disbursal since.
          const left = leftToUse(app.sanctionedPaise, await disbursalsOf(tx, [app.id]));
          if (app.status !== 'accepted' || left < amount) throw insufficient(left);
          const milestone = await deps.milestones.commitFunding(tx, project.id, funding, actor);
          const [disbursal] = await tx
            .insert(financingDisbursals)
            .values({
              id: newId('fdb'),
              applicationId: app.id,
              milestoneId,
              intentId,
              holdId: funding.intent.holdId,
              amountPaise: amount,
              status: 'requested',
              createdAt: clock.now(),
              updatedAt: clock.now(),
            })
            .returning();
          await audit(tx, actor, 'financing.disbursal.requested', app, {
            disbursalId: disbursal!.id,
            milestoneId,
            amountPaise: amount.toString(),
          });
          return { milestone, disbursal: disbursal! };
        });
      } catch (error) {
        // H1: only an intent this request opened, and that the milestone does not hold, is given
        // up; one another request committed (a double submit) stays.
        const fresh = current.intentId !== intentId;
        if (fresh && isCode(error, 'FINANCING_INSUFFICIENT')) {
          const now = (await deps.milestones.ofProject(project.id)).find(
            (m) => m.id === milestoneId,
          );
          if (now?.intentId !== intentId) {
            await deps.payments.cancelIntent(intentId).catch(() => undefined);
          }
        }
        throw error;
      }
      const disbursal = made.disbursal.partnerDisbursalRef
        ? made.disbursal
        : await ask(
            made.disbursal,
            { ...accepted, partnerRef: accepted.partnerRef },
            funding.intent,
          );
      return { milestone: made.milestone, disbursal };
    },

    /**
     * §5: the lender's signed reports, each applied once by state, to the applications of the
     * instance they arrived at (§8; unset: the environment's default).
     */
    async onLenderEvents(
      events: Awaited<ReturnType<LendingPartner['parse']>>,
      from?: { instance: string | null; provider: LendingPartner },
    ) {
      const lender = from?.provider ?? lenders.of(null);
      if (!lender) return 0;
      const instance = from?.instance ?? null;
      const ofInstance =
        instance === null
          ? isNull(financingApplications.providerInstance)
          : eq(financingApplications.providerInstance, instance);
      let applied = 0;
      const toCancel: string[] = [];
      for (const event of events) {
        if (event.kind === 'decision') {
          const changed = await db.transaction(async (tx) => {
            // M2: matched by the lender's reference, or by our application id it echoes, so a
            // decision that outruns the commit of its reference is not lost.
            const [row] = await tx
              .select()
              .from(financingApplications)
              .where(
                and(
                  eq(financingApplications.provider, lender.name),
                  ofInstance,
                  event.applicationId
                    ? or(
                        eq(financingApplications.partnerRef, event.partnerRef),
                        eq(financingApplications.id, event.applicationId),
                      )
                    : eq(financingApplications.partnerRef, event.partnerRef),
                ),
              )
              .for('update');
            // Unknown: answered non-2xx so the lender sends it again.
            if (!row) {
              throw new AppError(
                'APPLICATION_UNKNOWN',
                409,
                'No application with that reference yet; send it again.',
              );
            }
            const after = await applyDecision(tx, row, event.decision, null);
            return after.status !== row.status;
          });
          if (changed) applied += 1;
          continue;
        }
        const failed = await db.transaction(async (tx) => {
          const [d] = await tx
            .select()
            .from(financingDisbursals)
            .where(eq(financingDisbursals.partnerDisbursalRef, event.disbursalRef))
            .for('update');
          if (!d || d.status !== 'requested') return null;
          // Only a disbursal of this instance's applications (§8).
          const [mine] = await tx
            .select({ id: financingApplications.id })
            .from(financingApplications)
            .where(and(eq(financingApplications.id, d.applicationId), ofInstance));
          if (!mine) return null;
          await moveDisbursal(tx, d, 'failed', { failureReason: event.reason });
          return d;
        });
        if (failed) {
          applied += 1;
          toCancel.push(failed.intentId);
        }
      }
      // F7: the failed disbursal's intent is given up, so the milestone returns to `pending`
      // when its expiry event arrives; a transfer after that is late and refunded to the lender.
      for (const intentId of toCancel) {
        await deps.payments.cancelIntent(intentId).catch(() => undefined);
      }
      return applied;
    },

    /** Payments' events move disbursals: the hold funded, or the window closed unpaid. */
    async applyEvent(tx: Tx, event: KnownEvent): Promise<void> {
      if (event.type !== 'payments.hold.held.v1' && event.type !== 'payments.intent.expired.v1') {
        return;
      }
      if (event.data.purpose !== 'milestone') return;
      const [d] = await tx
        .select()
        .from(financingDisbursals)
        .where(eq(financingDisbursals.holdId, event.data.holdId))
        .for('update');
      if (!d || d.status !== 'requested') return;
      await moveDisbursal(tx, d, event.type === 'payments.hold.held.v1' ? 'paid' : 'lapsed');
    },

    /**
     * §7: disbursals the lender never answered are asked again every 15 minutes while their
     * milestone waits; approvals past their offer lapse.
     */
    async sweep(): Promise<{
      asked: number;
      expired: number;
      decided: number;
      shared: number;
      told: number;
    }> {
      const now = clock.now();
      const due = new Date(now.getTime() - ASK_AGAIN_MS);
      const unasked = await db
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
        .where(
          and(
            eq(financingDisbursals.status, 'requested'),
            isNull(financingDisbursals.partnerDisbursalRef),
            or(isNull(financingDisbursals.askedAt), lte(financingDisbursals.askedAt, due)),
          ),
        )
        .orderBy(sql`${financingDisbursals.askedAt} asc nulls first`)
        .limit(SWEEP_BATCH);
      let asked = 0;
      for (const { d, partnerRef, providerInstance } of unasked) {
        if (!partnerRef) continue;
        const after = await ask(d, { partnerRef, providerInstance });
        if (after.partnerDisbursalRef) asked += 1;
      }
      const lapsing = await db
        .select({ id: financingApplications.id })
        .from(financingApplications)
        .where(
          and(
            eq(financingApplications.status, 'approved'),
            lte(financingApplications.offerExpiresAt, now),
          ),
        )
        .limit(SWEEP_BATCH);
      for (const { id } of lapsing) await expireIfDue(id);
      // M2: a submitted application the lender has had for a while is asked about, in case its
      // decision's webhook never came.
      const waiting = await db
        .select()
        .from(financingApplications)
        .where(
          and(
            eq(financingApplications.status, 'submitted'),
            sql`${financingApplications.partnerRef} is not null`,
            lte(financingApplications.updatedAt, new Date(now.getTime() - POLL_AFTER_MS)),
          ),
        )
        .orderBy(asc(financingApplications.updatedAt))
        .limit(SWEEP_BATCH);
      let polled = 0;
      for (const app of waiting) {
        // §8: asked of the lender it was sent to; one whose instance is gone waits.
        const lender = lenderOf(app);
        if (!lender) continue;
        let decision: Decision;
        try {
          decision = await lender.status(app.partnerRef!);
        } catch (error) {
          deps.onError?.('lender status not read', {
            applicationId: app.id,
            error: error instanceof Error ? error.message : String(error),
          });
          continue;
        }
        await db.transaction(async (tx) => {
          const row = await lockApplication(tx, app.id);
          const after = await applyDecision(tx, row, decision, null);
          // Asked again no sooner than the poll interval when it is still pending.
          if (after.status === row.status) {
            await tx
              .update(financingApplications)
              .set({ updatedAt: clock.now() })
              .where(eq(financingApplications.id, app.id));
          } else {
            polled += 1;
          }
        });
      }
      // WC2: working-capital summaries due again, and withdrawals the lender has not heard of.
      const { shared, told } = await workingCapital.sweep();
      return { asked, expired: lapsing.length, decided: polled, shared, told };
    },
  };
}

export type Financing = ReturnType<typeof createFinancing>;
