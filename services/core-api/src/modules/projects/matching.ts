// Matching and comparison (docs/design/projects.md P2, P4). Pure, so tested without a database.

/** Two or three vendors make a shortlist (PRD §6.1). */
export const SHORTLIST_SIZE = 3;
/** A vendor that stated no capacity takes this many projects at once (a setting's default). */
export const DEFAULT_CAPACITY = 1;

export interface Candidate {
  orgId: string;
  name: string;
  /** Null when the vendor stated none: the default capacity in force (one job at a time). */
  maxConcurrentJobs: number | null;
  verifiedAt: Date | null;
  /** Network's reasons the vendor may not get work now (I2); empty when eligible. */
  reasons: readonly string[];
}

export interface Proposal {
  shortlist: { orgId: string; rank: number; facts: Record<string, unknown> }[];
  /** How many matched the trade and pincode but were left out, by reason. */
  excluded: Record<string, number>;
}

/**
 * P2: eligible vendors with free capacity, fewest open projects first, then the longest verified.
 * Only verifiable facts count; nothing a vendor pays for, nothing anyone types in. Vendors in an
 * active lead trial (pro-app.md V6: verified within 60 days and short of their guaranteed leads)
 * rank ahead of the rest, still only among the eligible with capacity. A vendor that rated this
 * customer low at an earlier release (`lowRated`, two-way-feedback.md F6) ranks after all the
 * others, never excluded. A vendor holding a {Brand} Certified badge for the trade that counts now
 * (`certified`, certification.md B8) ranks ahead of the rest of its group, after the trial. A
 * vendor whose completed projects carry one of the customer's styles (`styleMatched`,
 * portfolio-styles.md S3) ranks ahead of the rest of its group, after the badge. A Pro vendor
 * (`priority`, pro-subscription.md P7) ranks ahead only of vendors equal to it on all of these and
 * on open projects: priority orders equal matches, never over better verifiable data.
 * `/policies/ranking` on the web states this order (compliance.md K4, TC-01 CP5): change both.
 */
export function propose(
  candidates: readonly Candidate[],
  openProjects: ReadonlyMap<string, number>,
  size = SHORTLIST_SIZE,
  trial: ReadonlySet<string> = new Set(),
  lowRated: ReadonlySet<string> = new Set(),
  /** The capacity of a vendor that stated none (a setting). */
  defaultCapacity = DEFAULT_CAPACITY,
  /** Each vendor's styles in common with the customer's (none: no bonus). */
  styleMatched: ReadonlyMap<string, readonly string[]> = new Map(),
  /** Each vendor's badges counting now for the trade, by course code (none: no bonus). */
  certified: ReadonlyMap<string, readonly string[]> = new Map(),
  /** Vendors on Pro now (P7): ahead of equal matches only. */
  priority: ReadonlySet<string> = new Set(),
): Proposal {
  const excluded: Record<string, number> = {};
  const count = (reason: string) => {
    excluded[reason] = (excluded[reason] ?? 0) + 1;
  };
  const able = candidates.filter((c) => {
    if (c.reasons.length > 0) {
      count('ineligible');
      return false;
    }
    if ((openProjects.get(c.orgId) ?? 0) >= (c.maxConcurrentJobs ?? defaultCapacity)) {
      count('no_capacity');
      return false;
    }
    return true;
  });
  const inTrial = (c: Candidate) => (trial.has(c.orgId) ? 0 : 1);
  const rated = (c: Candidate) => (lowRated.has(c.orgId) ? 1 : 0);
  const styled = (c: Candidate) => ((styleMatched.get(c.orgId)?.length ?? 0) > 0 ? 0 : 1);
  const badged = (c: Candidate) => ((certified.get(c.orgId)?.length ?? 0) > 0 ? 0 : 1);
  const pro = (c: Candidate) => (priority.has(c.orgId) ? 0 : 1);
  const ranked = [...able].sort(
    (a, b) =>
      rated(a) - rated(b) ||
      inTrial(a) - inTrial(b) ||
      badged(a) - badged(b) ||
      styled(a) - styled(b) ||
      (openProjects.get(a.orgId) ?? 0) - (openProjects.get(b.orgId) ?? 0) ||
      pro(a) - pro(b) ||
      (a.verifiedAt?.getTime() ?? Infinity) - (b.verifiedAt?.getTime() ?? Infinity) ||
      a.orgId.localeCompare(b.orgId),
  );
  for (const _ of ranked.slice(size)) count('ranked_lower');
  return {
    shortlist: ranked.slice(0, size).map((c, i) => ({
      orgId: c.orgId,
      rank: i + 1,
      facts: {
        openProjects: openProjects.get(c.orgId) ?? 0,
        maxConcurrentJobs: c.maxConcurrentJobs ?? defaultCapacity,
        verifiedAt: c.verifiedAt?.toISOString() ?? null,
        ...(trial.has(c.orgId) ? { trial: true } : {}),
        ...(lowRated.has(c.orgId) ? { ratedCustomerLow: true } : {}),
        ...(styled(c) === 0 ? { styleMatch: [...styleMatched.get(c.orgId)!] } : {}),
        ...(badged(c) === 0 ? { certified: [...certified.get(c.orgId)!] } : {}),
        ...(pro(c) === 0 ? { priority: true } : {}),
      },
    })),
    excluded,
  };
}

/** The parts of a rendered quote (templates.md §3) the comparison reads. */
export interface QuoteForComparison {
  quoteId: string;
  vendorOrgId: string;
  vendorName: string;
  version: number;
  document: {
    sections: {
      lines: {
        workItemId: string;
        name: string;
        unit: string;
        quantity: string;
        rate: { ratePaise: string | null };
        amountPaise: string | null;
      }[];
    }[];
    totals: { taxablePaise: string; gstPaise: string; totalPaise: string };
  };
}

/** A decimal quantity (up to three places) in thousandths, exactly; never through a float. */
export const toThousandths = (value: string): bigint => {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0').slice(0, 3));
};

/**
 * P4: lines aligned by work item across vendors, with what differs: the rate, the quantity, or a
 * line one vendor has and another lacks. A vendor quoting a work item in several rooms is summed.
 */
export function compare(quotes: readonly QuoteForComparison[]) {
  const byVendor = quotes.map((q) => {
    const lines = new Map<
      string,
      {
        name: string;
        unit: string;
        quantity: bigint;
        amountPaise: bigint;
        ratePaise: string | null;
        /** The vendor priced this work item differently in different rooms. */
        mixedRates: boolean;
      }
    >();
    for (const line of q.document.sections.flatMap((s) => s.lines)) {
      const quantity = toThousandths(line.quantity);
      const current = lines.get(line.workItemId);
      const mixedRates =
        current !== undefined && (current.mixedRates || current.ratePaise !== line.rate.ratePaise);
      lines.set(line.workItemId, {
        name: line.name,
        unit: line.unit,
        quantity: (current?.quantity ?? 0n) + quantity,
        amountPaise: (current?.amountPaise ?? 0n) + BigInt(line.amountPaise ?? '0'),
        ratePaise: mixedRates ? null : line.rate.ratePaise,
        mixedRates,
      });
    }
    return { quote: q, lines };
  });
  const workItems = [...new Set(byVendor.flatMap((v) => [...v.lines.keys()]))];
  const thousandths = (q: bigint) => {
    const fraction = (q % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
    return fraction ? `${q / 1000n}.${fraction}` : String(q / 1000n);
  };
  const rows = workItems.map((workItemId) => {
    const cells = byVendor.map(({ quote, lines }) => {
      const line = lines.get(workItemId);
      return line
        ? {
            vendorOrgId: quote.vendorOrgId,
            quantity: thousandths(line.quantity),
            ratePaise: line.ratePaise,
            amountPaise: String(line.amountPaise),
          }
        : { vendorOrgId: quote.vendorOrgId, quantity: null, ratePaise: null, amountPaise: null };
    });
    const present = cells.filter((c) => c.quantity !== null);
    const mixed = byVendor.some((v) => v.lines.get(workItemId)?.mixedRates);
    const first = byVendor.find((v) => v.lines.has(workItemId))!.lines.get(workItemId)!;
    return {
      workItemId,
      name: first.name,
      unit: first.unit,
      cells,
      differs: {
        missing: present.length < cells.length,
        quantity: new Set(present.map((c) => c.quantity)).size > 1,
        rate: mixed || new Set(present.map((c) => c.ratePaise)).size > 1,
      },
    };
  });
  const totals = quotes.map((q) => BigInt(q.document.totals.totalPaise));
  const lowest = totals.length ? totals.reduce((a, b) => (b < a ? b : a)) : 0n;
  return {
    vendors: quotes.map((q) => ({
      vendorOrgId: q.vendorOrgId,
      vendorName: q.vendorName,
      quoteId: q.quoteId,
      version: q.version,
      totals: q.document.totals,
      lowest: BigInt(q.document.totals.totalPaise) === lowest,
    })),
    rows,
  };
}

/** S3: the customer's styles a vendor's completed projects also carry, in the customer's order. */
export const styleMatch = (
  customerStyles: readonly string[],
  vendorStyles: ReadonlySet<string>,
): string[] => customerStyles.filter((s) => vendorStyles.has(s));

/** Portfolio-styles.md S1: one to three distinct terms, each an active style. */
export const MAX_PROJECT_STYLES = 3;
export function styleTagsProblem(
  styles: readonly string[],
  active: ReadonlySet<string>,
): string | null {
  if (new Set(styles).size !== styles.length) return 'Choose each style once.';
  if (styles.length > MAX_PROJECT_STYLES) return `Choose at most ${MAX_PROJECT_STYLES} styles.`;
  const unknown = styles.filter((s) => !active.has(s));
  if (unknown.length > 0) return `Not a style on the list: ${unknown.join(', ')}.`;
  return null;
}
