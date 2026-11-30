// E-invoicing's flow (docs/design/adaptability.md §4.4, D-ADAPT-6). The number is taken as today
// (I1); an invoice that needs an IRN is issued `pending`, and its PDF and its listing to the
// recipient wait. The job builds the payload under the schema version in force at the invoice's
// date and registers it: the IRN, acknowledgement and signed QR code are kept on the invoice
// (`registered`); a refusal makes it `failed`, on Finance's queue with the IRP's reason, and it is
// sent again only when Finance retries it. An outage, or no provider configured, keeps it pending
// and tries again with backoff (fail closed: never sent without its IRN). The IRP refuses a second
// registration of a document (2150): its registration is then fetched by the document's details,
// so a lost answer never leaves an invoice without the IRN the IRP gave it. Cancelling is the
// IRP's within 24 hours of the acknowledgement; after that the correction is a credit note.
// Providers from the console (adaptability.md §8, R3-32): a document's first attempt goes to the
// instance taking new work and records it; its later attempts, a duplicate's look-up and its
// cancellation stay with that instance (or the environment's adapter), never another.
import { AppError, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { staticProviderSet, type ProviderSet } from '@platform/kernel/providers';
import type { Db } from '@platform/outbox';
import { and, asc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { einvoiceRequests, invoices, type EInvoiceStatus } from '../db/schema';
import { audit, SYSTEM, type Actor } from '../holds/shared';
import { linesOf, type Invoice } from '../invoices/invoices';
import type { SettingsReader } from '../settings';
import { EINVOICE_KEYS, pastReportingWindow, reportingWindowOf } from './applicability';
import { docTypeOf, einvoiceDocumentOf } from './document';
import { EInvoiceDataError, irpDate, payloadFor, type IrpPayload } from './payload';
import {
  CANCEL_WINDOW_MS,
  EInvoiceRefusal,
  EInvoiceUnavailable,
  IRN_NOT_ACTIVE,
  type CancelReason,
  type DocumentRef,
  type EInvoiceProvider,
  type IrnRegistration,
} from './types';

export type EInvoiceRequest = typeof einvoiceRequests.$inferSelect;

/** An invoice with where it stands at the IRP. */
export interface EInvoiceEntry {
  invoice: Invoice;
  request: EInvoiceRequest | null;
}

export type AttemptOutcome = 'registered' | 'failed' | 'waiting' | 'skipped';

/** While one attempt runs, no other takes the same invoice. */
const LEASE_MS = 5 * 60_000;
/** After an outage, the next attempt waits this long (the last value from then on). */
const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 3_600_000, 3 * 3_600_000, 6 * 3_600_000];
const MAX_MESSAGE = 1000;
/** Finance's queue lists at most this many documents. */
const QUEUE_LIMIT = 200;

const backoff = (attempts: number) =>
  BACKOFF_MS[Math.min(Math.max(attempts, 1), BACKOFF_MS.length) - 1]!;

const notFound = () => new AppError('NOT_FOUND', 404, 'Invoice not found.');

/** A registered party as Network has it (core-api): its e-invoice's recipient details. */
export interface PartyRegistration {
  legalName: string;
  gstin: string;
  address: string;
}

/** Reads an organisation's registration from core-api; null when it has none. */
export type RegistrationReader = (orgRef: string) => Promise<PartyRegistration | null>;

const ORG_REF = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;

export function createEInvoiceService(deps: {
  db: Db;
  clock: Clock;
  /** The configured adapter; none: applicable documents wait (EINVOICE_PROVIDER_MISSING). */
  provider?: EInvoiceProvider | undefined;
  /** The instances over it (§8); unset: the configured adapter alone. */
  providers?: ProviderSet<EInvoiceProvider> | undefined;
  settings: SettingsReader;
  /**
   * The recipient's registration where the invoice holds no name or address (a commission invoice
   * to a registered payee whose release named none, §4.4.1); unset: such a document is refused.
   */
  registrations?: RegistrationReader | undefined;
  logger?: Logger | false | undefined;
}) {
  const { db, clock, settings } = deps;
  const providers = deps.providers ?? staticProviderSet('einvoice', deps.provider, (p) => p.name);

  async function invoiceOf(id: string): Promise<Invoice | undefined> {
    const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
    return row;
  }

  async function requestOf(id: string): Promise<EInvoiceRequest | null> {
    const [row] = await db
      .select()
      .from(einvoiceRequests)
      .where(eq(einvoiceRequests.invoiceId, id));
    return row ?? null;
  }

  /**
   * §8: the provider a document's attempts go to: the one it was first sent through, else the
   * instance taking new work now, recorded on its request. Null: none can take it now (it waits).
   */
  async function providerFor(invoiceId: string): Promise<EInvoiceProvider | null> {
    const request = await requestOf(invoiceId);
    if (request?.provider) return providers.of(request.providerInstance);
    const chosen = providers.current({ key: invoiceId });
    if (!chosen) return null;
    await db
      .update(einvoiceRequests)
      .set({
        provider: chosen.provider.name,
        providerInstance: chosen.instance,
        updatedAt: clock.now(),
      })
      .where(and(eq(einvoiceRequests.invoiceId, invoiceId), isNull(einvoiceRequests.provider)));
    return chosen.provider;
  }

  /** Takes the invoice for one attempt (its request row made on the first); null: not due. */
  async function claim(invoiceId: string): Promise<number | null> {
    const now = clock.now();
    await db
      .insert(einvoiceRequests)
      .values({ invoiceId, attempts: 0, nextAttemptAt: now, createdAt: now, updatedAt: now })
      .onConflictDoNothing();
    const [row] = await db
      .update(einvoiceRequests)
      .set({
        attempts: sql`${einvoiceRequests.attempts} + 1`,
        nextAttemptAt: new Date(now.getTime() + LEASE_MS),
        updatedAt: now,
      })
      .where(
        and(eq(einvoiceRequests.invoiceId, invoiceId), lte(einvoiceRequests.nextAttemptAt, now)),
      )
      .returning({ attempts: einvoiceRequests.attempts });
    return row?.attempts ?? null;
  }

  /** The IRP's answer kept on the invoice, once; the request done. */
  async function registered(
    invoice: Invoice,
    registration: IrnRegistration,
    version: string,
    provider: EInvoiceProvider,
  ): Promise<AttemptOutcome> {
    const now = clock.now();
    await db.transaction(async (tx) => {
      const [row] = await tx
        .update(invoices)
        .set({
          einvoiceStatus: 'registered',
          irn: registration.irn,
          irnAckNo: registration.ackNo,
          irnAckAt: registration.ackAt,
          signedQr: registration.signedQr,
        })
        .where(and(eq(invoices.id, invoice.id), eq(invoices.einvoiceStatus, 'pending')))
        .returning({ id: invoices.id });
      if (!row) return;
      await tx
        .update(einvoiceRequests)
        .set({
          provider: provider.name,
          schemaVersion: version,
          nextAttemptAt: null,
          errorCode: null,
          errorMessage: null,
          signedInvoice: registration.signedInvoice,
          updatedAt: now,
        })
        .where(eq(einvoiceRequests.invoiceId, invoice.id));
      await audit(
        tx,
        SYSTEM,
        'einvoice.registered',
        { type: 'invoice', id: invoice.id },
        { number: invoice.number, irn: registration.irn, ackNo: registration.ackNo },
        clock,
      );
    });
    return 'registered';
  }

  /** Refused (by the IRP, or before it, by the data): on Finance's queue, never sent. */
  async function failed(
    invoice: Invoice,
    code: string,
    message: string,
    version: string | null,
    provider: EInvoiceProvider,
  ): Promise<AttemptOutcome> {
    const now = clock.now();
    await db.transaction(async (tx) => {
      const [row] = await tx
        .update(invoices)
        .set({ einvoiceStatus: 'failed' })
        .where(and(eq(invoices.id, invoice.id), eq(invoices.einvoiceStatus, 'pending')))
        .returning({ id: invoices.id });
      if (!row) return;
      await tx
        .update(einvoiceRequests)
        .set({
          provider: provider.name,
          schemaVersion: version,
          nextAttemptAt: null,
          errorCode: code,
          errorMessage: message.slice(0, MAX_MESSAGE),
          updatedAt: now,
        })
        .where(eq(einvoiceRequests.invoiceId, invoice.id));
      await audit(
        tx,
        SYSTEM,
        'einvoice.refused',
        { type: 'invoice', id: invoice.id },
        { number: invoice.number, code, message: message.slice(0, MAX_MESSAGE) },
        clock,
      );
    });
    if (deps.logger) {
      deps.logger.warn({ invoiceId: invoice.id, code }, 'e-invoice refused; on Finance’s queue');
    }
    return 'failed';
  }

  /** Not now (an outage, no provider, settings unreadable): pending, tried again later. */
  async function waiting(
    invoice: Invoice,
    attempts: number,
    code: string,
    message: string,
    provider?: EInvoiceProvider,
  ): Promise<AttemptOutcome> {
    const now = clock.now();
    await db
      .update(einvoiceRequests)
      .set({
        // A document already sent through a provider keeps it (§8).
        ...(provider ? { provider: provider.name } : {}),
        nextAttemptAt: new Date(now.getTime() + backoff(attempts)),
        errorCode: code,
        errorMessage: message.slice(0, MAX_MESSAGE),
        updatedAt: now,
      })
      .where(eq(einvoiceRequests.invoiceId, invoice.id));
    if (deps.logger) {
      deps.logger.warn({ invoiceId: invoice.id, code, attempts }, 'e-invoice waits; retried later');
    }
    return 'waiting';
  }

  const unavailableCode = (error: unknown) =>
    error instanceof EInvoiceUnavailable
      ? error.code
      : error instanceof AppError
        ? error.code
        : 'IRP_UNAVAILABLE';
  const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

  /**
   * The IRP has the document already: its registration, by the document's details, else (after
   * two days, NIC's 2283) by the IRN the duplicate named. Without the IRP's signed QR code it is
   * not taken as registered (the invoice prints it, Rule 48(4)): refused, naming the IRN.
   */
  async function duplicate(
    invoice: Invoice,
    refusal: EInvoiceRefusal,
    ref: DocumentRef,
    version: string,
    attempts: number,
    provider: EInvoiceProvider,
  ): Promise<AttemptOutcome> {
    const named = refusal.duplicateOf;
    let found: IrnRegistration | null;
    try {
      found = refusal.existing ?? (await provider.fetch(named ? { ...ref, irn: named.irn } : ref));
    } catch (error) {
      if (error instanceof EInvoiceRefusal) {
        const code = `IRP_${error.errors[0]?.code ?? 'REFUSED'}`;
        return failed(invoice, code, error.message, version, provider);
      }
      return waiting(invoice, attempts, unavailableCode(error), messageOf(error), provider);
    }
    if (found && !found.cancelledAt) return registered(invoice, found, version, provider);
    const state = found?.cancelledAt ? 'cancelled' : 'whose signed QR code it gave no more';
    const which = named
      ? ` The IRP has IRN ${named.irn} (acknowledgement ${named.ackNo}, ${named.ackAt.toISOString()}), ${state}.`
      : '';
    return failed(
      invoice,
      found?.cancelledAt ? 'IRP_DUPLICATE_CANCELLED' : 'IRP_DUPLICATE_NOT_FOUND',
      `${refusal.message}.${which}`,
      version,
      provider,
    );
  }

  /**
   * The recipient's name and address where the invoice holds none (§4.4.1): those Network gave on
   * an earlier attempt, else read now from core-api and kept on the request, only under the
   * invoice's own GSTIN. Undefined without them: the payload names what is missing.
   */
  async function buyerOf(
    invoice: Invoice,
  ): Promise<{ legalName: string; address: string } | undefined> {
    if (invoice.recipientName && invoice.recipientAddress) return undefined;
    const request = await requestOf(invoice.id);
    if (request?.buyerName && request.buyerAddress) {
      return { legalName: request.buyerName, address: request.buyerAddress };
    }
    const registrations = deps.registrations;
    if (!registrations || !invoice.recipientGstin || !ORG_REF.test(invoice.recipientRef)) {
      return undefined;
    }
    const found = await registrations(invoice.recipientRef);
    if (!found || found.gstin !== invoice.recipientGstin) return undefined;
    await db
      .update(einvoiceRequests)
      .set({ buyerName: found.legalName, buyerAddress: found.address, updatedAt: clock.now() })
      .where(eq(einvoiceRequests.invoiceId, invoice.id));
    return { legalName: found.legalName, address: found.address };
  }

  /** One attempt at registering an invoice that waits for its IRN. */
  async function attempt(invoiceId: string): Promise<AttemptOutcome> {
    const attempts = await claim(invoiceId);
    if (attempts === null) return 'skipped';
    const invoice = await invoiceOf(invoiceId);
    if (!invoice || invoice.einvoiceStatus !== 'pending') return 'skipped';
    const provider = await providerFor(invoiceId);
    if (!provider) {
      return waiting(
        invoice,
        attempts,
        'EINVOICE_PROVIDER_MISSING',
        'No e-invoicing provider is configured; the document waits for one.',
      );
    }
    let version: string;
    let windowDays: number;
    try {
      version = await settings.text(EINVOICE_KEYS.schemaVersion, invoice.issuedAt);
      windowDays = reportingWindowOf(
        await settings.rows([EINVOICE_KEYS.reportingWindowDays], invoice.issuedAt),
      );
    } catch (error) {
      return waiting(invoice, attempts, unavailableCode(error), messageOf(error), provider);
    }
    // TC-08: past the IRP's reporting window it would be refused; it is refused here instead,
    // never sent, and on Finance's queue (a credit note and a new invoice; CA to confirm). Only on
    // the first attempt: a later one may follow an attempt the IRP registered but whose answer was
    // lost, and the IRP's duplicate answer then recovers the IRN (§4.4.1).
    // FG-06: the window is the platform's turnover, so a supplier's document goes to the IRP, which
    // refuses one past the supplier's own window (seller-invoicing.md §3.3).
    if (
      attempts === 1 &&
      invoice.issuerRef === null &&
      pastReportingWindow(windowDays, invoice.issuedAt, clock.now())
    ) {
      return failed(
        invoice,
        'EINVOICE_WINDOW_PASSED',
        `The invoice is more than ${windowDays} days old (tax.einvoice.reporting_window_days): the IRP no longer takes it. Ask the CA how to correct it.`,
        version,
        provider,
      );
    }
    let buyer: { legalName: string; address: string } | undefined;
    try {
      buyer = await buyerOf(invoice);
    } catch (error) {
      // core-api could not be asked: an outage like the IRP's, tried again later.
      return waiting(invoice, attempts, 'REGISTRATION_UNAVAILABLE', messageOf(error), provider);
    }
    let payload: IrpPayload;
    try {
      const lines = (await linesOf(db, [invoice.id])).get(invoice.id) ?? [];
      const original = invoice.originalInvoiceId
        ? await invoiceOf(invoice.originalInvoiceId)
        : undefined;
      payload = payloadFor(version, einvoiceDocumentOf({ invoice, lines, original, buyer }));
    } catch (error) {
      if (error instanceof EInvoiceDataError) {
        return failed(invoice, error.code, error.message, version, provider);
      }
      throw error;
    }
    const ref: DocumentRef = {
      gstin: invoice.issuerGstin,
      docType: payload.DocDtls.Typ,
      docNo: payload.DocDtls.No,
      docDate: payload.DocDtls.Dt,
    };
    try {
      const registration = await provider.register(payload, { gstin: ref.gstin });
      return registered(invoice, registration, version, provider);
    } catch (error) {
      if (error instanceof EInvoiceRefusal) {
        if (error.duplicate) return duplicate(invoice, error, ref, version, attempts, provider);
        const code = `IRP_${error.errors[0]?.code ?? 'REFUSED'}`;
        return failed(invoice, code, error.message, version, provider);
      }
      return waiting(invoice, attempts, unavailableCode(error), messageOf(error), provider);
    }
  }

  /**
   * When the IRP cancelled this invoice's IRN, as it says now through the provider that
   * registered it (§8); null when it does not.
   */
  async function cancelledAtIrp(
    invoice: Invoice,
    provider: EInvoiceProvider,
  ): Promise<Date | null> {
    try {
      const found = await provider.fetch({
        gstin: invoice.issuerGstin,
        docType: docTypeOf(invoice.kind),
        docNo: invoice.number,
        docDate: irpDate(invoice.issuedAt),
        irn: invoice.irn ?? undefined,
      });
      return found?.irn === invoice.irn && found.cancelledAt ? found.cancelledAt : null;
    } catch {
      return null;
    }
  }

  async function entry(invoiceId: string): Promise<EInvoiceEntry> {
    const invoice = await invoiceOf(invoiceId);
    if (!invoice) throw notFound();
    return { invoice, request: await requestOf(invoiceId) };
  }

  return {
    attempt,

    /** The job: every pending document whose attempt is due, oldest first. */
    async processPending(limit = 20): Promise<number> {
      const now = clock.now();
      const due = await db
        .select({ id: invoices.id })
        .from(invoices)
        .leftJoin(einvoiceRequests, eq(einvoiceRequests.invoiceId, invoices.id))
        .where(
          and(
            eq(invoices.einvoiceStatus, 'pending'),
            or(isNull(einvoiceRequests.invoiceId), lte(einvoiceRequests.nextAttemptAt, now)),
          ),
        )
        .orderBy(asc(invoices.issuedAt))
        .limit(limit);
      let done = 0;
      for (const { id } of due) {
        // One document's unexpected error (a database blip mid-attempt) holds up neither the
        // others nor the jobs after this one; its lease lapses and it is tried again.
        try {
          if ((await attempt(id)) !== 'skipped') done += 1;
        } catch (error) {
          if (deps.logger) {
            deps.logger.error({ err: error, invoiceId: id }, 'e-invoice attempt failed');
          }
        }
      }
      return done;
    },

    /**
     * Finance's queue (§4.4): the documents waiting for their IRN (`pending`, with the last
     * outage's reason) and those the IRP refused (`failed`, with its reason), oldest first.
     */
    async queue(status?: 'pending' | 'failed'): Promise<EInvoiceEntry[]> {
      const statuses: EInvoiceStatus[] = status ? [status] : ['pending', 'failed'];
      const rows = await db
        .select({ invoice: invoices, request: einvoiceRequests })
        .from(invoices)
        .leftJoin(einvoiceRequests, eq(einvoiceRequests.invoiceId, invoices.id))
        .where(inArray(invoices.einvoiceStatus, statuses))
        .orderBy(asc(invoices.issuedAt), asc(invoices.number))
        .limit(QUEUE_LIMIT);
      return rows;
    },

    entry,

    /**
     * Finance sends a refused document again, once its cause is put right (at the IRP, or in the
     * settings and records the payload is built from); audited with the reason it had.
     */
    async retry(invoiceId: string, actor: Actor): Promise<EInvoiceEntry> {
      const before = await entry(invoiceId);
      if (before.invoice.einvoiceStatus !== 'failed') {
        throw new AppError(
          'EINVOICE_NOT_FAILED',
          409,
          'Only a document the IRP refused is sent again.',
          { status: before.invoice.einvoiceStatus },
        );
      }
      const now = clock.now();
      await db.transaction(async (tx) => {
        const [row] = await tx
          .update(invoices)
          .set({ einvoiceStatus: 'pending' })
          .where(and(eq(invoices.id, invoiceId), eq(invoices.einvoiceStatus, 'failed')))
          .returning({ id: invoices.id });
        if (!row) return;
        await tx
          .update(einvoiceRequests)
          .set({
            attempts: 0,
            nextAttemptAt: now,
            errorCode: null,
            errorMessage: null,
            // §4.4.1: the recipient's registration is read again from Network, as it is now.
            buyerName: null,
            buyerAddress: null,
            updatedAt: now,
          })
          .where(eq(einvoiceRequests.invoiceId, invoiceId));
        await audit(
          tx,
          actor,
          'einvoice.retried',
          { type: 'invoice', id: invoiceId },
          {
            number: before.invoice.number,
            previousCode: before.request?.errorCode ?? null,
            previousMessage: before.request?.errorMessage ?? null,
          },
          clock,
        );
      });
      await attempt(invoiceId);
      return entry(invoiceId);
    },

    /**
     * Cancels a registered IRN within the IRP's 24 hours (its reason codes); after that the
     * correction is a credit note. The invoice stays, `cancelled`, its IRN kept; the books are
     * Finance's to correct.
     */
    async cancel(
      invoiceId: string,
      input: { reason: CancelReason; remark: string },
      actor: Actor,
    ): Promise<EInvoiceEntry> {
      const { invoice, request } = await entry(invoiceId);
      if (invoice.einvoiceStatus === 'cancelled') return { invoice, request };
      if (invoice.einvoiceStatus !== 'registered' || !invoice.irn || !invoice.irnAckAt) {
        throw new AppError('EINVOICE_NOT_REGISTERED', 409, 'This invoice has no IRN to cancel.');
      }
      const now = clock.now();
      if (now.getTime() - invoice.irnAckAt.getTime() > CANCEL_WINDOW_MS) {
        throw new AppError(
          'EINVOICE_CANCEL_WINDOW_CLOSED',
          409,
          'The IRP cancels an IRN only within 24 hours of its acknowledgement; issue a credit note instead.',
          { ackAt: invoice.irnAckAt.toISOString() },
        );
      }
      // §8: through the provider that registered it, never another.
      const pinned = request?.providerInstance ?? null;
      const provider = providers.of(pinned);
      if (!provider) {
        throw new AppError(
          'EINVOICE_PROVIDER_MISSING',
          503,
          pinned
            ? `The provider instance ${pinned} that registered this IRN is not in force.`
            : 'No e-invoicing provider is configured.',
        );
      }
      if (request?.provider && request.provider !== provider.name) {
        throw new AppError(
          'EINVOICE_PROVIDER_CHANGED',
          409,
          `The IRN was registered through ${request.provider}, which is no longer configured.`,
        );
      }
      let cancelledAt: Date;
      let recovered = false;
      try {
        const done = await provider.cancel({
          gstin: invoice.issuerGstin,
          irn: invoice.irn,
          reason: input.reason,
          remark: input.remark,
        });
        cancelledAt = done.cancelledAt;
      } catch (error) {
        if (!(error instanceof EInvoiceRefusal)) {
          throw new AppError('EINVOICE_UNAVAILABLE', 503, 'The IRP cannot be reached; try again.');
        }
        // "Not active": an earlier cancellation whose answer was lost. The IRP's own record of
        // it is taken, once it shows this IRN cancelled; anything else stays refused.
        const earlier = error.errors.some((e) => e.code === IRN_NOT_ACTIVE)
          ? await cancelledAtIrp(invoice, provider)
          : null;
        if (!earlier) {
          throw new AppError('EINVOICE_CANCEL_REFUSED', 422, error.message, {
            errors: error.errors,
          });
        }
        cancelledAt = earlier;
        recovered = true;
      }
      await db.transaction(async (tx) => {
        const [changed] = await tx
          .update(invoices)
          .set({ einvoiceStatus: 'cancelled', irnCancelledAt: cancelledAt })
          .where(and(eq(invoices.id, invoiceId), eq(invoices.einvoiceStatus, 'registered')))
          .returning({ id: invoices.id });
        // A cancel racing another (the IRP's "not active" answering this one): the first has
        // recorded who cancelled and why; this one changes nothing and audits nothing.
        if (!changed) return;
        await tx
          .update(einvoiceRequests)
          .set({
            cancelReason: input.reason,
            cancelRemark: input.remark,
            cancelledBy: actor.ref,
            updatedAt: now,
          })
          .where(eq(einvoiceRequests.invoiceId, invoiceId));
        await audit(
          tx,
          actor,
          'einvoice.cancelled',
          { type: 'invoice', id: invoiceId },
          {
            number: invoice.number,
            irn: invoice.irn,
            reason: input.reason,
            ...(recovered ? { recovered: 'already cancelled at the IRP' } : {}),
          },
          clock,
        );
      });
      return entry(invoiceId);
    },
  };
}

export type EInvoiceService = ReturnType<typeof createEInvoiceService>;
