// Editing an unpaid personal order (docs/design/buyer-extras.md DL2, DL3; FG-13): whether a
// checkout may be edited, and the lines an edit leaves to be priced again. Pure.

/** DL2: why a checkout cannot be edited, the first that applies. */
export const EDIT_BLOCKERS = [
  'paid',
  'lapsed',
  'business',
  'not_from_cart',
  'payment_method',
  'deposit',
  'installation',
  'samples',
  'boq',
  'transport',
] as const;
export type EditBlocker = (typeof EDIT_BLOCKERS)[number];

export interface EditFacts {
  status: 'pending_payment' | 'paid' | 'lapsed';
  buyerOrgId: string | null;
  procurementContextId: string | null;
  projectId: string | null;
  rfqId: string | null;
  callOffId: string | null;
  payWith: string;
  hasEmiPlan: boolean;
  installationPaise: bigint;
  hasDeposit: boolean;
  hasSamples: boolean;
  hasBoqRows: boolean;
  hasTransportChoice: boolean;
}

/** DL2: null when the checkout may be edited. */
export function editBlocker(f: EditFacts): EditBlocker | null {
  if (f.status === 'paid') return 'paid';
  if (f.status === 'lapsed') return 'lapsed';
  if (f.buyerOrgId !== null || f.procurementContextId !== null || f.projectId !== null) {
    return 'business';
  }
  if (f.rfqId !== null || f.callOffId !== null) return 'not_from_cart';
  if (f.payWith !== 'checkout' || f.hasEmiPlan) return 'payment_method';
  if (f.hasDeposit) return 'deposit';
  if (f.installationPaise > 0n) return 'installation';
  if (f.hasSamples) return 'samples';
  if (f.hasBoqRows) return 'boq';
  if (f.hasTransportChoice) return 'transport';
  return null;
}

/** DL3: at most this many units of a line after an edit. */
export const EDIT_MAX_QUANTITY = 10_000;

export const EDIT_PROBLEMS = [
  'unknown_line',
  'repeated_line',
  'quantity',
  'unchanged',
  'empty',
] as const;
export type EditProblem = (typeof EDIT_PROBLEMS)[number];

/** A goods line of the checkout as it stands. */
export interface EditableLine {
  orderId: string;
  lineNo: number;
  variantId: string;
  offerId: string;
  quantity: number;
}

export interface LineEdit {
  orderId: string;
  lineNo: number;
  /** 0 drops the line. */
  quantity: number;
}

export type EditOutcome =
  | {
      ok: true;
      /** Every line that stays, with its quantity after the edit, in the checkout's order. */
      wanted: { variantId: string; offerId: string; quantity: number }[];
      /** The variants of the lines dropped (DL5: they leave the cart too). */
      dropped: string[];
    }
  | { ok: false; problem: EditProblem };

const keyOf = (l: { orderId: string; lineNo: number }) => `${l.orderId}:${l.lineNo}`;

/**
 * DL3: the checkout's lines after the edit. A line not named keeps its quantity; one named takes
 * the new one (0 drops it). Refused when a named line is not the checkout's, is named twice, or
 * its quantity is out of bounds; when nothing changes; or when nothing is left.
 */
export function editedLines(
  lines: readonly EditableLine[],
  edits: readonly LineEdit[],
): EditOutcome {
  const known = new Map(lines.map((l) => [keyOf(l), l]));
  const asked = new Map<string, number>();
  for (const e of edits) {
    const key = keyOf(e);
    if (!known.has(key)) return { ok: false, problem: 'unknown_line' };
    if (asked.has(key)) return { ok: false, problem: 'repeated_line' };
    if (!Number.isInteger(e.quantity) || e.quantity < 0 || e.quantity > EDIT_MAX_QUANTITY) {
      return { ok: false, problem: 'quantity' };
    }
    asked.set(key, e.quantity);
  }
  const after = lines.map((l) => ({ line: l, quantity: asked.get(keyOf(l)) ?? l.quantity }));
  if (after.every((a) => a.quantity === a.line.quantity))
    return { ok: false, problem: 'unchanged' };
  const kept = after.filter((a) => a.quantity > 0);
  if (kept.length === 0) return { ok: false, problem: 'empty' };
  return {
    ok: true,
    wanted: kept.map((a) => ({
      variantId: a.line.variantId,
      offerId: a.line.offerId,
      quantity: a.quantity,
    })),
    dropped: after.filter((a) => a.quantity === 0).map((a) => a.line.variantId),
  };
}
