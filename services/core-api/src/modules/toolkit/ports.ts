// What the toolkit reads and asks of other modules and of Payments (docs/design/toolkit.md §6),
// wired in app.ts: Network's facts about the vendor, Templates' quote templates, Media's PDFs, and
// Payments' own-series invoices, links, the payee's gross this year and releases.
import type { LevyCharge } from '../pricing';
import type { Tx } from '@platform/outbox';
import type { ReleaseBreakdown, TaxParams } from '../pricing';

/**
 * Who acts: a signed-in member of the vendor's organisation, or the system (the sweep, the event
 * consumer, and a quote link's holder, who has no account).
 */
export interface Actor {
  type: 'user' | 'system';
  id: string;
  requestId?: string | undefined;
}

/** The vendor as Network knows it; null when it has not applied (K7). */
export interface ToolkitVendor {
  status: string;
  legalName: string;
  gstClassification: 'registered' | 'unregistered';
  gstin: string | null;
  /** The GSTIN's two-digit state code. */
  gstStateCode: string | null;
  /** On one line, as printed on invoices (Rule 46). */
  registeredAddress: string | null;
  /** 194-O: individuals and proprietors with a verified PAN get the exemption. */
  individualOrHuf: boolean;
  hasPan: boolean;
  /** Its payout account is active at the aggregator. */
  payoutActive: boolean;
}

/** A rendered quote template as Templates answers it (templates.md §3). */
export interface RenderedTemplate {
  document: {
    sections: {
      title: string;
      lines: {
        name: string;
        unit: string;
        description: string | null;
        quantity: string;
        rate: { ratePaise: string | null };
      }[];
    }[];
    totals: { sacRateBps: number };
  };
  /** The SAC of the template's service, when Catalogue has it. */
  sacCode: string | null;
}

/** One line of a vendor's own invoice as Payments takes it. */
export interface OwnInvoiceLine {
  description: string;
  code: string;
  quantity: string;
  unit: string;
  taxablePaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
}

export interface OwnInvoiceRequest {
  subjectRef: string;
  supplier: { gstin: string; name: string; address: string };
  buyer: { name: string; gstin: string | null; address: string | null };
  recipientRef: string;
  placeOfSupply: string;
  prefix: string;
  description: string;
  lines: OwnInvoiceLine[];
}

/** An invoice or credit note as Payments issued it. */
export interface OwnDocument {
  id: string;
  number: string;
  issuedAt: Date;
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  totalPaise: bigint;
  documentMediaId: string | null;
}

/** A payment link as Payments holds it: the truth a hold event is checked against (K8). */
export interface PaymentsLinkState {
  id: string;
  payeeRef: string;
  amountPaise: bigint;
  /** The toolkit link's id when the toolkit made it. */
  purposeRef: string;
  status: 'created' | 'paid';
  holdId: string | null;
  shortUrl: string;
  expiresAt: Date;
}

/**
 * Payments for the toolkit (toolkit.md §4): the vendor's own documents (issue, cancel, the PDF's
 * id) and its payment links as Payments holds them.
 */
export interface ToolkitInvoiceGateway {
  issue(partyRef: string, input: OwnInvoiceRequest): Promise<OwnDocument>;
  cancel(partyRef: string, invoiceId: string, reason: string): Promise<OwnDocument>;
  documentOf(invoiceId: string): Promise<string | null>;
  /** One link by Payments' id; null when Payments has none. */
  link(linkId: string): Promise<PaymentsLinkState | null>;
  /** The payee's links, newest first (at most 50). */
  linksFor(partyRef: string): Promise<PaymentsLinkState[]>;
}

/** The release of a paid link's hold, with what its invoices need (invoices-and-tax.md §2). */
export interface LinkBreakdown extends ReleaseBreakdown {
  customerStateCode?: string;
  payeeStateCode?: string;
  serviceSacCode?: string;
}

/** What a quote keeps of the template it was printed with (A3): the register's item ref. */
export interface DocumentTemplateRef {
  kind: string;
  key: string;
  itemId: string;
  revision: number;
}

export interface ToolkitPorts {
  /** Network: the vendor's party; null when it is not one. */
  vendor(orgId: string): Promise<ToolkitVendor | null>;
  /** Templates and Catalogue: the vendor's own quote template, with its rate cards. */
  renderQuoteTemplate(
    orgId: string,
    userId: string,
    templateId: string,
    variables: {
      city: string;
      vendorClassification: 'registered' | 'unregistered';
      /** Measured quantities the template names (`floor_area`). */
      quantities: Record<string, string>;
    },
  ): Promise<RenderedTemplate>;
  /** Pricing: a two-letter state's GST code (`KA` → `29`). */
  gstStateCode(stateCode: string): string | undefined;
  /** Media: a PDF of self-contained HTML owned by the vendor, in the caller's transaction. */
  requestPdf(tx: Tx, orgId: string, html: string, requestedBy: string): Promise<string>;
  /**
   * Customise: the document template in force at `at` for a kind and language (adaptability.md
   * §6.4); null or unset: the shipped template.
   */
  documentTemplate?(
    kind: string,
    where: { language: string },
    at: Date,
  ): { key: string; html: string; ref: DocumentTemplateRef } | null;
  /** Media: a short-lived link to a ready file; null while it renders. */
  fileUrl(mediaId: string): Promise<string | null>;
  /** Payments: the vendor's own invoices. */
  invoices: ToolkitInvoiceGateway;
  /** Payments: a link whose payee is the vendor (I6); `reference` is the toolkit link's id. */
  createLink(
    orgId: string,
    input: { amountPaise: bigint; description: string; reference: string; expiresInDays: number },
  ): Promise<{ id: string; shortUrl: string; expiresAt: Date }>;
  /** Pricing: the commission for these scopes, most specific first. */
  commissionBps(scopes: readonly string[], at: Date): Promise<bigint>;
  /** Pricing: the statutory rates at `at`. */
  taxParams(at: Date): TaxParams;
  /** Payments: the payee's gross through the platform this financial year (194-O). */
  grossThisYear(orgId: string): Promise<bigint>;
  /** Payments: releases the hold to its payee (idempotent on the hold). */
  release(holdId: string, breakdown: LinkBreakdown): Promise<void>;
  /** Payments: refunds a held amount to its source, once per `ref` (a cancelled invoice). */
  refund(holdId: string, amountPaise: bigint, reason: string, ref: string): Promise<void>;
  /** Network: whether the business is on Pro now, for bulk invoicing (pro-subscription.md §1). */
  bulkInvoicing(orgId: string): Promise<boolean>;
  /**
   * Pricing (adaptability.md §4.2, R3-16): the levies besides GST on a SAC at a time; [] when
   * none; undefined when one cannot be priced. Absent: none.
   */
  levies?(sacCode: string, at: Date): Promise<LevyCharge[] | undefined>;
}
