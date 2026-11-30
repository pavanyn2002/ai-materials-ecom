// E-invoicing's statutory settings (docs/design/adaptability.md §4.4, R3-18), read by Payments at
// each invoice's date. Whether {Brand}'s registration in a state must have its B2B invoices
// registered at the IRP, from which day, which of {Brand}'s invoice kinds, and under which IRP
// schema version. The shipped values apply nowhere (`none`): the owner and the CA give {Brand}'s
// turnover and each registration's date (D39, §15 Q1); 0142 seeds them as cited rows (C6).
import {
  brandSettings,
  defineGroup,
  defineSetting,
  duration,
  enumOf,
  listOf,
  paise,
  text,
} from '../settings';

const statutory = {
  kind: 'statutory',
  timing: 'dated',
  approval: 'two',
  edit: 'config:tax:manage',
  public: false,
  group: 'Tax and invoices › E-invoicing',
} as const;

/** `none`, or the IST day (`YYYY-MM-DD`) from which documents need an IRN. */
export const EINVOICE_APPLICABLE_FROM = defineSetting({
  ...statutory,
  key: 'tax.einvoice.applicable_from',
  type: text(10, '^(none|[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]))$'),
  unit: 'text',
  default: 'none',
  scopes: ['default', 'state'],
  label: 'E-invoicing applies from',
  help: "The day (YYYY-MM-DD, IST) from which the platform's B2B invoices under a registration are registered at the IRP before they are sent; none: not applicable. E-invoicing applies once aggregate annual turnover in any financial year since 2017-18 exceeds ₹5 crore (CGST Rules r.48(4), Notification 10/2023-CT from 1 August 2023): set the day it first applied. Set per state registration (scope state:<two-digit GST state code>); the default covers a state with no row of its own. CA to confirm the platform's turnover and its date.",
});

/** {Brand}'s own invoice kinds; sellers' and vendors' supply invoices are theirs (Q10). */
export const EINVOICE_KIND_VALUES = [
  'commission',
  'platform_fee',
  'service_9_5',
  'subscription',
  'credit_note',
  // FG-05: a debit note (s.34(3)) is e-invoiced as `DBN` on the same terms (gst-documents.md §4).
  'debit_note',
] as const;

export const EINVOICE_DOCUMENT_KINDS = defineSetting({
  ...statutory,
  key: 'tax.einvoice.document_kinds',
  type: listOf(enumOf(EINVOICE_KIND_VALUES), EINVOICE_KIND_VALUES.length),
  unit: 'choice',
  default: [...EINVOICE_KIND_VALUES],
  scopes: ['default'],
  label: 'Documents e-invoiced',
  help: "Which of the platform's own invoice kinds need an IRN, when issued to a recipient with a GSTIN while e-invoicing applies.",
});

/** The IRP schema versions Payments has a payload builder for; a new one is a release. */
export const EINVOICE_SCHEMA_VERSIONS = ['1.1'] as const;

export const EINVOICE_SCHEMA_VERSION = defineSetting({
  ...statutory,
  key: 'tax.einvoice.schema_version',
  type: enumOf(EINVOICE_SCHEMA_VERSIONS),
  unit: 'choice',
  default: '1.1',
  scopes: ['default'],
  label: 'IRP schema version',
  help: "The IRP's e-invoice schema the payload is built under, by the invoice's date.",
});

/**
 * TC-08: the days after an invoice's date within which the IRP still takes it. GSTN's advisory:
 * from 1 April 2025 a taxpayer with aggregate annual turnover of ₹10 crore or more cannot report an
 * invoice older than 30 days. 0: no limit (below ₹10 crore). Past it, Payments refuses the
 * document before the IRP does, and it is on Finance's queue.
 */
export const EINVOICE_REPORTING_WINDOW_DAYS = defineSetting({
  ...statutory,
  key: 'tax.einvoice.reporting_window_days',
  type: duration('days', { min: 0, max: 366 }),
  unit: 'days',
  default: 30,
  scopes: ['default'],
  label: 'Report to the IRP within',
  help: "Days after an invoice's date within which it is reported to the IRP for its IRN; an older one is refused (GSTN advisory: 30 days from 1 April 2025 for aggregate annual turnover of ₹10 crore or more). 0: no limit. Turnover is the PAN's, so one value covers every registration. CA to confirm.",
});

/** ₹1 crore in paise. */
const CRORE = 1_000_000_000;
/** The thresholds the law has had, which are the edges of the suppliers' turnover bands. */
export const SUPPLIER_THRESHOLD_EDGES = [5, 10, 20, 50, 100, 500].map((c) => c * CRORE);

/**
 * FG-06 (seller-invoicing.md §3.1): the aggregate turnover above which a supplier's own documents
 * to a business buyer, issued on its behalf, need an IRN. Only a band edge, so a supplier's
 * declared band is wholly above or below it.
 */
export const EINVOICE_SUPPLIER_THRESHOLD = defineSetting({
  ...statutory,
  key: 'tax.einvoice.supplier_threshold_paise',
  type: paise({ min: CRORE, max: 1_000 * CRORE }),
  unit: 'paise',
  default: 5 * CRORE,
  scopes: ['default'],
  label: 'E-invoicing threshold for suppliers',
  valueCheck: (value) =>
    typeof value === 'number' && SUPPLIER_THRESHOLD_EDGES.includes(value)
      ? []
      : [
          'must be ₹5, 10, 20, 50, 100 or 500 crore (the edges of the turnover bands sellers declare)',
        ],
  help: "A seller's (or vendor's) own invoices, credit notes and debit notes to a recipient with a GSTIN, issued by the platform on its behalf, are registered at the IRP when the aggregate turnover band the supplier declared is above this. CGST Rules r.48(4): ₹5 crore from 1 August 2023 (Notification 10/2023-CT); seeded with the earlier thresholds by date. CA to confirm.",
});

/** An Indian PIN code: six digits, not starting with 0, standing alone in the address text. */
const PIN_CODE = /(?<!\d)[1-9]\d{5}(?!\d)/;

/**
 * The IRP needs the platform's PIN code (`SellerDtls.Pin`), which Payments reads from the
 * registered address in force: while e-invoicing applies to a registration, its address must
 * have one. An address without one is fine while e-invoicing applies nowhere (`none`).
 */
export function einvoiceAddressProblems(address: unknown, applicableFrom: unknown): string[] {
  if (applicableFrom === 'none' || typeof address !== 'string' || PIN_CODE.test(address)) {
    return [];
  }
  return [
    `brand.legal.address has no six-digit PIN code, which e-invoicing needs from ${String(applicableFrom)} (tax.einvoice.applicable_from): add the PIN code to the registered address first`,
  ];
}

const BRAND_ADDRESS = brandSettings.find((d) => d.key === 'brand.legal.address')!;

/** Checked whenever either is drafted or activated, in the draft's scope (`state:<code>`). */
export const einvoiceSettingGroups = [
  defineGroup({
    keys: [BRAND_ADDRESS, EINVOICE_APPLICABLE_FROM],
    check: (values) =>
      einvoiceAddressProblems(values[BRAND_ADDRESS.key], values[EINVOICE_APPLICABLE_FROM.key]),
  }),
];

export const einvoiceSettings = [
  EINVOICE_APPLICABLE_FROM,
  EINVOICE_DOCUMENT_KINDS,
  EINVOICE_SCHEMA_VERSION,
  EINVOICE_REPORTING_WINDOW_DAYS,
  EINVOICE_SUPPLIER_THRESHOLD,
] as const;
