// A permit's rules (docs/design/permits.md §3, PM4, PM5, PM7, Q3): its machine, what each move
// needs and sets, who may file it, when files may be attached, and a fee's bounds. Pure.
import { AppError, stateMachine } from '@platform/kernel';
import { addDays, isPermitDate } from './dates';

export const PERMIT_STATUSES = [
  'not_started',
  'preparing',
  'filed',
  'query_raised',
  'approved',
  'rejected',
  'not_needed',
] as const;
export type PermitStatus = (typeof PERMIT_STATUSES)[number];

/** §3. `approved` is final; a renewal is left (§10). */
export const PERMIT = stateMachine<PermitStatus>('permit', {
  not_started: ['preparing', 'filed', 'not_needed'],
  preparing: ['filed', 'not_needed'],
  filed: ['query_raised', 'approved', 'rejected'],
  query_raised: ['filed', 'approved', 'rejected'],
  approved: [],
  rejected: ['preparing'],
  not_needed: ['not_started'],
});

/** A permit still owed: reminded of its due date (PM6). */
export const OPEN_STATUSES = PERMIT_STATUSES.filter(
  (s) => s !== 'approved' && s !== 'not_needed',
) as readonly PermitStatus[];

export const STAGES = [
  'sanction',
  'commencement',
  'construction',
  'occupancy',
  'utilities',
  'other',
] as const;
export type PermitStage = (typeof STAGES)[number];

export const FILER_KINDS = ['owner', 'architect', 'liaison'] as const;
export type FilerKind = (typeof FILER_KINDS)[number];

export const FEE_KINDS = ['authority_fee', 'professional_fee', 'other'] as const;
export const FEE_PAYERS = ['owner', 'business', 'professional'] as const;

export const NAME_MIN = 3;
export const NAME_MAX = 120;
export const AUTHORITY_MAX = 120;
export const NOTE_MIN = 5;
export const NOTE_MAX = 500;
export const REF_MAX = 80;
export const FILER_NAME_MAX = 80;
export const REGISTRATION_MAX = 60;
export const DOCUMENTS_MAX = 30;
export const FILES_PER_CALL = 20;

/** What a move reads of the permit and the checklist around it. */
export interface PermitFacts {
  status: PermitStatus;
  filedOn: string | null;
  filerKind: FilerKind | null;
  /** Whether a professional filer is named (a network business or a person). */
  filerNamed: boolean;
  validityDays: number | null;
  /** The names of required documents with no file. */
  missingDocuments: readonly string[];
  /** The codes of permits it follows that are neither approved nor not needed. */
  openPrerequisites: readonly string[];
}

export interface MoveInput {
  to: PermitStatus;
  on?: string | null | undefined;
  reference?: string | null | undefined;
  permitNo?: string | null | undefined;
  validUntil?: string | null | undefined;
  note?: string | null | undefined;
}

/** PM4's gates, each a setting per business. */
export interface FilingGates {
  requireDocuments: boolean;
  requirePrerequisites: boolean;
}

/** The fields a move sets on the permit. */
export interface MoveChanges {
  status: PermitStatus;
  filedOn?: string;
  applicationRef?: string;
  approvedOn?: string;
  permitNo?: string | null;
  validUntil?: string | null;
  statusNote: string | null;
}

const refused = (code: string, message: string) => new AppError(code, 422, message);
const conflict = (code: string, message: string, details?: Record<string, unknown>) =>
  new AppError(code, 409, message, details);

const NOTE_NEEDED: readonly PermitStatus[] = [
  'query_raised',
  'rejected',
  'not_needed',
  'not_started',
];

function noteOf(input: MoveInput): string {
  const note = input.note?.trim() ?? '';
  if (note.length < NOTE_MIN || note.length > NOTE_MAX) {
    throw refused('PERMIT_NOTE_REQUIRED', `Say why in ${NOTE_MIN} to ${NOTE_MAX} characters.`);
  }
  return note;
}

/** A date of filing or approval: given, real, not after today and not before `notBefore`. */
function dayOf(on: string | null | undefined, today: string, notBefore: string | null): string {
  if (!on) throw refused('PERMIT_DATE_REQUIRED', 'Give the date it happened.');
  if (!isPermitDate(on) || on > today || (notBefore !== null && on < notBefore)) {
    throw refused(
      'PERMIT_DATE_INVALID',
      notBefore
        ? `The date must be between ${notBefore} and today.`
        : 'The date must be a real date, not after today.',
    );
  }
  return on;
}

/** PM4: what filing (or filing a reply) needs, in order. */
function assertMayFile(facts: PermitFacts, gates: FilingGates): void {
  if (!facts.filerKind || (facts.filerKind !== 'owner' && !facts.filerNamed)) {
    throw conflict(
      'PERMIT_FILER_MISSING',
      'Say who files it first: the owner, or the professional by name.',
    );
  }
  if (gates.requireDocuments && facts.missingDocuments.length > 0) {
    throw conflict('PERMIT_DOCUMENTS_MISSING', 'Attach every document it needs first.', {
      documents: [...facts.missingDocuments],
    });
  }
  if (gates.requirePrerequisites && facts.openPrerequisites.length > 0) {
    throw conflict(
      'PERMIT_PREREQUISITES_OPEN',
      'The permits it follows must be approved (or not needed) first.',
      { permits: [...facts.openPrerequisites] },
    );
  }
}

function approval(facts: PermitFacts, input: MoveInput, today: string): MoveChanges {
  const approvedOn = dayOf(input.on, today, facts.filedOn);
  let validUntil: string | null = null;
  if (input.validUntil) {
    if (!isPermitDate(input.validUntil) || input.validUntil <= approvedOn) {
      throw refused('PERMIT_DATE_INVALID', 'It must be valid until a date after its approval.');
    }
    validUntil = input.validUntil;
  } else if (facts.validityDays !== null) {
    const end = addDays(approvedOn, facts.validityDays);
    validUntil = isPermitDate(end) ? end : null;
  }
  return {
    status: 'approved',
    approvedOn,
    permitNo: input.permitNo?.trim() || null,
    validUntil,
    statusNote: null,
  };
}

/**
 * §3, PM4: the fields a move sets, or the refusal: the machine first, then what the step needs.
 * `today` is India's date.
 */
export function planMove(
  facts: PermitFacts,
  input: MoveInput,
  today: string,
  gates: FilingGates,
): MoveChanges {
  PERMIT.assert(facts.status, input.to);
  const to = input.to;
  if (to === 'filed') {
    assertMayFile(facts, gates);
    const filedOn = dayOf(input.on, today, null);
    const reference = input.reference?.trim();
    return {
      status: to,
      filedOn,
      ...(reference ? { applicationRef: reference } : {}),
      statusNote: null,
    };
  }
  if (to === 'approved') return approval(facts, input, today);
  if (NOTE_NEEDED.includes(to)) return { status: to, statusNote: noteOf(input) };
  return { status: to, statusNote: null };
}

/** Who files a permit: the customer, or a professional by network business or by name. */
export interface FilerInput {
  kind: FilerKind;
  orgId?: string | null | undefined;
  name?: string | null | undefined;
  registrationNo?: string | null | undefined;
}

/** Q3: why a filer does not fit the permit; null when it does. */
export function filerProblem(filer: FilerInput, allowed: readonly FilerKind[]): string | null {
  if (!allowed.includes(filer.kind)) {
    return `This permit cannot be filed by the ${filer.kind}; it takes ${allowed.join(', ')}.`;
  }
  const name = filer.name?.trim() || null;
  const registration = filer.registrationNo?.trim() || null;
  if (filer.kind === 'owner') {
    return filer.orgId || name || registration
      ? 'When the owner files it, name no business or person.'
      : null;
  }
  // The professional may be named later (before filing, PM4), but never twice.
  if (filer.orgId && name) {
    return 'Name either a network business or a person who files it, not both.';
  }
  if (filer.orgId && registration) {
    return 'A registration number goes with a person named, not with a business.';
  }
  return null;
}

/** Q3, §3: the filer is fixed from filing until a rejection; an approved permit is closed. */
export const mayEditFiler = (status: PermitStatus): boolean =>
  status === 'not_started' ||
  status === 'preparing' ||
  status === 'rejected' ||
  status === 'not_needed';

/** PM5: files are added until filing, and to answer a query. */
export const mayAttach = (status: PermitStatus): boolean =>
  status === 'not_started' ||
  status === 'preparing' ||
  status === 'query_raised' ||
  status === 'rejected';

/** PM5: a file leaves a permit only before it is filed. */
export const mayDetach = (status: PermitStatus): boolean =>
  status === 'not_started' || status === 'preparing' || status === 'rejected';

/** PM7: why a fee record does not fit; null when it does. */
export function feeProblem(
  amountPaise: bigint,
  paidOn: string,
  today: string,
  maxPaise: bigint,
): string | null {
  if (amountPaise <= 0n) return 'A fee must be more than nothing.';
  if (amountPaise > maxPaise) return `A fee record is at most ${maxPaise} paise.`;
  if (!isPermitDate(paidOn) || paidOn > today) {
    return 'The date it was paid must be a real date, not after today.';
  }
  return null;
}
