// Engineering records' rules (docs/design/project-schedule.md T9, §3): the kinds, the one-way state
// machine, what each step needs and who may sign. Pure.

export const RECORD_KINDS = [
  'structural_check',
  'site_check',
  'drawing_inspection',
  'quality_check',
  'snag',
] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export const RECORD_STATUSES = ['open', 'done', 'signed_off', 'void'] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

export const SEVERITIES = ['minor', 'major', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const RESULTS = ['pass', 'fail', 'fixed'] as const;
export type RecordResult = (typeof RESULTS)[number];

export const SIGNOFF_BY = ['owner', 'owner_or_supervisor'] as const;
export type SignoffBy = (typeof SIGNOFF_BY)[number];

export const TITLE_MIN = 3;
export const TITLE_MAX = 120;
export const DETAIL_MAX = 1_000;
export const LOCATION_MAX = 120;
export const DRAWING_MAX = 80;
export const RESULT_NOTE_MAX = 500;
export const ENGINEER_NAME_MIN = 2;
export const ENGINEER_NAME_MAX = 80;
export const REGISTRATION_MAX = 60;
export const SIGNOFF_NOTE_MAX = 500;
export const REASON_MIN = 5;
export const REASON_MAX = 500;
export const RECORDS_CEILING = 10_000;

/** T9: each state and where it may go. */
const MOVES: Readonly<Record<RecordStatus, readonly RecordStatus[]>> = {
  open: ['done', 'void'],
  done: ['signed_off', 'open', 'void'],
  signed_off: [],
  void: [],
};

export const canMove = (from: RecordStatus, to: RecordStatus): boolean => MOVES[from].includes(to);

/** A snag is fixed; any other record passes or fails. */
export function resultFits(kind: RecordKind, result: RecordResult): boolean {
  return kind === 'snag' ? result === 'fixed' : result !== 'fixed';
}

export interface RaiseInput {
  kind: RecordKind;
  title: string;
  detail: string | null;
  location: string | null;
  drawingRef: string | null;
  severity: Severity | null;
}

const within = (text: string | null, max: number) => text === null || text.length <= max;

/** What a new record must satisfy: a snag has a severity and nothing else has one. */
export function raiseProblems(input: RaiseInput): string[] {
  const problems: string[] = [];
  const title = input.title.trim();
  if (title.length < TITLE_MIN || title.length > TITLE_MAX) {
    problems.push(`Give a title of ${TITLE_MIN} to ${TITLE_MAX} characters.`);
  }
  if (!within(input.detail, DETAIL_MAX))
    problems.push(`The detail is at most ${DETAIL_MAX} characters.`);
  if (!within(input.location, LOCATION_MAX)) {
    problems.push(`The location is at most ${LOCATION_MAX} characters.`);
  }
  if (!within(input.drawingRef, DRAWING_MAX)) {
    problems.push(`The drawing reference is at most ${DRAWING_MAX} characters.`);
  }
  if ((input.kind === 'snag') !== (input.severity !== null)) {
    problems.push(
      input.kind === 'snag' ? 'A snag needs a severity.' : 'Only a snag has a severity.',
    );
  }
  return problems;
}

export interface SignoffInput {
  engineerName: string;
  registrationNo: string | null;
  note: string | null;
}

/** T9: a sign-off names the engineer, with a registration number when the business asks for one. */
export function signoffProblems(input: SignoffInput, requireRegistration: boolean): string[] {
  const problems: string[] = [];
  const name = input.engineerName.trim();
  if (name.length < ENGINEER_NAME_MIN || name.length > ENGINEER_NAME_MAX) {
    problems.push(
      `Give the engineer's name, ${ENGINEER_NAME_MIN} to ${ENGINEER_NAME_MAX} characters.`,
    );
  }
  const registration = input.registrationNo?.trim() ?? '';
  if (requireRegistration && registration.length === 0) {
    problems.push('Give the engineer’s registration number.');
  }
  if (registration.length > REGISTRATION_MAX) {
    problems.push(`The registration number is at most ${REGISTRATION_MAX} characters.`);
  }
  if (!within(input.note, SIGNOFF_NOTE_MAX)) {
    problems.push(`The note is at most ${SIGNOFF_NOTE_MAX} characters.`);
  }
  return problems;
}

/** The signer's standing: an owner, or a supervisor where the business allows it. */
export const mayCosign = (by: SignoffBy, owner: boolean): boolean =>
  owner || by === 'owner_or_supervisor';
