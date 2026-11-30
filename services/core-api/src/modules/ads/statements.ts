// Monthly ad statements (docs/design/sponsored-placement.md §5, A8): each IST month's counted
// clicks of a seller, summed per campaign, with 18% GST; Payments issues the tax invoice and
// recovers it from the seller's payouts (§6). A statement Payments did not answer waits and is
// sent again, under the same id, so it is never invoiced twice. A month is written only from the
// 4th IST day of the next (`STATEMENT_GRACE_DAYS`), so late clicks and Ops' voids land first.
import { writeAudit } from '@platform/db-kit';
import { newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import type { AdsActor } from './campaigns';
import {
  lastDueMonth,
  monthName,
  previousMonth,
  statementLock,
  statementOfLines,
  type StatementLine,
} from './rules';
import { adsCampaigns, adsClicks, adsStatements, type AdStatement } from './schema';

/** What Payments is asked to invoice for a statement. */
export interface AdInvoiceRequest {
  /** The statement (`adi_…`): one invoice per statement. */
  statementRef: string;
  /** The seller's organisation, Payments' payee. */
  payeeRef: string;
  month: string;
  clicks: number;
  taxablePaise: bigint;
  gstPaise: bigint;
  description: string;
  /**
   * The seller as its registration has it (R3-18): the recipient's legal name, GSTIN and address
   * on its B2B invoice, which the IRP needs when e-invoicing applies; absent when unregistered.
   */
  buyer?: AdBuyer | undefined;
}

/** A registered seller's legal name, GSTIN and registered address (with its PIN code). */
export interface AdBuyer {
  legalName: string;
  gstin: string;
  address: string;
}

/** Payments' ad invoices (§6), through core-api's client; a fake in tests. */
export interface AdInvoiceGateway {
  issue(request: AdInvoiceRequest): Promise<{ invoiceId: string; number: string }>;
  /** What Payments has recovered of each statement's invoice so far. */
  standing(
    statementRefs: readonly string[],
  ): Promise<ReadonlyMap<string, { recoveredPaise: bigint; status: 'open' | 'recovered' }>>;
}

/** Months, the newest due one first, that a run still writes statements for. */
const MONTHS_BACK = 3;
const SEND_BATCH = 50;
/** The statement job's own runs. */
const SYSTEM: AdsActor = { type: 'system', id: 'ads.statements' };

const auditActor = (actor: AdsActor) => ({
  actor: actor.type === 'system' ? { type: 'system' as const } : { type: actor.type, id: actor.id },
  ...(actor.requestId ? { requestId: actor.requestId } : {}),
});

export function createStatements(deps: {
  db: Db;
  clock: Clock;
  invoices: AdInvoiceGateway | undefined;
  /** The seller's registration (Network); unset (tools, tests): invoices without its details. */
  buyers?: ((sellerOrgId: string) => Promise<AdBuyer | null>) | undefined;
  logger?: Logger | false | undefined;
}) {
  const { db, clock } = deps;

  /** The months a run writes statements for: the newest due one (§5's grace) and a few before. */
  function closedMonths(): string[] {
    const months = [lastDueMonth(clock.now())];
    while (months.length < MONTHS_BACK) months.push(previousMonth(months[months.length - 1]!));
    return months;
  }

  /** A8: the month's lines for a seller, from its counted clicks. */
  async function linesOf(tx: Tx, sellerOrgId: string, month: string): Promise<StatementLine[]> {
    const rows = await tx
      .select({
        campaignId: adsClicks.campaignId,
        name: adsCampaigns.name,
        clicks: sql<number>`count(*)::int`,
        taxable: sql<string>`sum(${adsClicks.pricePaise})::text`,
      })
      .from(adsClicks)
      .innerJoin(adsCampaigns, eq(adsCampaigns.id, adsClicks.campaignId))
      .where(
        and(
          eq(adsClicks.sellerOrgId, sellerOrgId),
          eq(adsClicks.outcome, 'counted'),
          gte(adsClicks.day, `${month}-01`),
          lte(adsClicks.day, `${month}-31`),
        ),
      )
      .groupBy(adsClicks.campaignId, adsCampaigns.name);
    return rows.map((row) => ({
      campaignId: row.campaignId,
      name: row.name,
      clicks: row.clicks,
      taxablePaise: BigInt(row.taxable),
    }));
  }

  /** Writes the statements a due month still lacks; how many were written. */
  async function writeDue(actor: AdsActor): Promise<number> {
    const months = closedMonths();
    const monthOf = sql<string>`substr(${adsClicks.day}, 1, 7)`;
    // A range of days, which the (seller, day) index of counted clicks serves; never a function
    // of the day, which would read every click each run.
    const due = await db
      .selectDistinct({ sellerOrgId: adsClicks.sellerOrgId, month: monthOf })
      .from(adsClicks)
      .where(
        and(
          eq(adsClicks.outcome, 'counted'),
          gte(adsClicks.day, `${months[months.length - 1]!}-01`),
          lte(adsClicks.day, `${months[0]!}-31`),
        ),
      );
    let written = 0;
    for (const { sellerOrgId, month } of due) {
      const inserted = await db.transaction(async (tx) => {
        // Ops' void of a day of this month waits, or is waited for: the lines read are final.
        const monthLock = statementLock(sellerOrgId, month);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${monthLock}, 0))`);
        const [known] = await tx
          .select({ id: adsStatements.id })
          .from(adsStatements)
          .where(and(eq(adsStatements.sellerOrgId, sellerOrgId), eq(adsStatements.month, month)));
        if (known) return false;
        const amounts = statementOfLines(await linesOf(tx, sellerOrgId, month));
        if (amounts.taxablePaise === 0n) return false;
        const [row] = await tx
          .insert(adsStatements)
          .values({
            id: newId('adi'),
            sellerOrgId,
            month,
            clicks: amounts.clicks,
            taxablePaise: amounts.taxablePaise,
            gstPaise: amounts.gstPaise,
            totalPaise: amounts.totalPaise,
            lines: amounts.lines.map((l) => ({ ...l, taxablePaise: l.taxablePaise.toString() })),
            status: 'pending',
            createdAt: clock.now(),
          })
          .onConflictDoNothing()
          .returning();
        if (!row) return false;
        await writeAudit(
          tx,
          {
            ...auditActor(actor),
            action: 'ads.statement.written',
            aggregate: { type: 'ad_statement', id: row.id },
            after: {
              sellerOrgId,
              month,
              clicks: row.clicks,
              taxablePaise: String(row.taxablePaise),
            },
          },
          clock,
        );
        return true;
      });
      if (inserted) written += 1;
    }
    return written;
  }

  /** Asks Payments for the statement's invoice; a failure leaves it pending for the next run. */
  async function send(statement: AdStatement, actor: AdsActor): Promise<boolean> {
    if (!deps.invoices) return false;
    const when = monthName(statement.month);
    try {
      const buyer = deps.buyers ? await deps.buyers(statement.sellerOrgId) : null;
      const invoice = await deps.invoices.issue({
        statementRef: statement.id,
        payeeRef: statement.sellerOrgId,
        month: statement.month,
        clicks: statement.clicks,
        taxablePaise: statement.taxablePaise,
        gstPaise: statement.gstPaise,
        description: `Sponsored placement: ${statement.clicks} clicks in ${when}`,
        ...(buyer ? { buyer } : {}),
      });
      await db.transaction(async (tx) => {
        await tx
          .update(adsStatements)
          .set({
            status: 'issued',
            invoiceId: invoice.invoiceId,
            invoiceNumber: invoice.number,
            issuedAt: clock.now(),
          })
          .where(and(eq(adsStatements.id, statement.id), eq(adsStatements.status, 'pending')));
        await writeAudit(
          tx,
          {
            ...auditActor(actor),
            action: 'ads.statement.issued',
            aggregate: { type: 'ad_statement', id: statement.id },
            after: { invoiceId: invoice.invoiceId, number: invoice.number },
          },
          clock,
        );
      });
      return true;
    } catch (error) {
      if (deps.logger) {
        deps.logger.warn({ err: error, statementId: statement.id }, 'ad invoice not issued yet');
      }
      return false;
    }
  }

  return {
    /**
     * §5: writes the due months' statements and sends every pending one to Payments; audited as
     * the job's, or as the staff member's who ran it (`POST /admin/ads/statements/issue`).
     */
    async issueDue(
      actor: AdsActor = SYSTEM,
    ): Promise<{ written: number; issued: number; pending: number }> {
      const written = await writeDue(actor);
      const pending = await db
        .select()
        .from(adsStatements)
        .where(eq(adsStatements.status, 'pending'))
        .orderBy(asc(adsStatements.createdAt))
        .limit(SEND_BATCH);
      let issued = 0;
      for (const statement of pending) if (await send(statement, actor)) issued += 1;
      return { written, issued, pending: pending.length - issued };
    },

    /** A seller's statements, newest first. */
    ofSeller: (sellerOrgId: string) =>
      db
        .select()
        .from(adsStatements)
        .where(eq(adsStatements.sellerOrgId, sellerOrgId))
        .orderBy(desc(adsStatements.month))
        .limit(36),

    /** What Payments recovered of these statements' invoices; null when it cannot say now. */
    async standing(statements: readonly AdStatement[]) {
      const refs = statements.filter((s) => s.status === 'issued').map((s) => s.id);
      if (!deps.invoices || refs.length === 0) return null;
      try {
        return await deps.invoices.standing(refs);
      } catch {
        return null;
      }
    },
  };
}

export type Statements = ReturnType<typeof createStatements>;
