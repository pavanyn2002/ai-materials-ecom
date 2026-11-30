// Keys other services read (docs/design/configuration.md §2, §6): core-api owns the register, so
// Payments' keys are declared here and read through `GET /internal/settings/values`. Each default
// is the constant it replaced (C10).
import { RETENTION_BOUNDS } from '@platform/kernel';
import { brandSetting } from './registry-brand';
import { defineGroup, defineSetting } from './registry';
import type { SettingsReader } from './service';
import { boolean, duration, enumOf, int, listOf, text } from './types';

const SAC = '^[0-9]{4,8}$';
const statutory = {
  kind: 'statutory',
  timing: 'dated',
  approval: 'two',
  edit: 'config:tax:manage',
  scopes: ['default'],
  public: false,
} as const;

export const FEE_SAC = defineSetting({
  ...statutory,
  key: 'invoice.fees.sac',
  type: text(8, SAC),
  unit: 'text',
  default: '998599',
  group: 'Tax and invoices › SAC codes',
  label: "SAC on the platform's fees",
  help: 'The SAC on commission and platform-fee invoices.',
});

export const DEFAULT_SERVICE_SAC = defineSetting({
  ...statutory,
  key: 'invoice.services.default_sac',
  type: text(8, SAC),
  unit: 'text',
  default: '9954',
  group: 'Tax and invoices › SAC codes',
  label: 'SAC on services without their own',
  help: 'The SAC on a service invoice when the service carries none of its own.',
});

/** Payments' invoice kinds, each numbered in its own series (CGST Rule 46). */
export const INVOICE_KINDS = [
  'commission',
  'platform_fee',
  'service_9_5',
  'supply',
  'credit_note',
  // {Brand}'s invoice for a Pro subscription's charge (pro-subscription.md §2).
  'subscription',
  // FG-05: a supplier's debit notes, in a series per supplier (gst-documents.md §3).
  'debit_note',
] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

const PREFIX_DEFAULTS: Record<InvoiceKind, string> = {
  commission: 'CM',
  platform_fee: 'PF',
  service_9_5: 'SV',
  supply: 'SP',
  credit_note: 'CN',
  subscription: 'SB',
  debit_note: 'DN',
};
const PREFIX_LABELS: Record<InvoiceKind, string> = {
  commission: 'Commission invoices',
  platform_fee: 'Platform-fee invoices',
  service_9_5: 'Section 9(5) service invoices',
  supply: "Suppliers' service invoices",
  credit_note: 'Credit notes',
  subscription: 'Pro subscription invoices',
  debit_note: 'Debit notes and supplementary invoices',
};

/** A series' prefix; Payments reads it at the start of the invoice's financial year. */
const prefixSetting = (kind: InvoiceKind) =>
  defineSetting({
    key: `invoice.series.${kind}.prefix`,
    type: text(4, '^[A-Z0-9]{1,4}$'),
    unit: 'text',
    default: PREFIX_DEFAULTS[kind],
    kind: 'commercial',
    timing: 'dated',
    approval: 'two',
    edit: 'config:tax:manage',
    scopes: ['default'],
    public: false,
    group: 'Tax and invoices › Invoice numbers',
    label: `${PREFIX_LABELS[kind]}: prefix`,
    help: 'One to four capitals or digits. A change applies from the next 1 April: a series never changes within a financial year (Rule 46).',
  });

export const SERIES_PREFIX = Object.fromEntries(
  INVOICE_KINDS.map((kind) => [kind, prefixSetting(kind)]),
) as Record<InvoiceKind, ReturnType<typeof prefixSetting>>;

/**
 * An invoice number's layout: `{prefix}`, `{fy}` (`2627`) and `{seq:N}` (4 to 6 digits), each
 * once, with up to two `/` or `-`: at most 16 characters once filled (Rule 46).
 */
export const SERIES_PATTERN = defineSetting({
  ...statutory,
  key: 'invoice.series.pattern',
  // Each token exactly once and at most two separators: 4 + 4 + 6 + 2 = 16 characters at most.
  type: text(
    40,
    '^(?=.*[{]prefix[}])(?=.*[{]fy[}])(?=.*[{]seq:[4-6][}])(?!.*[{]prefix[}].*[{]prefix[}])(?!.*[{]fy[}].*[{]fy[}])(?!.*[{]seq.*[{]seq)(?:[{](?:prefix|fy|seq:[4-6])[}]|[/-]){3,5}$',
  ),
  unit: 'text',
  default: '{prefix}/{fy}/{seq:6}',
  group: 'Tax and invoices › Invoice numbers',
  label: 'Invoice number layout',
  help: 'The tokens {prefix}, {fy} and {seq:N} (N from 4 to 6 digits), each once, with up to two / or - between. A change applies from the next 1 April.',
});

/**
 * The line text on each kind of invoice Payments issues (S4, R2-75), and `goods` for a seller's
 * goods invoice; read at the invoice's date and kept on it. Credit notes carry their reason.
 */
const TEXT_DEFAULTS = {
  commission: 'Commission for marketplace facilitation',
  platform_fee: 'Platform fee',
  service_9_5: 'Services supplied through the platform (CGST Act s.9(5): platform is the supplier)',
  supply: 'Services supplied (invoice issued by the platform on the supplier’s behalf)',
  goods: 'Goods supplied (invoice issued by the platform on the supplier’s behalf)',
  subscription: 'Pro subscription',
  // A project's monthly workspace fee (project-billing.md D8): its invoice is a `subscription`'s.
  project_fee: 'Project workspace fee',
} as const;
export type InvoiceTextKind = keyof typeof TEXT_DEFAULTS;
const TEXT_LABELS: Record<InvoiceTextKind, string> = {
  commission: 'Commission invoices',
  platform_fee: 'Platform-fee invoices',
  service_9_5: 'Section 9(5) service invoices',
  supply: "Suppliers' service invoices",
  goods: "Suppliers' goods invoices",
  subscription: 'Pro subscription invoices',
  project_fee: 'Project workspace fee invoices',
};

export const INVOICE_TEXT = Object.fromEntries(
  (Object.keys(TEXT_DEFAULTS) as InvoiceTextKind[]).map((kind) => [
    kind,
    defineSetting({
      key: `invoice.text.${kind}`,
      type: text(200, '^[^<>\\n]+$'),
      unit: 'text',
      default: TEXT_DEFAULTS[kind],
      kind: 'commercial',
      timing: 'dated',
      approval: 'two',
      edit: 'config:tax:manage',
      scopes: ['default'],
      public: false,
      group: 'Tax and invoices › Invoice wording',
      label: `${TEXT_LABELS[kind]}: line text`,
      help: 'What the invoice says was supplied. An invoice keeps the text in force on its date; a change of meaning is a tax question first.',
    }),
  ]),
) as Record<InvoiceTextKind, ReturnType<typeof defineSetting<ReturnType<typeof text>>>>;

// S3 (R2-74): limits, windows, lists and retention other services read, each the constant or env
// default it replaced (C10). Payments, Comms and Identity read them through the values route,
// kept 30 seconds, falling back to the last value read and then to these defaults (§7): only tax
// fails closed. The payment windows are core-api's to apply: it sends `expiresAt` with an intent.
const operations = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'config:manage',
  scopes: ['default'],
  public: false,
} as const;
/** DPDP and the IT Act set floors; the company chooses at or above them, with a second person. */
const retention = {
  ...operations,
  approval: 'two',
  unit: 'days',
  group: 'Privacy › Retention',
} as const;

/** An unpaid checkout, booking or milestone lapses after this; the refunds policy publishes it. */
export const PAYMENT_WINDOW = defineSetting({
  ...operations,
  timing: 'dated',
  approval: 'two',
  policy: 'refunds',
  public: true,
  key: 'checkout.payment.window_minutes',
  type: duration('minutes', { min: 5, max: 24 * 60 }),
  unit: 'minutes',
  default: 30,
  group: 'Orders › Payment',
  label: 'Time to pay',
  help: 'Minutes a customer has to pay a checkout, booking or milestone before it lapses. Published in the refunds policy.',
});

/** When a payment intent made at `now` lapses: the register's window for its method (S3). */
export const intentExpiry = (
  settings: SettingsReader,
  method: 'checkout' | 'bank_transfer',
  now: Date,
): Date =>
  method === 'bank_transfer'
    ? new Date(now.getTime() + settings.at(BANK_TRANSFER_WINDOW, now) * 3_600_000)
    : new Date(now.getTime() + settings.at(PAYMENT_WINDOW, now) * 60_000);

/**
 * The longest a material checkout's bank-transfer account may stay open
 * (`commerce.checkout.bank_transfer.window_hours`, material-bank-transfer.md T3). Here, not in
 * Commerce, because whatever is reserved for a checkout until it is paid (its stock, its
 * promotions' budget) must outlive it.
 */
export const CHECKOUT_TRANSFER_WINDOW_MAX_HOURS = 72;

export const BANK_TRANSFER_WINDOW = defineSetting({
  ...operations,
  public: true,
  key: 'payments.bank_transfer.window_hours',
  type: duration('hours', { min: 1, max: 14 * 24 }),
  unit: 'hours',
  default: 72,
  group: 'Projects and payments › Bank transfers',
  label: 'Time to pay by bank transfer',
  help: 'Hours a milestone’s virtual account stays open for the customer’s transfer.',
});

export const LINK_DEFAULT_DAYS = defineSetting({
  ...operations,
  key: 'payments.links.default_days',
  type: int({ min: 1, max: 30 }),
  unit: 'days',
  default: 7,
  group: 'Projects and payments › Payment links',
  label: 'A payment link lasts',
  help: 'Days a payment link stays open when its maker sets none.',
});

export const LINK_MAX_DAYS = defineSetting({
  ...operations,
  key: 'payments.links.max_days',
  type: int({ min: 1, max: 30 }),
  unit: 'days',
  default: 30,
  group: 'Projects and payments › Payment links',
  label: 'A payment link lasts at most',
  help: 'The longest a payment link may stay open; at most 30 days.',
});

const reconciliation = { ...operations, group: 'Finance › Reconciliation' } as const;

export const RECONCILIATION_GRACE = defineSetting({
  ...reconciliation,
  key: 'finance.reconciliation.grace_days',
  type: int({ min: 1, max: 14 }),
  unit: 'days',
  default: 2,
  label: 'Aggregator may report late by',
  help: 'Days the aggregator has to report a ledger record before it counts as missing.',
});

export const RECONCILIATION_LOOKBACK = defineSetting({
  ...reconciliation,
  key: 'finance.reconciliation.lookback_days',
  type: int({ min: 7, max: 90 }),
  unit: 'days',
  default: 30,
  label: 'Days compared',
  help: 'How far back each daily run compares the ledger with the aggregator’s reports.',
});

export const RECONCILIATION_RUN_HOUR = defineSetting({
  ...reconciliation,
  key: 'finance.reconciliation.run_after_minutes_ist',
  type: int({ min: 0, max: 24 * 60 - 1 }),
  unit: 'minutes',
  default: 6 * 60 + 30,
  label: 'Daily run after (minutes past midnight, IST)',
  help: 'The daily jobs run once the aggregator’s report for yesterday is out: 390 is 06:30.',
});

export const PAYOUT_WAIT = defineSetting({
  ...reconciliation,
  key: 'finance.reconciliation.payout_wait_hours',
  type: duration('hours', { min: 1, max: 168 }),
  unit: 'hours',
  default: 24,
  label: 'A payout pending this long is a break',
  help: 'Hours a payout may wait for its payee’s account before Finance sees it as a break.',
});

export const WEBHOOK_RETENTION = defineSetting({
  ...retention,
  key: 'privacy.retention.webhook_payloads_days',
  type: int(RETENTION_BOUNDS['privacy.retention.webhook_payloads_days']),
  default: 90,
  label: 'Payment webhook bodies kept',
  help: 'Days the aggregator’s raw webhook bodies (payers’ contact and bank details) are kept for forensics, then erased.',
});

export const MESSAGE_RETENTION = defineSetting({
  ...retention,
  key: 'privacy.retention.message_payloads_days',
  type: int(RETENTION_BOUNDS['privacy.retention.message_payloads_days']),
  default: 90,
  label: 'Message variables kept',
  help: 'Days a sent message’s variables (names, codes, addresses) are kept, then erased.',
});

export const INBOX_RETENTION = defineSetting({
  ...retention,
  key: 'privacy.retention.inbox_days',
  type: int(RETENTION_BOUNDS['privacy.retention.inbox_days']),
  default: 366,
  label: 'Inbox messages kept',
  help: 'Days inbox messages are kept; at least a year (DPDP Rules r.8(3)).',
});

export const ACCESS_LOG_RETENTION = defineSetting({
  ...retention,
  key: 'privacy.retention.access_logs_days',
  type: int(RETENTION_BOUNDS['privacy.retention.access_logs_days']),
  default: 366,
  label: 'Codes, sessions and access logs kept',
  help: 'Days sign-in codes, sessions and access logs are kept; at least a year (DPDP Rules r.8(3)).',
});

/**
 * Comms' staff alert lists; empty means the deployment's own list (its env) still applies. They
 * carry payouts, refunds and customers' requests, so a second person confirms a change, and every
 * address is on the brand's own domains (`brandDomainProblems`).
 */
const ALERT_LISTS = ['finance', 'support', 'presales'] as const;
export type AlertList = (typeof ALERT_LISTS)[number];
const EMAIL = '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$';
const alertList = (list: AlertList) =>
  defineSetting({
    ...operations,
    approval: 'two',
    key: `comms.lists.${list}`,
    type: listOf(text(254, EMAIL), 20),
    unit: 'text',
    default: [] as string[],
    group: 'Comms › Staff alerts',
    label: `${list[0]!.toUpperCase()}${list.slice(1)} alerts go to`,
    help: 'Staff email addresses on the brand’s own domains (the sender’s or the support address’s, or a subdomain); empty keeps the deployment’s own list. A second person confirms a change.',
  });
export const ALERT_LIST = Object.fromEntries(ALERT_LISTS.map((l) => [l, alertList(l)])) as Record<
  AlertList,
  ReturnType<typeof alertList>
>;

export const PHONE_CHANNEL_ORDER = defineSetting({
  ...operations,
  key: 'comms.phone.channel_order',
  type: listOf(enumOf(['sms', 'whatsapp'] as const), 2),
  unit: 'choice',
  default: ['sms', 'whatsapp'] as ('sms' | 'whatsapp')[],
  group: 'Comms › Channels',
  label: 'Phone messages go by',
  help: 'The order a message to a phone tries its channels: the first that the person can receive.',
});

/**
 * The in-app notification centre's window (communications.md §7.1, TP-17, TF-10):
 * how many days of a person's notifications are listed, counted and marked. Older ones are only
 * no longer shown; the rows are kept for `privacy.retention.inbox_days`.
 */
export const INBOX_SHOWN_DAYS = defineSetting({
  ...operations,
  key: 'comms.inbox.shown_days',
  type: int({ min: 7, max: 366 }),
  unit: 'days',
  default: 180,
  group: 'Comms › Notifications',
  label: 'Notifications listed for',
  help: 'Days of a person’s notifications the app’s notification centre lists, counts as unread and marks read (180 as shipped). Older ones stay stored for the inbox retention, but are not shown.',
});

/**
 * Consent on SMS and WhatsApp (docs/design/messaging-consent.md §4; plan TC-05): the
 * version of the words the preferences page shows, whether a general marketing consent reaches
 * the phone channels, and the words a number sends to stop or allow offers. Each is the lawyer's
 * to confirm; two people.
 */
const consent = {
  ...operations,
  approval: 'two',
  group: 'Comms › Consent',
} as const;

const KEYWORD = '^[A-Za-z][A-Za-z ]{0,29}$';

export const CONSENT_NOTICE_VERSION = defineSetting({
  ...consent,
  key: 'comms.consent.notice_version',
  type: text(40, '^[a-z0-9][a-z0-9.-]*$'),
  unit: 'text',
  default: 'channels-2026-11',
  label: 'Consent words’ version',
  help: 'The version of the words the preferences page shows next to each SMS and WhatsApp choice; every opt-in and opt-out made there records it. Give a new version when the words change. Lawyer to confirm the words.',
});

export const CONSENT_PHONE_OWN_OPT_IN = defineSetting({
  ...consent,
  key: 'comms.consent.phone_own_opt_in',
  type: boolean(),
  unit: 'flag',
  default: false,
  label: 'SMS and WhatsApp offers need their own opt-in',
  help: 'On: agreeing to offers and news turns them on by email and push only; SMS and WhatsApp each wait for the person to switch them on. Off (as shipped): the general consent turns every channel on, and its record is the proof on each. Either way an offer goes by SMS or WhatsApp only with a stored opt-in on it. Lawyer to confirm (TRAI’s commercial communications regulations, WhatsApp’s business policy).',
});

export const CONSENT_STOP_WORDS = defineSetting({
  ...consent,
  key: 'comms.consent.stop_words',
  type: listOf(text(30, KEYWORD), 10),
  unit: 'text',
  default: ['STOP', 'UNSUBSCRIBE'],
  label: 'Words that stop offers',
  help: 'A message from a number that is only one of these words (any case) stops offers to that number on both SMS and WhatsApp; messages about orders, bookings and project work still reach it. Lawyer to confirm.',
  valueCheck: (value) =>
    Array.isArray(value) && value.length === 0 ? ['at least one word must stop offers'] : [],
});

export const CONSENT_START_WORDS = defineSetting({
  ...consent,
  key: 'comms.consent.start_words',
  type: listOf(text(30, KEYWORD), 10),
  unit: 'text',
  default: ['START'],
  label: 'Words that allow offers again',
  help: 'A message from a number that is only one of these words lifts that number’s stop; offers still go only where the person opted in. Lawyer to confirm.',
});

export const INVITE_DAYS = defineSetting({
  ...operations,
  public: true,
  key: 'identity.invites.ttl_days',
  type: int({ min: 1, max: 30 }),
  unit: 'days',
  default: 7,
  group: 'Accounts › Invitations',
  label: 'An invitation lasts',
  help: 'Days a team invitation stays open.',
});

// `identity.signup.self_serve_kinds` (the organisations people may open themselves) is held back:
// nothing yet lets Ops open an organisation for someone, so a kind left out would be a dead end.
// Identity keeps the check with every kind open; the key returns with an Ops create-org route.

/**
 * Search's storefront filters and synonyms (search.md §2, storefront-gaps.md Q1; R2-74), read by
 * Search through the internal route: a query uses the values held, never waiting on core-api.
 */
const search = { ...operations, edit: 'catalogue:manage', group: 'Storefront › Search' } as const;

export const SEARCH_DISPATCH_WINDOWS = defineSetting({
  ...search,
  key: 'search.offers.dispatch_windows_days',
  type: listOf(int({ min: 1, max: 60 }), 6),
  unit: 'days',
  default: [1, 3, 7],
  // The storefront's filter offers these choices, so web reads them (R2-74).
  public: true,
  label: 'Dispatch filter',
  help: 'The "dispatched within" choices, in days, rising. A link naming another is answered without it.',
});

export const SEARCH_PRICE_BAND_EDGES = defineSetting({
  ...search,
  key: 'search.offers.price_band_edges_paise',
  type: listOf(int({ min: 1, max: 1_000_000_000_000 }), 8),
  unit: 'paise',
  default: [50_000, 200_000, 1_000_000, 5_000_000],
  label: 'Price bands',
  help: 'Where one price band ends and the next starts, rising; the first starts at zero, the last has no top.',
});

/** Solr synonym lines, lowercase ASCII as queries are folded: `a, b` or `a => b`. */
const WORDS = '[a-z0-9]+( [a-z0-9]+)*(, [a-z0-9]+( [a-z0-9]+)*)*';
export const SEARCH_SYNONYMS = defineSetting({
  ...search,
  key: 'search.synonyms.rules',
  type: listOf(text(200, `^${WORDS}( => ${WORDS})?$`), 200),
  unit: 'text',
  default: ['ply, plywood', 'wp => waterproof', 'tiles, tile', 'laminate, lam', 'cement, opc'],
  label: 'Synonyms',
  help: '"a, b" makes words interchangeable; "a => b" reads a as b. Used by the next index Search builds (a rebuild).',
});

export const serviceSettings = [
  FEE_SAC,
  DEFAULT_SERVICE_SAC,
  ...INVOICE_KINDS.map((kind) => SERIES_PREFIX[kind]),
  SERIES_PATTERN,
  ...Object.values(INVOICE_TEXT),
  PAYMENT_WINDOW,
  BANK_TRANSFER_WINDOW,
  LINK_DEFAULT_DAYS,
  LINK_MAX_DAYS,
  RECONCILIATION_GRACE,
  RECONCILIATION_LOOKBACK,
  RECONCILIATION_RUN_HOUR,
  PAYOUT_WAIT,
  WEBHOOK_RETENTION,
  MESSAGE_RETENTION,
  INBOX_RETENTION,
  ACCESS_LOG_RETENTION,
  ...ALERT_LISTS.map((list) => ALERT_LIST[list]),
  PHONE_CHANNEL_ORDER,
  INBOX_SHOWN_DAYS,
  // TC-05 (messaging-consent.md §4).
  CONSENT_NOTICE_VERSION,
  CONSENT_PHONE_OWN_OPT_IN,
  CONSENT_STOP_WORDS,
  CONSENT_START_WORDS,
  INVITE_DAYS,
  SEARCH_DISPATCH_WINDOWS,
  SEARCH_PRICE_BAND_EDGES,
  SEARCH_SYNONYMS,
] as const;

const BRAND_FROM = brandSetting('brand.email.from_address');
const BRAND_SUPPORT = brandSetting('brand.email.support_address');
const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1).toLowerCase();

/**
 * Why a staff list sends outside the company: an address not on the domain of the brand's sender
 * or support address, nor a subdomain of one. A domain's parent is never taken (`co.in`).
 */
export function brandDomainProblems(values: Readonly<Record<string, unknown>>): string[] {
  const own = [values[BRAND_FROM.key], values[BRAND_SUPPORT.key]]
    .filter((v): v is string => typeof v === 'string')
    .map(domainOf);
  return ALERT_LISTS.flatMap((list) =>
    ((values[ALERT_LIST[list].key] as string[] | undefined) ?? [])
      .filter((address) => {
        const domain = domainOf(address);
        return !own.some((d) => domain === d || domain.endsWith(`.${d}`));
      })
      .map((address) => `${address} is not on the brand’s own domains (${own.join(', ')})`),
  );
}

/** §2: the link limits fit together; staff lists stay on the brand's domains. */
export const serviceSettingGroups = [
  defineGroup({
    keys: [LINK_DEFAULT_DAYS, LINK_MAX_DAYS],
    check: (values) =>
      (values[LINK_DEFAULT_DAYS.key] as number) > (values[LINK_MAX_DAYS.key] as number)
        ? ['a link’s usual life is within its longest']
        : [],
  }),
  defineGroup({
    keys: [...ALERT_LISTS.map((list) => ALERT_LIST[list]), BRAND_FROM, BRAND_SUPPORT],
    check: brandDomainProblems,
  }),
  defineGroup({
    keys: [PHONE_CHANNEL_ORDER],
    check: (values) =>
      (values[PHONE_CHANNEL_ORDER.key] as unknown[]).length === 0
        ? ['phone messages need a channel']
        : once(values[PHONE_CHANNEL_ORDER.key]),
  }),
  defineGroup({
    keys: [SEARCH_DISPATCH_WINDOWS],
    check: (values) => rising(values[SEARCH_DISPATCH_WINDOWS.key], 'dispatch choices'),
  }),
  defineGroup({
    keys: [SEARCH_PRICE_BAND_EDGES],
    check: (values) => rising(values[SEARCH_PRICE_BAND_EDGES.key], 'price band edges'),
  }),
];

/** A list of at least one number, each above the one before it. */
function rising(list: unknown, what: string): string[] {
  const items = list as number[];
  if (items.length === 0) return [`the ${what} need at least one value`];
  return items.every((v, i) => i === 0 || v > items[i - 1]!) ? [] : [`the ${what} must rise`];
}

/** A list naming each choice once. */
function once(list: unknown): string[] {
  const items = list as unknown[];
  return new Set(items).size === items.length ? [] : ['a choice is listed twice'];
}
