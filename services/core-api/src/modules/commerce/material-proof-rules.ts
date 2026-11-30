// Proof of material authenticity's rules (docs/design/material-proof.md §3; TP-06). Pure: no
// database, no clock. A certificate is what the seller declared; a check is what a buyer-side
// person says they saw. Nothing here decides that goods are genuine (P8).

export const CERTIFICATE_KINDS = [
  'mill_test',
  'cement_test',
  'lab_report',
  'bis_licence',
  'maker_certificate',
] as const;
export type CertificateKind = (typeof CERTIFICATE_KINDS)[number];

export const CHECK_OUTCOMES = ['matches', 'mismatch'] as const;
export type CheckOutcome = (typeof CHECK_OUTCOMES)[number];

export const STANDINGS = ['unchecked', 'matches', 'mismatch', 'withdrawn'] as const;
export type Standing = (typeof STANDINGS)[number];

export const CHECKER_KINDS = ['customer', 'business'] as const;
export type CheckerKind = (typeof CHECKER_KINDS)[number];

export type BadgeRole = 'distributor' | 'dealer';

/** Order states a seller attaches certificates in (P2): from payment until delivery. */
const ATTACHABLE = new Set(['paid', 'confirmed', 'dispatched', 'delivered']);
/** Order states a buyer checks in (P5): once the goods left the seller. */
const CHECKABLE = new Set(['dispatched', 'delivered', 'claimed', 'returning', 'released']);

export const mayAttach = (status: string): boolean => ATTACHABLE.has(status);
export const mayCheck = (status: string): boolean => CHECKABLE.has(status);

/** A batch as compared: upper case, without spaces, dashes, dots and slashes. */
export const normaliseBatch = (batch: string): string =>
  batch.toUpperCase().replace(/[\s\-./]/g, '');

export interface CheckInput {
  certificateBatch: string;
  /** The batch the checker read on the goods; null when not read. */
  batchSeen: string | null;
  documentSeen: boolean;
  /** What the checker chose. */
  chosen: CheckOutcome;
  note: string | null;
}

export type CheckVerdict =
  | { ok: true; outcome: CheckOutcome }
  | { ok: false; code: 'CHECK_NO_EVIDENCE' | 'CHECK_NOTE_REQUIRED' };

/**
 * P6: "matches" needs evidence (the batch read equal to the certificate's, or the document seen);
 * a batch read that differs is a mismatch whatever was chosen; a mismatch needs a note.
 */
export function judgeCheck(input: CheckInput): CheckVerdict {
  // A batch with nothing to compare (only spaces or dashes) is no reading.
  const read = input.batchSeen && normaliseBatch(input.batchSeen) !== '' ? input.batchSeen : null;
  const batchDiffers =
    read !== null && normaliseBatch(read) !== normaliseBatch(input.certificateBatch);
  const outcome: CheckOutcome = batchDiffers ? 'mismatch' : input.chosen;
  if (outcome === 'mismatch') {
    return input.note?.trim() ? { ok: true, outcome } : { ok: false, code: 'CHECK_NOTE_REQUIRED' };
  }
  const evidence = read !== null || input.documentSeen;
  return evidence ? { ok: true, outcome } : { ok: false, code: 'CHECK_NO_EVIDENCE' };
}

/** P4: the lines whose category, or one of its ancestors, needs a certificate before it leaves. */
export function requiredLines(
  lines: readonly { lineNo: number; categoryPath: readonly string[] }[],
  isRequired: (categoryId: string) => boolean,
): number[] {
  return lines.filter((l) => l.categoryPath.some(isRequired)).map((l) => l.lineNo);
}

/** P4: the required lines no active certificate names. */
export function missingCertificates(
  required: readonly number[],
  certificates: readonly { lineNos: readonly number[]; withdrawn: boolean }[],
): number[] {
  const covered = new Set(certificates.filter((c) => !c.withdrawn).flatMap((c) => c.lineNos));
  return required.filter((lineNo) => !covered.has(lineNo));
}

/** P3, P5: withdrawn, else the latest check's outcome (ties by id), else unchecked. */
export function standing(
  certificate: { withdrawnAt: Date | null },
  checks: readonly { id: string; outcome: CheckOutcome; checkedAt: Date }[],
): Standing {
  if (certificate.withdrawnAt) return 'withdrawn';
  const latest = latestCheck(checks);
  return latest ? latest.outcome : 'unchecked';
}

/** The latest of a certificate's checks (ties by id). */
export function latestCheck<C extends { id: string; checkedAt: Date }>(
  checks: readonly C[],
): C | undefined {
  return [...checks].sort(
    (a, b) => b.checkedAt.getTime() - a.checkedAt.getTime() || (a.id < b.id ? 1 : -1),
  )[0];
}

/** P7 (supply-chain.md S8): a distributor's badge wins over a dealer's. */
export function strongestBadge(roles: readonly BadgeRole[]): BadgeRole | null {
  if (roles.includes('distributor')) return 'distributor';
  return roles.includes('dealer') ? 'dealer' : null;
}
