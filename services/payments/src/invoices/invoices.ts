// {Brand}'s own GST invoices (docs/design/invoices-and-tax.md): issued inside the release's
// transaction, numbered per series and financial year without gaps, never changed afterwards. The
// issuer and the line texts are settings read at the invoice's date and kept with it (R2-75).
import { AppError, Money, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { pickTemplate, renderDocument } from '@platform/templating/documents';
import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import {
  einvoiceRequests,
  invoiceDocuments,
  invoiceLines,
  invoices,
  invoiceSeries,
  releaseBreakdowns,
  type InvoiceKind,
  type PartyKind,
  type PlatformIssuer,
} from '../db/schema';
import { einvoiceStatusFor, type EInvoiceRules } from '../einvoice/applicability';
import { hasPinCode } from '../einvoice/document';
import { qrImage } from '../einvoice/print';
import { financialYearOf, financialYearStart, type Breakdown } from '../releases/breakdown';
import { SETTING_KEYS, textOf, type SettingsReader } from '../settings';
import {
  documentKindOf,
  invoiceKindOf,
  invoiceVariables,
  renderInvoiceDocument,
  type DocumentTemplates,
  type TemplateRef,
} from './document';
import { levyAmountJson, levyTotal, type LevyAmount } from './levies';

export type Invoice = typeof invoices.$inferSelect;
export type InvoiceLine = typeof invoiceLines.$inferSelect;

/** Rule 46(b): an invoice number has at most 16 characters. */
export const MAX_NUMBER_LENGTH = 16;

/** The kinds a release may issue, each numbered in its own series. */
const RELEASE_KINDS = ['commission', 'platform_fee', 'service_9_5', 'supply'] as const;
type ReleaseKind = (typeof RELEASE_KINDS)[number];
const SAC = /^\d{4,8}$/;

/** Where a series' prefix and layout come from: the reader, or values read beforehand. */
export type SeriesSource = Pick<SettingsReader, 'series'>;

/**
 * What a release's invoices take from the register, read before its transaction opens so that no
 * call to core-api is made while the hold is locked.
 */
export interface ReleaseInvoiceSettings {
  /** The release's instant: the invoices' date and the instant the values were read at. */
  at: Date;
  feeSac: string;
  defaultServiceSac: string;
  /** The series of `at`'s financial year. */
  series: SeriesSource;
  /**
   * {Brand}'s legal entity at `at` (`brand.legal.*`): its registration in the supply's state when
   * it has one there, else the head office's (cities.md C5).
   */
  issuer: PlatformIssuer;
  /** The head office's registration issues: its series keep their plain prefix. */
  headOffice: boolean;
  /** Each kind's line text at `at` (`invoice.text.*`). */
  texts: Record<ReleaseKind, string>;
  /** Whether the issuing registration e-invoices at `at` (adaptability.md §4.4, R3-18). */
  einvoice: EInvoiceRules;
}

export function splitGst(gstPaise: bigint, intraState: boolean) {
  if (!intraState) return { cgstPaise: 0n, sgstPaise: 0n, igstPaise: gstPaise };
  const [cgst, sgst] = Money.allocate(Money.ofPaise(gstPaise), [1n, 1n]);
  return { cgstPaise: cgst?.amountPaise ?? 0n, sgstPaise: sgst?.amountPaise ?? 0n, igstPaise: 0n };
}

/**
 * Fills a layout's `{prefix}`, `{fy}` (`2627`) and `{seq:N}`; refuses one longer than Rule 46
 * allows rather than issue it.
 */
export function formatNumber(pattern: string, prefix: string, fy: string, seq: number): string {
  const number = pattern
    .replace('{prefix}', prefix)
    .replace('{fy}', `${fy.slice(2, 4)}${fy.slice(5, 7)}`)
    .replace(/\{seq:(\d)\}/, (_, width: string) => String(seq).padStart(Number(width), '0'));
  // Three separators are the vendors' own layout (own.ts, toolkit.md K3): never the platform's.
  if (
    number.length > MAX_NUMBER_LENGTH ||
    /[{}]/.test(number) ||
    /^[^/-]*([/-][^/-]*){3,}$/.test(number)
  ) {
    throw new AppError('INVOICE_NUMBER_INVALID', 500, `Invoice number layout gives ${number}.`);
  }
  return number;
}

/**
 * `CM/2627/000001` as shipped: the prefix and layout are settings read at the start of the
 * financial year, so a change applies from the next 1 April. A supplier's invoices are numbered in
 * a series of its own (`SP:<gstin>`), since Rule 46 numbers per supplier.
 */
export async function nextNumber(
  tx: Tx,
  kind: InvoiceKind,
  at: Date,
  supplierGstin: string | null,
  settings: SeriesSource,
  /** {Brand}'s registration in a state other than the head office's: a series of its own (C5). */
  platformGstin: string | null = null,
): Promise<string> {
  const fy = financialYearOf(at);
  const { prefix, pattern } = await settings.series(kind, financialYearStart(at));
  const series = supplierGstin
    ? `${prefix}:${supplierGstin}`
    : platformGstin
      ? `${prefix}@${platformGstin}`
      : prefix;
  const [row] = await tx
    .insert(invoiceSeries)
    .values({ prefix: series, financialYear: fy, nextNumber: 2 })
    .onConflictDoUpdate({
      target: [invoiceSeries.prefix, invoiceSeries.financialYear],
      set: { nextNumber: sql`${invoiceSeries.nextNumber} + 1` },
    })
    .returning();
  const issued = (row?.nextNumber ?? 2) - 1;
  return formatNumber(pattern, prefix, fy, issued);
}

export interface ReleaseInvoicesInput {
  holdId: string;
  entryId: string;
  customerRef: string;
  breakdown: Breakdown;
  /** The payee's GSTIN from its sub-merchant record, when registered. */
  payeeGstin: string | null;
  settings: ReleaseInvoiceSettings;
}

export function createInvoiceService({
  db,
  clock,
  settings,
}: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
}) {
  return {
    /**
     * The SACs in force at `at` and the series of its financial year (configuration.md §6), and
     * the registration issuing for a supply in `stateCode` (cities.md C5): none read, none issued.
     */
    async settingsAt(at: Date, stateCode?: string | null): Promise<ReleaseInvoiceSettings> {
      const fyStart = financialYearStart(at);
      const seriesKeys = [...RELEASE_KINDS.map(SETTING_KEYS.prefix), SETTING_KEYS.seriesPattern];
      const textKeys = RELEASE_KINDS.map(SETTING_KEYS.text);
      const [sacs, series, registration] = await Promise.all([
        settings.rows([SETTING_KEYS.feeSac, SETTING_KEYS.defaultServiceSac, ...textKeys], at),
        settings.rows(seriesKeys, fyStart),
        settings.issuerIn(at, stateCode),
      ]);
      // §4.4: e-invoicing applies per registration, the one that issues.
      const einvoice = await settings.einvoiceRules(at, registration.issuer.gstin.slice(0, 2));
      return {
        einvoice,
        at,
        feeSac: textOf(sacs, SETTING_KEYS.feeSac),
        defaultServiceSac: textOf(sacs, SETTING_KEYS.defaultServiceSac),
        issuer: registration.issuer,
        headOffice: registration.headOffice,
        texts: Object.fromEntries(
          RELEASE_KINDS.map((kind) => [kind, textOf(sacs, SETTING_KEYS.text(kind))]),
        ) as Record<ReleaseKind, string>,
        series: {
          series: async (kind) => ({
            prefix: textOf(series, SETTING_KEYS.prefix(kind)),
            pattern: textOf(series, SETTING_KEYS.seriesPattern),
          }),
        },
      };
    },

    /** The invoices a release implies (design §1); each kind once per release of a hold (I3, M1). */
    async issueForRelease(tx: Tx, input: ReleaseInvoicesInput): Promise<Invoice[]> {
      const b = input.breakdown;
      const { at: now, feeSac, defaultServiceSac, issuer, headOffice, texts } = input.settings;
      // {Brand}'s GST state on the invoice's date: the first two digits of the issuing GSTIN then,
      // the supply's state's own registration where it has one (cities.md C5).
      const home = issuer.gstin.slice(0, 2);
      const payeeState = b.payeeStateCode ?? input.payeeGstin?.slice(0, 2) ?? home;
      const customerState = b.customerStateCode ?? home;
      const specs: {
        kind: ReleaseKind;
        /** The supplier issuing it; null where {Brand} is the issuer. */
        supplier: { gstin: string; name: string; address: string | null } | null;
        recipientKind: PartyKind;
        recipientRef: string;
        recipientGstin: string | null;
        place: string;
        sac: string;
        taxable: bigint;
        gst: bigint;
        /** Instead of the kind's own (a marketplace order's freight, marketplace-orders.md Q6). */
        description?: string | undefined;
        /** Its levies besides GST (R3-16): the supply's, from the breakdown; none on fees. */
        levies?: readonly LevyAmount[] | undefined;
        /** The recipient's legal name and address, printed and sent to the IRP when e-invoiced. */
        buyer?: { name: string; address: string } | undefined;
        /** A s.9(5) invoice's service provider, the unregistered vendor (CP4). */
        providerName?: string | undefined;
      }[] = [];
      if (b.commissionPaise > 0n) {
        specs.push({
          kind: 'commission',
          supplier: null,
          recipientKind: b.payeeKind,
          recipientRef: b.payeeRef,
          recipientGstin: input.payeeGstin,
          place: payeeState,
          sac: feeSac,
          taxable: b.commissionPaise,
          gst: b.commissionGstPaise,
          // A registered payee's legal name and address, as its supply invoice prints them.
          buyer:
            input.payeeGstin && b.supplierGstin === input.payeeGstin && b.supplierName
              ? { name: b.supplierName, address: b.supplierAddress ?? '' }
              : undefined,
        });
      }
      if (b.platformFeePaise > 0n) {
        specs.push({
          kind: 'platform_fee',
          supplier: null,
          recipientKind: 'customer',
          recipientRef: input.customerRef,
          recipientGstin: null,
          place: customerState,
          sac: b.platformFeeSacCode ?? feeSac,
          taxable: b.platformFeePaise,
          gst: b.platformFeeGstPaise,
          description: b.platformFeeDescription,
        });
      }
      if (b.gstClassification === 'unregistered') {
        specs.push({
          kind: 'service_9_5',
          supplier: null,
          recipientKind: 'customer',
          recipientRef: input.customerRef,
          recipientGstin: null,
          place: customerState,
          sac: b.serviceSacCode ?? defaultServiceSac,
          taxable: b.supplyPaise,
          gst: b.gst95Paise,
          // §4.2: a levy on a s.9(5) supply is {Brand}'s as its deemed supplier, as its GST is.
          levies: b.levies,
          // CP4: the invoice names the vendor who provided the service, when the release says.
          providerName: b.serviceProviderName,
        });
      }
      // Q3: a registered vendor's own tax invoice to the customer, issued on its behalf.
      if (b.gstClassification === 'registered' && b.supplierGstin && b.supplierName) {
        specs.push({
          kind: 'supply',
          supplier: {
            gstin: b.supplierGstin,
            name: b.supplierName,
            address: b.supplierAddress ?? null,
          },
          recipientKind: 'customer',
          recipientRef: input.customerRef,
          recipientGstin: null,
          place: customerState,
          sac: b.serviceSacCode ?? defaultServiceSac,
          taxable: b.supplyTaxablePaise,
          // The supply holds its taxable value, its GST and its levies (§4.2): the GST is the rest.
          gst: b.supplyPaise - b.supplyTaxablePaise - levyTotal(b.levies),
          levies: b.levies,
        });
      }

      const bad = specs.find((spec) => !SAC.test(spec.sac));
      if (bad) {
        throw new AppError('SAC_INVALID', 422, `The SAC ${bad.sac} is not 4 to 8 digits.`, {
          kind: bad.kind,
        });
      }

      const issued: Invoice[] = [];
      for (const spec of specs) {
        const [existing] = await tx
          .select()
          .from(invoices)
          .where(
            and(
              eq(invoices.holdId, input.holdId),
              eq(invoices.kind, spec.kind),
              // FG-12 (money-edges.md M1): each release of a hold in parts has its own.
              eq(invoices.entryId, input.entryId),
            ),
          );
        if (existing) {
          issued.push(existing);
          continue;
        }
        // Intra-state when the place of supply is the issuer's own state.
        const issuerState = spec.supplier ? spec.supplier.gstin.slice(0, 2) : home;
        const tax = splitGst(spec.gst, spec.place === issuerState);
        const levyPaise = levyTotal(spec.levies);
        // §4.4: {Brand}'s B2B invoice waits for its IRN before anyone sees it (R3-18).
        const einvoice = einvoiceStatusFor(input.settings.einvoice, {
          kind: spec.kind,
          issuerRef: spec.supplier ? b.payeeRef : null,
          recipientGstin: spec.recipientGstin,
          issuedAt: now,
        });
        // Kept only with a PIN code the IRP takes; else the job reads Network's (§4.4.1).
        const buyer =
          einvoice.einvoiceStatus && spec.buyer && hasPinCode(spec.buyer.address)
            ? spec.buyer
            : undefined;
        const [row] = await tx
          .insert(invoices)
          .values({
            id: newId('inv'),
            number: await nextNumber(
              tx,
              spec.kind,
              now,
              spec.supplier?.gstin ?? null,
              input.settings.series,
              spec.supplier || headOffice ? null : issuer.gstin,
            ),
            kind: spec.kind,
            issuerGstin: spec.supplier?.gstin ?? issuer.gstin,
            issuerName: spec.supplier?.name ?? null,
            issuerAddress: spec.supplier?.address ?? null,
            issuerRef: spec.supplier ? b.payeeRef : null,
            platformIssuer: issuer,
            recipientKind: spec.recipientKind,
            recipientRef: spec.recipientRef,
            recipientGstin: spec.recipientGstin,
            placeOfSupply: spec.place,
            sacCode: spec.sac,
            description: spec.description ?? texts[spec.kind],
            taxablePaise: spec.taxable,
            ...tax,
            // R3-16: `[]` and 0 without a levy, as every invoice before.
            levies: (spec.levies ?? []).map(levyAmountJson),
            levyPaise,
            totalPaise: spec.taxable + spec.gst + levyPaise,
            holdId: input.holdId,
            entryId: input.entryId,
            issuedAt: now,
            ...einvoice,
            ...(buyer ? { recipientName: buyer.name, recipientAddress: buyer.address } : {}),
            ...(spec.providerName ? { providerName: spec.providerName } : {}),
          })
          .returning();
        if (row) issued.push(row);
      }
      return issued;
    },

    /** Invoices with their lines (goods invoices and their notes have lines; others none). */
    async list(filter: InvoiceFilter) {
      const rows = await listRows(filter);
      const lines = await linesOf(
        db,
        rows.map((r) => r.invoice.id),
      );
      return rows.map(({ buyer, ...row }) => ({
        ...row,
        invoice: asPrinted(row.invoice, buyer),
        lines: lines.get(row.invoice.id) ?? [],
      }));
    },

    /**
     * Invoices still waiting for their PDF, oldest first. One that needs an IRN has its PDF only
     * once registered (§4.4): never while pending or refused, nor once cancelled before it had one.
     */
    async withoutDocuments(limit = 20): Promise<Invoice[]> {
      const rows = await db
        .select({ invoice: invoices, buyer: BUYER_COLUMNS })
        .from(invoices)
        .leftJoin(invoiceDocuments, eq(invoiceDocuments.invoiceId, invoices.id))
        .leftJoin(einvoiceRequests, eq(einvoiceRequests.invoiceId, invoices.id))
        .where(
          and(
            isNull(invoiceDocuments.invoiceId),
            or(isNull(invoices.einvoiceStatus), eq(invoices.einvoiceStatus, 'registered')),
          ),
        )
        .orderBy(invoices.issuedAt)
        .limit(limit);
      return rows.map((r) => asPrinted(r.invoice, r.buyer));
    },

    linesOf: (ids: readonly string[]) => linesOf(db, ids),

    async get(id: string): Promise<Invoice | undefined> {
      const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
      return row;
    },

    /** The PDF, and the template it was printed with (A3; null: the shipped one). */
    async recordDocument(
      invoiceId: string,
      mediaId: string,
      templateRef: TemplateRef | null = null,
    ): Promise<void> {
      await db
        .insert(invoiceDocuments)
        .values({ invoiceId, mediaId, templateRef, createdAt: clock.now() })
        .onConflictDoNothing();
    },
  };

  function listRows(filter: InvoiceFilter) {
    const payeeHolds = filter.payeeRef
      ? db
          .select({ holdId: releaseBreakdowns.holdId })
          .from(releaseBreakdowns)
          .where(eq(releaseBreakdowns.payeeRef, filter.payeeRef))
      : undefined;
    return db
      .select({ invoice: invoices, mediaId: invoiceDocuments.mediaId, buyer: BUYER_COLUMNS })
      .from(invoices)
      .leftJoin(invoiceDocuments, eq(invoiceDocuments.invoiceId, invoices.id))
      .leftJoin(einvoiceRequests, eq(einvoiceRequests.invoiceId, invoices.id))
      .where(
        and(
          // §4.4: a document waiting for its IRN, or refused, never reaches its recipient; it is on
          // Finance's queue (`GET /v1/einvoices`) instead.
          or(
            isNull(invoices.einvoiceStatus),
            inArray(invoices.einvoiceStatus, ['registered', 'cancelled']),
          ),
          filter.recipientRef ? eq(invoices.recipientRef, filter.recipientRef) : undefined,
          filter.holdId ? eq(invoices.holdId, filter.holdId) : undefined,
          filter.ids ? inArray(invoices.id, [...filter.ids]) : undefined,
          filter.issuedFrom ? gte(invoices.issuedAt, filter.issuedFrom) : undefined,
          filter.issuedTo ? lt(invoices.issuedAt, filter.issuedTo) : undefined,
          filter.platformGstin
            ? and(eq(invoices.issuerGstin, filter.platformGstin), isNull(invoices.issuerRef))
            : undefined,
          payeeHolds
            ? and(
                inArray(invoices.holdId, payeeHolds),
                inArray(invoices.kind, ['commission', 'supply', 'credit_note', 'debit_note']),
              )
            : undefined,
        ),
      )
      .orderBy(desc(invoices.issuedAt), desc(invoices.number))
      .limit(200);
  }
}

/** An e-invoice's recipient details as Network gave them at its registration (§4.4.1). */
const BUYER_COLUMNS = {
  name: einvoiceRequests.buyerName,
  address: einvoiceRequests.buyerAddress,
};

/**
 * The invoice as it prints and lists (adaptability.md §4.4.1): where it holds no recipient name
 * or address, an e-invoice shows those Network gave when it was registered (kept on its request
 * to the IRP and sent to it), never anything else; the invoice row itself stays as issued.
 */
export const asPrinted = (
  invoice: Invoice,
  buyer: { name: string | null; address: string | null } | null,
): Invoice =>
  buyer && invoice.einvoiceStatus
    ? {
        ...invoice,
        recipientName: invoice.recipientName ?? buyer.name,
        recipientAddress: invoice.recipientAddress ?? buyer.address,
      }
    : invoice;

export type InvoiceService = ReturnType<typeof createInvoiceService>;

export interface InvoiceFilter {
  recipientRef?: string | undefined;
  holdId?: string | undefined;
  /** A payee's invoices (pro-app.md §4): commission to it, and supplies in its name. */
  payeeRef?: string | undefined;
  /** These invoices only, at most 200 (trade-extras.md E2). */
  ids?: readonly string[] | undefined;
  /** Issued at or after this time; before `issuedTo` (trade-extras.md E2: a statement's month). */
  issuedFrom?: Date | undefined;
  issuedTo?: Date | undefined;
  /** The platform's own invoices under one of its registrations (cities.md C5). */
  platformGstin?: string | undefined;
}

/** Each invoice's lines in order; invoices without lines are left out. */
export async function linesOf(
  exec: Db | Tx,
  ids: readonly string[],
): Promise<Map<string, InvoiceLine[]>> {
  const out = new Map<string, InvoiceLine[]>();
  if (ids.length === 0) return out;
  const rows = await exec
    .select()
    .from(invoiceLines)
    .where(inArray(invoiceLines.invoiceId, [...ids]))
    .orderBy(asc(invoiceLines.invoiceId), asc(invoiceLines.lineNo));
  for (const row of rows) out.set(row.invoiceId, [...(out.get(row.invoiceId) ?? []), row]);
  return out;
}

/**
 * A vendor's own invoice or credit note for an off-platform client (toolkit.md K3, K4), issued
 * through `own.ts` with a request key of its own kind.
 */
export const isOwnDocument = (invoice: Pick<Invoice, 'requestKey'>): boolean =>
  /^own(-cancel)?:/.test(invoice.requestKey ?? '');

/** Asks Documents & Media (core-api) for a PDF and returns its media id. */
export type DocumentRenderer = (input: {
  ownerKind: 'user' | 'org';
  ownerId: string;
  html: string;
}) => Promise<string>;

/**
 * Requests PDFs for invoices that have none (design §4). An outage leaves them for the next run;
 * a crash between the request and the record costs one orphaned PDF, never a missing one. Each is
 * printed with the template in force at its issue (adaptability.md §6.4, R3-30), read from
 * core-api, and keeps that template's ref (A3): rendered again, it prints the same.
 */
export async function requestInvoiceDocuments(
  invoiceService: InvoiceService,
  render: DocumentRenderer,
  /** The register's templates; without them every invoice prints with the shipped template. */
  templates?: DocumentTemplates,
  /** A template in force that could not print an invoice (the shipped one did instead). */
  onFallback?: (error: AppError, invoiceId: string, template: TemplateRef | null) => void,
): Promise<number> {
  const pending = await invoiceService.withoutDocuments();
  const lines = await invoiceService.linesOf(pending.map((i) => i.id));
  for (const invoice of pending) {
    const original = invoice.originalInvoiceId
      ? await invoiceService.get(invoice.originalInvoiceId)
      : undefined;
    // A vendor's own document (toolkit.md §2) is its organisation's: its client has no account.
    const own = isOwnDocument(invoice) && invoice.issuerRef;
    // §4.4: an e-invoice prints its IRN, acknowledgement and the IRP's signed QR code.
    const qr = invoice.signedQr ? await qrImage(invoice.signedQr) : undefined;
    const items = templates ? await templates(invoice.issuedAt) : [];
    const kind = invoiceKindOf(invoice, Boolean(own));
    const document = renderInvoiceDocument(
      invoice,
      kind,
      invoiceVariables(invoice, lines.get(invoice.id) ?? [], original, qr),
      items,
    );
    if (document.fallback && onFallback) {
      const chosen = pickTemplate(items, kind, { state: invoice.issuerGstin.slice(0, 2) });
      onFallback(document.fallback, invoice.id, chosen?.ref ?? null);
    }
    const mediaId = await render({
      ownerKind: own ? 'org' : invoice.recipientKind === 'customer' ? 'user' : 'org',
      ownerId: own || invoice.recipientRef,
      html: document.html,
    });
    await invoiceService.recordDocument(invoice.id, mediaId, document.ref);
  }
  return pending.length;
}

/**
 * A self-contained GST tax invoice or credit note (Rules 46 and 53); no remote resources. Printed
 * with `template` (an HTML template of the invoice kinds, adaptability.md §6.4), or the shipped
 * one: today's frame, which renders exactly the HTML this function printed before R3-30.
 */
export function invoiceHtml(
  invoice: Invoice,
  lines: readonly InvoiceLine[] = [],
  original?: Invoice,
  /** The signed QR code as an image (a `data:` URL), on an invoice with an IRN (R3-18). */
  qr?: string,
  template: string | null = null,
): string {
  return renderDocument(
    documentKindOf(invoiceKindOf(invoice, isOwnDocument(invoice))),
    template,
    invoiceVariables(invoice, lines, original, qr) as unknown as Readonly<Record<string, unknown>>,
  );
}
