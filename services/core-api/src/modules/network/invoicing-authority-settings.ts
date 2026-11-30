// A business's written authority for the platform to issue its tax invoices on its behalf (TC-08,
// PRODUCT_PLAN.md Phase FC; docs/compliance-checklist.md §14.6). Whether one is needed before
// such an invoice, the text and its version, and whether an acceptance of an earlier version still
// counts once a new one is in force. Every value is the lawyer's to confirm: dated, two people.
import { boolean, defineSetting, text } from '../settings';

const authority = {
  kind: 'commercial',
  timing: 'dated',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default'],
  public: false,
  group: 'Network › Invoicing authority',
} as const;

/** `YYYY-MM-vN`, as the policies number their versions. */
export const AUTHORITY_VERSION_PATTERN = '^[0-9]{4}-[0-9]{2}-v[1-9][0-9]{0,3}$';

export const INVOICING_AUTHORITY_REQUIRED = defineSetting({
  ...authority,
  key: 'network.invoicing_authority.required',
  type: boolean(),
  unit: 'flag',
  // Off as shipped, so an existing flow changes nothing; the operator turns it on at launch, before
  // its vendors' first invoices (docs/compliance-checklist.md §14.6).
  default: false,
  label: 'Authority needed before invoicing for a vendor or seller',
  help: "On: the platform issues no tax invoice in a vendor's or seller's name (its own supply or goods invoice, issued on its behalf, CGST Rules r.46) until the business's owner has accepted the written authority (vendors in Pro, sellers in Seller Hub); a completion, release or dispatch that would issue one is refused. Off (as shipped): invoices are issued without it, except for a business that withdrew it. The owner's choice: on from launch, with a grace day for businesses already trading (network.invoicing_authority.grace_until). Lawyer to confirm.",
});

export const INVOICING_AUTHORITY_VERSION = defineSetting({
  ...authority,
  key: 'network.invoicing_authority.version',
  type: text(12, AUTHORITY_VERSION_PATTERN),
  unit: 'text',
  default: '2026-11-v1',
  label: 'Authority: version',
  help: 'The version of the authority text in force (YYYY-MM-vN), recorded with each acceptance. Give a new text a new version, from the same start. Lawyer to confirm.',
});

/** The shipped wording: a draft for the lawyer, in force until a dated row replaces it. */
export const SHIPPED_AUTHORITY_TEXT = [
  'Authority to issue tax invoices on our behalf.',
  'We, the business named in this account, authorise the platform operator to prepare and issue, in our name and under our GSTIN, the tax invoices, credit notes and other GST documents for the supplies we make to customers through the platform, at the time the platform releases payment for them, with our legal name, GSTIN and registered address as we have given them.',
  'We confirm that these details are correct and will keep them up to date; that each document issued under this authority is our own document, for which we remain responsible to report and pay the tax due under the GST laws; and that the platform will make every document available to us in our account.',
  'This authority applies to documents issued while it is in force. We may withdraw it by writing to the platform; documents already issued are not affected.',
].join('\n\n');

export const INVOICING_AUTHORITY_TEXT = defineSetting({
  ...authority,
  key: 'network.invoicing_authority.text',
  type: text(4000),
  unit: 'text',
  default: SHIPPED_AUTHORITY_TEXT,
  label: 'Authority: text',
  // Never empty: a vendor accepts the words it reads.
  valueCheck: (value) =>
    typeof value === 'string' && value.trim().length < 50
      ? ['is too short to be an authority (50 characters at least)']
      : [],
  help: 'The authority a vendor accepts in Pro, shown in full. A change of wording is a new version (change the version from the same start): acceptances record both, and the SHA-256 of the text. A draft until the lawyer confirms it.',
});

export const INVOICING_AUTHORITY_HONOUR_EARLIER = defineSetting({
  ...authority,
  key: 'network.invoicing_authority.honour_earlier_versions',
  type: boolean(),
  unit: 'flag',
  default: false,
  label: 'Earlier versions still authorise',
  help: 'Off: once a new version is in force, a vendor that accepted only an earlier one must accept the new one before the next invoice in its name. On: its earlier acceptance still counts, and Pro asks it to accept the new one. Lawyer to confirm.',
});

/** `none`, or the last IST day (`YYYY-MM-DD`) of the grace (FG-06, seller-invoicing.md §2.2). */
export const GRACE_UNTIL_PATTERN = '^(none|[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]))$';

export const INVOICING_AUTHORITY_GRACE_UNTIL = defineSetting({
  ...authority,
  key: 'network.invoicing_authority.grace_until',
  type: text(10, GRACE_UNTIL_PATTERN),
  unit: 'text',
  default: 'none',
  label: 'Authority: grace until',
  help: "The last day (YYYY-MM-DD, IST) on which a business that has not accepted the authority in force is still invoiced while the authority is required, so switching it on does not stop businesses already trading the same day; Seller Hub's banner names the day. A business that withdrew its authority is never in grace. none (as shipped): no grace. Lawyer to confirm.",
});

export const invoicingAuthoritySettings = [
  INVOICING_AUTHORITY_REQUIRED,
  INVOICING_AUTHORITY_VERSION,
  INVOICING_AUTHORITY_TEXT,
  INVOICING_AUTHORITY_HONOUR_EARLIER,
  INVOICING_AUTHORITY_GRACE_UNTIL,
] as const;
