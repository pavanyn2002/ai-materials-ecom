// Stamp duty on the documents a project is signed with (docs/design/stamp-duty.md ST1–ST4; plan
// TC-03): which rule of `projects.stamp_duty.rules` falls on a document, the duty it comes to,
// and why a list of rules does not fit together. Every value in a rule is the lawyer's to confirm.
// Pure.

/** The documents a project is signed with: its first contract, and each version a change makes. */
export const STAMP_DOCUMENTS = ['works_contract', 'works_contract_change'] as const;
export type StampDocument = (typeof STAMP_DOCUMENTS)[number];

/** `fixed`: one amount per document; `ad_valorem`: a rate on the contract's value. */
export const STAMP_COMPUTATIONS = ['fixed', 'ad_valorem'] as const;
export type StampComputation = (typeof STAMP_COMPUTATIONS)[number];

/** Who bears the duty, as the contract states it: one party, or both in equal shares. */
export const STAMP_PAYERS = ['customer', 'vendor', 'shared'] as const;
export type StampPayer = (typeof STAMP_PAYERS)[number];

export const STAMP_PATTERNS = {
  code: '^[A-Z][A-Z0-9_]{1,39}$',
  /** A two-digit GST state code (29 is Karnataka), as every other per-state value is keyed. */
  state: '^[0-9]{2}$',
} as const;

/** The highest duty a rule may give, ₹1 crore, and the highest rate, 10%. */
export const MAX_STAMP_PAISE = 1_000_000_000;
export const MAX_STAMP_RATE_BPS = 1_000;
export const MAX_STAMP_RULES = 200;

/** One rule as `projects.stamp_duty.rules` holds it. */
export type StampRule = {
  code: string;
  /** Off: the rule is kept but no duty is stamped under it (each ships off: lawyer to confirm). */
  enabled: boolean;
  state: string;
  document: StampDocument;
  /** The provision, as the contract prints it. */
  article: string;
  computation: StampComputation;
  fixedPaise?: number | undefined;
  rateBps?: number | undefined;
  minPaise?: number | undefined;
  maxPaise?: number | undefined;
  payer: StampPayer;
};

/** The duty a contract version fixes when it is drawn up, kept in its document (ST2). */
export interface ContractStamp {
  ruleCode: string;
  /** The site's GST state code, and its name as the contract prints it. */
  stateCode: string;
  stateName: string;
  document: StampDocument;
  article: string;
  /** Whole rupees, in paise, as a string (Money's wire form). */
  dutyPaise: string;
  payer: StampPayer;
}

/**
 * The rules as shipped and as migration 0168 seeds them: Karnataka's works contracts, OFF. The
 * article, the duty (₹500) and the payer are placeholders until a lawyer confirms them.
 */
export const SHIPPED_STAMP_RULES: readonly StampRule[] = [
  {
    code: 'KA_WORKS_CONTRACT',
    enabled: false,
    state: '29',
    document: 'works_contract',
    article:
      'the Karnataka Stamp Act, 1957, Schedule, Article 5(i-d) (placeholder: lawyer to confirm)',
    computation: 'fixed',
    fixedPaise: 50_000,
    payer: 'shared',
  },
];

const RUPEE = 100n;

/**
 * The duty a rule comes to on a document of `valuePaise` (ST3): its fixed amount, or its rate on
 * the value rounded up to the whole rupee, then held within its least and most. Never negative.
 */
export function stampDuty(rule: StampRule, valuePaise: bigint): bigint {
  let duty: bigint;
  if (rule.computation === 'fixed') {
    duty = BigInt(rule.fixedPaise ?? 0);
  } else {
    const exact = valuePaise * BigInt(rule.rateBps ?? 0);
    const paise = (exact + 9_999n) / 10_000n;
    duty = ((paise + RUPEE - 1n) / RUPEE) * RUPEE;
  }
  if (rule.minPaise !== undefined && duty < BigInt(rule.minPaise)) duty = BigInt(rule.minPaise);
  if (rule.maxPaise !== undefined && duty > BigInt(rule.maxPaise)) duty = BigInt(rule.maxPaise);
  return duty < 0n ? 0n : duty;
}

/**
 * ST2: the stamp a document fixes: the enabled rule for its state and kind, with its duty. None
 * (no rule, the rule off, or a duty of ₹0): the document is signed without a stamp, as before.
 */
export function stampFor(
  rules: readonly StampRule[],
  input: { stateCode: string; stateName: string; document: StampDocument; valuePaise: bigint },
): ContractStamp | null {
  const rule = rules.find(
    (r) => r.enabled && r.state === input.stateCode && r.document === input.document,
  );
  if (!rule) return null;
  const duty = stampDuty(rule, input.valuePaise);
  if (duty <= 0n) return null;
  return {
    ruleCode: rule.code,
    stateCode: input.stateCode,
    stateName: input.stateName,
    document: input.document,
    article: rule.article,
    dutyPaise: String(duty),
    payer: rule.payer,
  };
}

/** C1: why a list of rules does not fit together; empty when it does. */
export function stampRulesProblems(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const rules = value as StampRule[];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const r of rules) {
    const where = `${r.state}/${r.document}`;
    if (seen.has(where)) problems.push(`${r.code}: another rule is for ${where}`);
    seen.add(where);
    if (r.computation === 'fixed') {
      if (r.fixedPaise === undefined) problems.push(`${r.code}: a fixed duty needs fixedPaise`);
      if (r.rateBps !== undefined || r.minPaise !== undefined || r.maxPaise !== undefined)
        problems.push(`${r.code}: a fixed duty takes no rateBps, minPaise or maxPaise`);
    } else {
      if (r.rateBps === undefined) problems.push(`${r.code}: an ad valorem duty needs rateBps`);
      if (r.fixedPaise !== undefined)
        problems.push(`${r.code}: an ad valorem duty takes no fixedPaise`);
      if (r.minPaise !== undefined && r.maxPaise !== undefined && r.minPaise > r.maxPaise)
        problems.push(`${r.code}: minPaise is above maxPaise`);
    }
    // A rule switched on that can only come to ₹0 would never stamp anything.
    if (
      r.enabled &&
      (r.computation === 'fixed' ? r.fixedPaise === 0 : r.rateBps === 0 && !r.minPaise)
    )
      problems.push(`${r.code}: switched on, it comes to ₹0`);
    // A duty in force is whole rupees, as stamps are sold.
    for (const [name, paise] of [
      ['fixedPaise', r.fixedPaise],
      ['minPaise', r.minPaise],
      ['maxPaise', r.maxPaise],
    ] as const) {
      if (paise !== undefined && paise % 100 !== 0)
        problems.push(`${r.code}: ${name} must be whole rupees`);
    }
  }
  return problems;
}
