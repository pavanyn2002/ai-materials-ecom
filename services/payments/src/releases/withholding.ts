// Withholding heads (docs/design/adaptability.md §4.3, D-ADAPT-4): what the platform deducts or
// collects from a payee's money, as data. A head's code, citation, rates, applicability and ledger
// accounts live on core-api's register (`tax.withholding.*` at scope `head:<code>`); how a head is
// computed is one of a fixed set of kinds in code. Today's two heads (194-O TDS, s.52 GST TCS) keep
// their breakdown fields, accounts and roles unchanged (C10): `tdsPaise` and the `tcs*Paise`
// fields stay, and equal their heads. A head Payments cannot place is held for Finance, never
// posted under a guessed account (SCR-0039). Pure.
import { AppError, Money } from '@platform/kernel';
import type { EntryLine } from '../ledger/journal';

/** A head's code: stable, as SCR-0039's (`ECOM_TDS`, `GST_TCS`). */
export const HEAD_CODE = /^[A-Z][A-Z0-9_]{1,39}$/;
/** The 194-O TDS head and the s.52 GST TCS head: their fields and accounts are today's. */
export const ECOM_TDS = 'ECOM_TDS';
export const GST_TCS = 'GST_TCS';
export const LEGACY_HEADS = [ECOM_TDS, GST_TCS] as const;
export const isLegacyHead = (code: string): boolean =>
  (LEGACY_HEADS as readonly string[]).includes(code);

/** The computation kinds this release knows (§4.3); a new kind is a release. */
export const COMPUTATIONS = ['rate_on_gross_with_pan', 'rate_on_net_taxable_gst_split'] as const;
export type Computation = (typeof COMPUTATIONS)[number];
export const EXEMPTIONS = ['none', 'fy_aggregate_individual_huf_with_pan'] as const;
export type Exemption = (typeof EXEMPTIONS)[number];
/** Which releases a head applies to: a registered seller's goods, a registered vendor's services, an unregistered payee's supply (s.9(5)). */
export const RELEASE_CLASSES = ['goods', 'services', 'nine_five'] as const;
export type ReleaseClass = (typeof RELEASE_CLASSES)[number];

/**
 * The accounts a head other than today's two may post to: liabilities owed to the government on
 * the payee's behalf. A head naming any other account is held (never a revenue or a payable to
 * someone else). Chart v5 adds `withholding_payable`; a later chart adds more here.
 */
export const HEAD_ACCOUNTS: readonly string[] = ['withholding_payable'];

/** One head's amount in a release breakdown. */
export interface Withholding {
  head: string;
  /** The amount the rate is applied to: the supply's taxable value. */
  basePaise: bigint;
  /** The rate applied; unknown for a breakdown sent before heads (its old fields only). */
  rateBps?: bigint | undefined;
  amountPaise: bigint;
  /** A GST head's halves within a state, or IGST across states. */
  cgstPaise?: bigint | undefined;
  sgstPaise?: bigint | undefined;
  igstPaise?: bigint | undefined;
  /** Why nothing was withheld: the head's exemption kind. */
  exemptReason?: string | undefined;
}

/** A head other than today's two, as the register defines it at the release's instant. */
export interface HeadDefinition {
  code: string;
  computation: Computation;
  exemption: Exemption;
  appliesTo: readonly ReleaseClass[];
  /** One account, or three (CGST, SGST, IGST) for a GST split. */
  ledgerAccounts: readonly string[];
  /** Read only when a release claims the exemption. */
  exemptionCeilingPaise?: bigint | undefined;
}

/** The fields of a breakdown the heads are checked against. */
export interface HeadsInput {
  payeeRef: string;
  payeeKind: 'vendor' | 'seller';
  gstClassification: 'registered' | 'unregistered';
  supplyPaise: bigint;
  supplyTaxablePaise: bigint;
  tdsPaise: bigint;
  tdsExemptReason?: string | undefined;
  tcsCgstPaise: bigint;
  tcsSgstPaise: bigint;
  tcsIgstPaise: bigint;
  withholdings?: readonly Withholding[] | undefined;
  /** The register rows the breakdown was priced with (checked current by the release). */
  settingRefs?: readonly { key: string; value: unknown }[] | undefined;
}

export const releaseClassOf = (
  b: Pick<HeadsInput, 'gstClassification' | 'payeeKind'>,
): ReleaseClass =>
  b.gstClassification === 'unregistered'
    ? 'nine_five'
    : b.payeeKind === 'seller'
      ? 'goods'
      : 'services';

/** Where today's two heads apply, as the code always had it: TCS never on an unregistered supply. */
export const LEGACY_APPLIES_TO: Readonly<Record<string, readonly ReleaseClass[]>> = {
  [ECOM_TDS]: ['goods', 'services', 'nine_five'],
  [GST_TCS]: ['goods', 'services'],
};

/**
 * The old keys today's two heads are priced with (core-api `pricing/settings.ts`, C10): 194-O's
 * rate with PAN and without (Payments does not know which applied), and s.52's.
 */
export const LEGACY_RATE_KEYS: Readonly<Record<string, readonly string[]>> = {
  [ECOM_TDS]: ['tax.tds.ecommerce.rate_bps', 'tax.tds.ecommerce.no_pan_rate_bps'],
  [GST_TCS]: ['tax.gst_tcs.rate_bps'],
};

/** The exemption reason the old field carries for 194-O. */
export const TDS_EXEMPT_REASON = 'below_5_lakh_individual';
/** The exemption reason a head's entry carries: its exemption kind. */
export const EXEMPT_REASON = 'fy_aggregate_individual_huf_with_pan';

/**
 * A breakdown's heads: those it sent, or, for one sent before heads (wire-compatible for one
 * release), today's two from its old fields.
 */
export function withholdingsOf(b: HeadsInput): Withholding[] {
  if (b.withholdings) return [...b.withholdings];
  const tds: Withholding = {
    head: ECOM_TDS,
    basePaise: b.supplyTaxablePaise,
    amountPaise: b.tdsPaise,
    ...(b.tdsExemptReason ? { exemptReason: EXEMPT_REASON } : {}),
  };
  if (b.gstClassification !== 'registered') return [tds];
  const tcs: Withholding = {
    head: GST_TCS,
    basePaise: b.supplyTaxablePaise,
    amountPaise: b.tcsCgstPaise + b.tcsSgstPaise + b.tcsIgstPaise,
    cgstPaise: b.tcsCgstPaise,
    sgstPaise: b.tcsSgstPaise,
    igstPaise: b.tcsIgstPaise,
  };
  return [tds, tcs];
}

/** The heads a breakdown names that are not today's two: the ones the register must define. */
export const newHeadsOf = (b: HeadsInput): string[] =>
  (b.withholdings ?? []).map((w) => w.head).filter((head) => !isLegacyHead(head));

// --- Wire -----------------------------------------------------------------------------------

type WithholdingWire = Record<string, string>;

const AMOUNTS = [
  'basePaise',
  'rateBps',
  'amountPaise',
  'cgstPaise',
  'sgstPaise',
  'igstPaise',
] as const;

/** In a fixed field order, so the breakdown's hash is stable. */
export function withholdingToWire(w: Withholding): WithholdingWire {
  const wire: WithholdingWire = { head: w.head };
  for (const field of AMOUNTS) {
    const value = w[field];
    if (value !== undefined) wire[field] = value.toString();
  }
  if (w.exemptReason) wire.exemptReason = w.exemptReason;
  return wire;
}

export function withholdingFromWire(wire: Readonly<Record<string, unknown>>): Withholding {
  const paise = (field: string): bigint | undefined => {
    const value = wire[field];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string' || !/^(0|[1-9]\d{0,14})$/.test(value)) {
      throw invalid(`withholdings.${field}`, `${field} must be a whole number of paise.`);
    }
    return BigInt(value);
  };
  const head = wire.head;
  if (typeof head !== 'string' || !HEAD_CODE.test(head)) {
    throw invalid('withholdings.head', 'A withholding names its head’s code.');
  }
  const exempt = wire.exemptReason;
  return {
    head,
    basePaise: paise('basePaise') ?? 0n,
    rateBps: paise('rateBps'),
    amountPaise: paise('amountPaise') ?? 0n,
    cgstPaise: paise('cgstPaise'),
    sgstPaise: paise('sgstPaise'),
    igstPaise: paise('igstPaise'),
    exemptReason: typeof exempt === 'string' ? exempt : undefined,
  };
}

// --- Checks ---------------------------------------------------------------------------------

const invalid = (line: string, message: string) =>
  new AppError('BREAKDOWN_INVALID_LINE', 422, message, { line });

/** Held for Finance (adaptability.md §13): the release is refused and a break is opened. */
export const headUnknown = (head: string, reason: string) =>
  new AppError(
    'WITHHOLDING_HEAD_UNKNOWN',
    422,
    `Withholding head ${head} cannot be posted: ${reason}. Finance has it.`,
    { head, reason },
  );

const pct = (paise: bigint, bps: bigint): bigint =>
  Money.percentage(Money.ofPaise(paise), bps).amountPaise;

const gstSplit = (w: Withholding) => ({
  cgst: w.cgstPaise ?? 0n,
  sgst: w.sgstPaise ?? 0n,
  igst: w.igstPaise ?? 0n,
});

/** One withholding's own arithmetic: halves that add up, none negative. */
function checkEntry(w: Withholding): void {
  const { cgst, sgst, igst } = gstSplit(w);
  for (const [field, value] of [
    ['basePaise', w.basePaise],
    ['amountPaise', w.amountPaise],
    ['cgstPaise', cgst],
    ['sgstPaise', sgst],
    ['igstPaise', igst],
  ] as const) {
    if (value < 0n) throw invalid(`withholdings.${field}`, `${w.head}: ${field} is negative.`);
  }
  const split = w.cgstPaise !== undefined || w.sgstPaise !== undefined || w.igstPaise !== undefined;
  if (split && cgst + sgst + igst !== w.amountPaise) {
    throw invalid('withholdings.amountPaise', `${w.head}: the halves do not add up.`);
  }
  if (w.exemptReason && w.amountPaise !== 0n) {
    throw invalid('withholdings.exemptReason', `${w.head}: an exempt head withholds nothing.`);
  }
}

/** The old fields are their heads (wire-compatible for one release): never two answers. */
function checkLegacyFields(b: HeadsInput, byHead: ReadonlyMap<string, Withholding>): void {
  const tds = byHead.get(ECOM_TDS);
  if (!tds) {
    if (b.tdsPaise !== 0n || b.tdsExemptReason) {
      throw invalid('withholdings', 'TDS is deducted but ECOM_TDS is not among the heads.');
    }
  } else if (
    tds.amountPaise !== b.tdsPaise ||
    Boolean(tds.exemptReason) !== Boolean(b.tdsExemptReason)
  ) {
    throw invalid('withholdings', 'tdsPaise must equal the ECOM_TDS head.');
  }
  const tcs = byHead.get(GST_TCS);
  const halves = tcs ? gstSplit(tcs) : { cgst: 0n, sgst: 0n, igst: 0n };
  if (
    halves.cgst !== b.tcsCgstPaise ||
    halves.sgst !== b.tcsSgstPaise ||
    halves.igst !== b.tcsIgstPaise ||
    (tcs !== undefined && tcs.amountPaise !== halves.cgst + halves.sgst + halves.igst)
  ) {
    throw invalid('withholdings', 'The TCS fields must equal the GST_TCS head.');
  }
  for (const w of [tds, tcs]) if (w) checkLegacyHead(b, w);
}

/**
 * The rest of today's head as core-api prices it: its base is the supply's taxable value, only
 * 194-O has an exemption (its kind), and its rate is one the breakdown was priced with, where the
 * breakdown carries both (a breakdown without refs is checked by its amounts, as before heads).
 */
function checkLegacyHead(b: HeadsInput, w: Withholding): void {
  if (w.basePaise !== b.supplyTaxablePaise) {
    throw invalid('withholdings.basePaise', `${w.head}: the base is the supply’s taxable value.`);
  }
  const exemption = w.head === ECOM_TDS ? EXEMPT_REASON : undefined;
  if (w.exemptReason && w.exemptReason !== exemption) {
    throw invalid('withholdings.exemptReason', `${w.head} has no exemption ${w.exemptReason}.`);
  }
  if (w.rateBps === undefined) return;
  const keys = LEGACY_RATE_KEYS[w.head] ?? [];
  const priced = (b.settingRefs ?? []).filter((r) => keys.includes(r.key));
  if (priced.length === 0) return;
  const rate = w.rateBps;
  if (!priced.some((r) => Number.isSafeInteger(r.value) && BigInt(r.value as number) === rate)) {
    throw invalid(
      'withholdings.rateBps',
      `${w.head}: ${rate} bps is not a rate the breakdown was priced with.`,
    );
  }
}

/**
 * A head other than today's two, against its definition: it applies to this release, its base is
 * the supply's taxable value, and its amount is its rate on the base by its computation kind. The
 * rate itself is Pricing's, kept honest by the breakdown's refs (configuration.md §6).
 */
function checkNewHead(
  b: HeadsInput,
  w: Withholding,
  definition: HeadDefinition,
  payeeGrossThisYearPaise: bigint,
): void {
  const where = releaseClassOf(b);
  if (!definition.appliesTo.includes(where)) {
    throw invalid('withholdings.head', `${w.head} does not apply to a ${where} release.`);
  }
  if (w.basePaise !== b.supplyTaxablePaise) {
    throw invalid('withholdings.basePaise', `${w.head}: the base is the supply’s taxable value.`);
  }
  if (w.exemptReason) {
    if (w.exemptReason !== definition.exemption || definition.exemption === 'none') {
      throw invalid('withholdings.exemptReason', `${w.head} has no exemption ${w.exemptReason}.`);
    }
    const ceiling = definition.exemptionCeilingPaise;
    if (ceiling === undefined) {
      throw new AppError(
        'SETTINGS_UNAVAILABLE',
        503,
        `${w.head}'s exemption ceiling is not known.`,
      );
    }
    if (payeeGrossThisYearPaise + b.supplyPaise > ceiling) {
      throw new AppError(
        'WITHHOLDING_EXEMPTION_NOT_APPLICABLE',
        422,
        `The payee passes ${w.head}'s exemption ceiling this financial year with this release.`,
        { head: w.head },
      );
    }
    return;
  }
  if (w.rateBps === undefined) {
    throw invalid('withholdings.rateBps', `${w.head}: the rate applied is missing.`);
  }
  const due = pct(w.basePaise, w.rateBps);
  const { cgst, sgst, igst } = gstSplit(w);
  if (definition.computation === 'rate_on_gross_with_pan') {
    // As 194-O: never zero when due, a deduction rounded to nothing is one paisa; but a head at a
    // rate of 0 withholds nothing (194-O itself, a legacy head, is never checked here).
    const expected = w.rateBps === 0n ? 0n : due > 0n ? due : 1n;
    if (w.amountPaise !== expected || cgst + sgst + igst !== 0n) {
      throw invalid(
        'withholdings.amountPaise',
        `${w.head}: ${w.rateBps} bps of the base is ${expected} paise.`,
      );
    }
    return;
  }
  // rate_on_net_taxable_gst_split: CGST and SGST halves (the odd paisa to CGST), or IGST.
  const intra = igst === 0n && cgst === due - due / 2n && sgst === due / 2n;
  const inter = igst === due && cgst === 0n && sgst === 0n;
  if (w.amountPaise !== due || !(intra || inter)) {
    throw invalid(
      'withholdings.amountPaise',
      `${w.head}: ${w.rateBps} bps of the base is ${due} paise, split by place of supply.`,
    );
  }
}

/**
 * The heads a breakdown sent, checked: each once, its own sums, today's two equal to the old
 * fields, each other head as its definition says. A head with no definition is held.
 */
export function checkWithholdings(
  b: HeadsInput,
  ctx: {
    heads?: ReadonlyMap<string, HeadDefinition> | undefined;
    payeeGrossThisYearPaise: bigint;
  },
): Withholding[] {
  const withholdings = withholdingsOf(b);
  if (!b.withholdings) return withholdings;
  const byHead = new Map<string, Withholding>();
  for (const w of withholdings) {
    if (!HEAD_CODE.test(w.head)) throw invalid('withholdings.head', 'A head is its code.');
    if (byHead.has(w.head)) throw invalid('withholdings.head', `${w.head} appears twice.`);
    byHead.set(w.head, w);
    checkEntry(w);
  }
  checkLegacyFields(b, byHead);
  for (const w of withholdings) {
    if (isLegacyHead(w.head)) continue;
    const definition = ctx.heads?.get(w.head);
    if (!definition) throw headUnknown(w.head, 'it is not a head in force');
    checkNewHead(b, w, definition, ctx.payeeGrossThisYearPaise);
  }
  return withholdings;
}

// --- Postings -------------------------------------------------------------------------------

/** The roles a head's postings carry: today's for today's heads, `wh:<code>` for the others. */
export function rolesOf(head: string): string[] {
  if (head === ECOM_TDS) return ['tds_194o'];
  if (head === GST_TCS) return ['tcs_cgst', 'tcs_sgst', 'tcs_igst'];
  return [`wh:${head}`, `wh:${head}:cgst`, `wh:${head}:sgst`, `wh:${head}:igst`];
}

const credit = (account: string, paise: bigint, role: string, partyRef: string): EntryLine => ({
  account,
  amount: Money.ofPaise(-paise),
  role,
  partyRef,
});

/**
 * The lines of the heads other than today's two (whose lines `checkBreakdown` keeps as they were):
 * each to the account its definition names, owed on the payee's behalf.
 */
export function newHeadLines(
  withholdings: readonly Withholding[],
  heads: ReadonlyMap<string, HeadDefinition> | undefined,
  payeeRef: string,
): EntryLine[] {
  return withholdings
    .filter((w) => !isLegacyHead(w.head))
    .flatMap((w) => {
      const definition = heads?.get(w.head);
      if (!definition) throw headUnknown(w.head, 'it is not a head in force');
      const [first, second, third] = definition.ledgerAccounts;
      if (definition.computation === 'rate_on_gross_with_pan') {
        return [credit(first!, w.amountPaise, `wh:${w.head}`, payeeRef)];
      }
      const { cgst, sgst, igst } = gstSplit(w);
      return [
        credit(first!, cgst, `wh:${w.head}:cgst`, payeeRef),
        credit(second!, sgst, `wh:${w.head}:sgst`, payeeRef),
        credit(third!, igst, `wh:${w.head}:igst`, payeeRef),
      ];
    });
}

// --- Definitions from the register ----------------------------------------------------------

/** The register keys of a head (core-api `pricing/withholding.ts`), read at `head:<code>`. */
export const HEAD_KEYS = {
  heads: 'tax.withholding.heads',
  computation: 'tax.withholding.computation',
  exemption: 'tax.withholding.exemption',
  appliesTo: 'tax.withholding.applies_to',
  ledgerAccounts: 'tax.withholding.ledger_accounts',
  exemptionCeiling: 'tax.withholding.exemption_ceiling_paise',
} as const;

const isList = (value: unknown): value is unknown[] => Array.isArray(value);

/**
 * A head's definition from its register values, or why it cannot be posted (held for Finance):
 * a kind this release does not know, or an account no head may post to.
 */
export function definitionOf(
  code: string,
  values: ReadonlyMap<string, unknown>,
): HeadDefinition | { held: string } {
  const computation = values.get(HEAD_KEYS.computation);
  const exemption = values.get(HEAD_KEYS.exemption);
  const appliesTo = values.get(HEAD_KEYS.appliesTo);
  const accounts = values.get(HEAD_KEYS.ledgerAccounts);
  if (!COMPUTATIONS.includes(computation as Computation)) {
    return { held: `its computation ${String(computation)} is not one this release knows` };
  }
  if (!EXEMPTIONS.includes(exemption as Exemption)) {
    return { held: `its exemption ${String(exemption)} is not one this release knows` };
  }
  if (!isList(appliesTo) || appliesTo.some((c) => !RELEASE_CLASSES.includes(c as ReleaseClass))) {
    return { held: 'its applicability is not readable' };
  }
  const width = computation === 'rate_on_gross_with_pan' ? 1 : 3;
  if (
    !isList(accounts) ||
    accounts.length !== width ||
    accounts.some((a) => typeof a !== 'string' || !HEAD_ACCOUNTS.includes(a))
  ) {
    return { held: `its ledger accounts are not ${width} of ${HEAD_ACCOUNTS.join(', ')}` };
  }
  const ceiling = values.get(HEAD_KEYS.exemptionCeiling);
  return {
    code,
    computation: computation as Computation,
    exemption: exemption as Exemption,
    appliesTo: appliesTo as ReleaseClass[],
    ledgerAccounts: accounts as string[],
    ...(typeof ceiling === 'number' && Number.isSafeInteger(ceiling)
      ? { exemptionCeilingPaise: BigInt(ceiling) }
      : {}),
  };
}

/** Whether a head in force that the breakdown left out would have applied to it. */
export const appliesTo = (b: HeadsInput, appliesToClasses: unknown): boolean =>
  isList(appliesToClasses) && appliesToClasses.includes(releaseClassOf(b));
