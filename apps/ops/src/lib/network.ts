// Vendors, sellers and trade buyers as Ops work them (network.md §3, ops-operations.md §5,
// trade-accounts.md §4): states in words, the decisions the party state machine allows from each
// state, eligibility reasons, checks awaiting review, warnings and trade tiers. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { age } from './orders';

type PartyDetail =
  CoreApiPaths['/admin/network/parties/{orgId}']['get']['responses'][200]['content']['application/json'];
export type OpsParty = PartyDetail['party'];
export type OpsCheck = PartyDetail['checks'][number];
export type OpsWarning = PartyDetail['warnings'][number];
/** TC-06 (service-licences.md SL6, SL8): a licence the party sent, and what its services lack. */
export type OpsLicence = PartyDetail['licences'][number];
export type OpsLicencesMissing = PartyDetail['licencesMissing'][number];

export const LICENCE_STATUS: Record<OpsLicence['status'], { label: string; tone: Tone }> = {
  submitted: { label: 'To review', tone: 'warning' },
  verified: { label: 'Verified', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
};
/**
 * Whether the party's payout account is created at the aggregator and not yet activated (FI-07):
 * activation arrives by itself, so the party page reads itself again until it does.
 */
export const payoutAccountInFlight = (party: Pick<OpsParty, 'payoutStatus'>): boolean =>
  party.payoutStatus === 'created';
export type PartyStatus = OpsParty['status'];
export type PartyKind = OpsParty['kind'];
export type Decision = 'approve' | 'return' | 'reject' | 'suspend' | 'reinstate';
export type WarningReason = OpsWarning['reason'];

export const PARTY_STATUS: Record<PartyStatus, { label: string; tone: Tone }> = {
  in_review: { label: 'In review', tone: 'warning' },
  verified: { label: 'Verified', tone: 'success' },
  suspended: { label: 'Suspended', tone: 'danger' },
  rejected: { label: 'Rejected', tone: 'neutral' },
  draft: { label: 'Draft', tone: 'neutral' },
};

/** The queue's views, in order; the first (in review) is the default. */
export const PARTY_VIEWS: readonly { key: PartyStatus; label: string }[] = [
  { key: 'in_review', label: 'In review' },
  { key: 'verified', label: 'Verified' },
  { key: 'suspended', label: 'Suspended' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'draft', label: 'Drafts' },
];

export const KIND_LABEL: Record<PartyKind, string> = {
  vendor: 'Vendor',
  seller: 'Seller',
  trade_buyer: 'Trade buyer',
};

/** A party's legal form in words, cased as written ("LLP", not "Llp"), as Pro and Seller say it. */
export const BUSINESS_TYPE_LABEL: Record<OpsParty['businessType'], string> = {
  individual: 'Individual',
  proprietorship: 'Proprietorship',
  partnership: 'Partnership',
  private_limited: 'Private limited company',
  public_limited: 'Public limited company',
  llp: 'LLP',
  trust: 'Trust',
  society: 'Society',
};

/** What a trade buyer's business does (trade-accounts.md §2). */
export const PROFESSION_LABEL: Record<NonNullable<OpsParty['profession']>, string> = {
  interior_designer: 'Interior designer',
  architect: 'Architect',
  contractor: 'Contractor',
  other: 'Another trade',
};

/** Who may have a trade tier (trade-accounts.md Q1): trade buyers, and vendors buying in Pro. */
export const hasTradeTier = (kind: PartyKind) => kind === 'trade_buyer' || kind === 'vendor';

/** A tier as Pricing names one, or null ("none") to take it away; undefined when malformed. */
export function tierOf(raw: string): string | null | undefined {
  if (raw === 'none') return null;
  return /^[a-z][a-z0-9_]{1,31}$/.test(raw) ? raw : undefined;
}

export const isPartyKind = (value: string): value is PartyKind => Object.hasOwn(KIND_LABEL, value);

export const DECISION: Record<Decision, { label: string; hint: string }> = {
  approve: { label: 'Approve', hint: 'References and other checks are done: verify the party.' },
  reject: { label: 'Reject', hint: 'The application is refused.' },
  suspend: { label: 'Suspend', hint: 'Stops new work until reinstated.' },
  reinstate: { label: 'Reinstate', hint: 'Verify the party again after a suspension.' },
  return: {
    label: 'Return to draft',
    hint: 'The party can change its details and submit again; it gets no work meanwhile.',
  },
};

/**
 * The decisions Ops may take from a status (network.md §3). Draft → in review is the party's own
 * submit, so a draft has none here.
 */
export function allowedDecisions(status: PartyStatus): Decision[] {
  switch (status) {
    case 'in_review':
      return ['approve', 'return', 'reject'];
    case 'verified':
      return ['suspend', 'return'];
    case 'suspended':
      return ['reinstate', 'return'];
    case 'rejected':
      return ['return'];
    case 'draft':
      return [];
  }
}

export const isDecision = (value: string): value is Decision => Object.hasOwn(DECISION, value);

/** Why a party may not get work now (core-api's `IneligibleReason`), in plain words. */
export const INELIGIBLE_REASON: Record<string, string> = {
  not_verified: 'Not verified yet.',
  background_check_missing: 'No completed background check.',
  background_check_adverse: 'The latest background check is adverse and not cleared.',
  background_check_expired: 'The background check has expired; a new one is due.',
  turnover_declaration_due: 'The turnover declaration for this financial year is due.',
  payout_not_active: 'The payout account is not active yet.',
  payout_outdated:
    'The business details changed since the payout account opened; it must be onboarded again.',
};

export const ineligibleReason = (code: string) =>
  INELIGIBLE_REASON[code] ?? `Not eligible: ${code.replaceAll('_', ' ')}.`;

export const CHECK_STATUS: Record<OpsCheck['status'], { label: string; tone: Tone }> = {
  requested: { label: 'Requested', tone: 'neutral' },
  pending: { label: 'With the provider', tone: 'info' },
  clear: { label: 'Clear', tone: 'success' },
  adverse: { label: 'Adverse', tone: 'danger' },
  failed: { label: 'Provider refused', tone: 'warning' },
  withdrawn: { label: 'Consent withdrawn', tone: 'neutral' },
};

/** Whom a check is about (R2-30, pro-team.md T4): the business, or one member of its team. */
export type ScopedCheck = OpsCheck & { scope: 'party' | 'member'; memberUserId: string | null };

/** A party detail's checks: the business's own first, then each team member's, as core-api orders them. */
export const scopedChecks = (
  detail: Pick<PartyDetail, 'checks' | 'memberChecks'>,
): ScopedCheck[] => [
  ...detail.checks.map((c) => ({ ...c, scope: 'party' as const, memberUserId: null })),
  ...detail.memberChecks.map((c) => ({
    ...c,
    scope: 'member' as const,
    memberUserId: c.subjectUserId,
  })),
];

/** An adverse check nobody has cleared or upheld yet: Ops' review is due. */
export const awaitingReview = (check: Pick<OpsCheck, 'status' | 'reviewOutcome'>) =>
  check.status === 'adverse' && check.reviewOutcome === null;

export const WARNING_REASON: Record<WarningReason, string> = {
  quality: 'Quality of work',
  conduct: 'Conduct',
  delay: 'Delays',
  documents: 'Documents',
  other: 'Other',
};

export const isWarningReason = (value: string): value is WarningReason =>
  Object.hasOwn(WARNING_REASON, value);

/** Warnings newest first, whatever order they arrive in. */
export const newestFirst = (warnings: readonly OpsWarning[]): OpsWarning[] =>
  [...warnings].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

/** A note of 3 to `max` characters once trimmed, else null. */
export function noteOf(raw: string, max: number): string | null {
  const note = raw.trim();
  return note.length >= 3 && note.length <= max ? note : null;
}

/** The most an approver writes to override a PAN name mismatch (core-api's limit). */
export const MAX_OVERRIDE_REASON = 500;

/** Why an approver overrides a PAN name mismatch: 10 to 500 characters once trimmed, else null. */
export function overrideReasonOf(raw: string): string | null {
  const reason = raw.trim();
  return reason.length >= 10 && reason.length <= MAX_OVERRIDE_REASON ? reason : null;
}

/** The API's refusal in this queue's words: generic codes would talk about orders. */
export function networkError(code: string): string {
  if (code === 'INVALID_TRANSITION' || code === 'CONFLICT') return 'party_state';
  if (code === 'FORBIDDEN') return 'network_forbidden';
  return code;
}

export interface PartyRow {
  orgId: string;
  status: PartyStatus;
  statusLabel: string;
  tone: Tone;
  name: string;
  kind: string;
  /** Never the full PAN: core-api gives only its last four characters. */
  pan: string;
  gst: string;
  place: string;
  waiting: string;
  /** "Invited by <seller>" when a seller invited this party (supplier-invites.md V5), else null. */
  invited: string | null;
}

/** A party as the queue lists it: the detail's party, plus the seller that invited it (R2-53). */
export type ListedParty = OpsParty & { invitedBy?: string | null };

export function partyRow(party: ListedParty, now: Date): PartyRow {
  const status = PARTY_STATUS[party.status];
  return {
    orgId: party.orgId,
    status: party.status,
    statusLabel: status.label,
    tone: status.tone,
    name: party.legalName,
    kind: KIND_LABEL[party.kind],
    pan: `••••••${party.panLast4}`,
    gst: party.gstin ?? 'Unregistered',
    place: party.registeredAddress
      ? `${party.registeredAddress.city}, ${party.registeredAddress.state}`
      : '—',
    // Since the last change: submitting or a decision moves it.
    waiting: age(party.updatedAt, now),
    invited: party.invitedBy ? `Invited by ${party.invitedBy}` : null,
  };
}
