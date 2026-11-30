// Drawings, transmittals and RFIs' rules (docs/design/drawings-rfis.md D2 to D9, §3): the kinds,
// the limits, an RFI's one-way moves, the overdue rule and the order RFIs are listed in, and what
// taking the design adds. Pure.

export const DISCIPLINES = [
  'architectural',
  'structural',
  'electrical',
  'plumbing',
  'mechanical',
  'interior',
  'landscape',
  'civil',
  'other',
] as const;
export type Discipline = (typeof DISCIPLINES)[number];

export const REVISION_STATUSES = ['current', 'superseded'] as const;
export type RevisionStatus = (typeof REVISION_STATUSES)[number];

export const RECIPIENT_KINDS = [
  'client',
  'consultant',
  'subcontractor',
  'authority',
  'other',
] as const;
export type RecipientKind = (typeof RECIPIENT_KINDS)[number];

export const TRANSMITTAL_PURPOSES = ['information', 'approval', 'construction', 'record'] as const;
export type TransmittalPurpose = (typeof TRANSMITTAL_PURPOSES)[number];

export const TRANSMITTAL_STATUSES = ['issued', 'acknowledged'] as const;
export type TransmittalStatus = (typeof TRANSMITTAL_STATUSES)[number];

export const RFI_STATUSES = ['open', 'answered', 'closed'] as const;
export type RfiStatus = (typeof RFI_STATUSES)[number];

export const ASSIGNEE_KINDS = ['member', 'client'] as const;
export type AssigneeKind = (typeof ASSIGNEE_KINDS)[number];

export const NUMBER_MAX = 40;
export const DRAWING_TITLE_MIN = 2;
export const DRAWING_TITLE_MAX = 120;
export const MARK_MAX = 10;
export const REVISION_NOTE_MAX = 500;
export const FILES_CEILING = 20;
export const DRAWINGS_CEILING = 5_000;
export const RECIPIENT_MIN = 2;
export const RECIPIENT_MAX = 120;
export const TRANSMITTAL_NOTE_MAX = 500;
export const ACK_NOTE_MAX = 300;
export const TRANSMITTAL_REVISIONS_MAX = 50;
export const SUBJECT_MIN = 3;
export const SUBJECT_MAX = 120;
export const QUESTION_MIN = 5;
export const QUESTION_MAX = 2_000;
export const ANSWER_MAX = 2_000;
export const CLOSE_NOTE_MAX = 500;
export const DUE_DAYS_CEILING = 90;
/** An RFI is due at most this many days ahead. */
export const DUE_AHEAD_MAX = 365;

const within = (text: string | null | undefined, min: number, max: number) => {
  const length = text?.trim().length ?? 0;
  return length >= min && length <= max;
};

/** A drawing number: letters, digits and the usual separators, 1 to 40 characters (D2). */
export const NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/;
/** A revision mark: letters, digits and `.`/`-`, 1 to 10 characters (R10). */
export const MARK_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;

export const numberOk = (value: string) =>
  within(value, 1, NUMBER_MAX) && NUMBER_PATTERN.test(value.trim());
export const markOk = (value: string) =>
  within(value, 1, MARK_MAX) && MARK_PATTERN.test(value.trim());

/** Two numbers or marks are the same ignoring case and the spaces around them (D2). */
export const sameKey = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export interface NewDrawingInput {
  number: string;
  title: string;
  revision: NewRevisionInput;
}

export interface NewRevisionInput {
  mark: string;
  note: string | null;
  mediaIds: readonly string[];
}

/** What a new revision must satisfy (D2, D4): a mark, a short note, 1 to `maxFiles` distinct files. */
export function revisionProblems(input: NewRevisionInput, maxFiles: number): string[] {
  const problems: string[] = [];
  if (!markOk(input.mark)) {
    problems.push(`Give a revision mark of 1 to ${MARK_MAX} letters or digits.`);
  }
  if ((input.note?.trim().length ?? 0) > REVISION_NOTE_MAX) {
    problems.push(`The note is at most ${REVISION_NOTE_MAX} characters.`);
  }
  const files = new Set(input.mediaIds);
  if (files.size === 0 || files.size > maxFiles || files.size !== input.mediaIds.length) {
    problems.push(`Attach 1 to ${maxFiles} files, each once.`);
  }
  return problems;
}

/** What a new drawing must satisfy, with its first revision. */
export function drawingProblems(input: NewDrawingInput, maxFiles: number): string[] {
  const problems: string[] = [];
  if (!numberOk(input.number)) {
    problems.push(`Give a drawing number of 1 to ${NUMBER_MAX} letters, digits, dots or dashes.`);
  }
  if (!within(input.title, DRAWING_TITLE_MIN, DRAWING_TITLE_MAX)) {
    problems.push(`Give a title of ${DRAWING_TITLE_MIN} to ${DRAWING_TITLE_MAX} characters.`);
  }
  return [...problems, ...revisionProblems(input.revision, maxFiles)];
}

export interface TransmittalInput {
  recipientKind: RecipientKind;
  recipient: string | null;
  note: string | null;
  revisionIds: readonly string[];
}

/** D6: the client needs no name, anyone else does; 1 to 50 distinct revisions. */
export function transmittalProblems(input: TransmittalInput): string[] {
  const problems: string[] = [];
  if (input.recipientKind === 'client') {
    if (input.recipient?.trim()) problems.push('A transmittal to the client names no one else.');
  } else if (!within(input.recipient, RECIPIENT_MIN, RECIPIENT_MAX)) {
    problems.push(`Say who it goes to, ${RECIPIENT_MIN} to ${RECIPIENT_MAX} characters.`);
  }
  if ((input.note?.trim().length ?? 0) > TRANSMITTAL_NOTE_MAX) {
    problems.push(`The note is at most ${TRANSMITTAL_NOTE_MAX} characters.`);
  }
  const ids = new Set(input.revisionIds);
  if (
    ids.size === 0 ||
    ids.size > TRANSMITTAL_REVISIONS_MAX ||
    ids.size !== input.revisionIds.length
  ) {
    problems.push(`Issue 1 to ${TRANSMITTAL_REVISIONS_MAX} drawing revisions, each once.`);
  }
  return problems;
}

export interface RfiInput {
  subject: string;
  question: string;
  assigneeKind: AssigneeKind;
  assigneeId: string | null;
}

/** What a new RFI must satisfy: a subject, a question, and an assignee that fits its kind. */
export function rfiProblems(input: RfiInput): string[] {
  const problems: string[] = [];
  if (!within(input.subject, SUBJECT_MIN, SUBJECT_MAX)) {
    problems.push(`Give a subject of ${SUBJECT_MIN} to ${SUBJECT_MAX} characters.`);
  }
  if (!within(input.question, QUESTION_MIN, QUESTION_MAX)) {
    problems.push(`Ask the question in ${QUESTION_MIN} to ${QUESTION_MAX} characters.`);
  }
  if ((input.assigneeKind === 'member') !== (input.assigneeId !== null)) {
    problems.push(
      input.assigneeKind === 'member'
        ? 'Name the member who answers.'
        : 'The client is the project’s customer; name no one else.',
    );
  }
  return problems;
}

/** Days between two calendar dates (`YYYY-MM-DD`), `to` minus `from`. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** A calendar date `days` after `date`. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const REAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** D8: a due date is a real date from today to a year ahead; null when it is not. */
export function dueProblem(dueOn: string, today: string): string | null {
  if (!REAL_DATE.test(dueOn) || addDays(dueOn, 0) !== dueOn) return 'Give a real date.';
  const ahead = daysBetween(today, dueOn);
  if (ahead < 0) return 'An RFI cannot be due before today.';
  if (ahead > DUE_AHEAD_MAX) return 'An RFI is due within a year.';
  return null;
}

/** D7: each state and where it may go. */
const RFI_MOVES: Readonly<Record<RfiStatus, readonly RfiStatus[]>> = {
  open: ['answered', 'closed'],
  answered: ['closed'],
  closed: [],
};

export const rfiCanMove = (from: RfiStatus, to: RfiStatus): boolean => RFI_MOVES[from].includes(to);

/** D8: open and past its due day in India's calendar. */
export const isOverdue = (rfi: { status: RfiStatus; dueOn: string }, today: string): boolean =>
  rfi.status === 'open' && rfi.dueOn < today;

export interface Orderable {
  id: string;
  status: RfiStatus;
  dueOn: string;
  number: number;
  answeredAt: Date | null;
  closedAt: Date | null;
}

const rankOf = (rfi: Orderable, today: string) =>
  isOverdue(rfi, today) ? 0 : rfi.status === 'open' ? 1 : rfi.status === 'answered' ? 2 : 3;

const at = (date: Date | null) => date?.getTime() ?? 0;

/**
 * D8: overdue first (the oldest due first), then open by due date, then answered (latest first),
 * then closed (latest first); ties by number.
 */
export function rfiOrder<T extends Orderable>(rfis: readonly T[], today: string): T[] {
  return [...rfis].sort((a, b) => {
    const rank = rankOf(a, today) - rankOf(b, today);
    if (rank !== 0) return rank;
    if (a.status === 'open') return a.dueOn.localeCompare(b.dueOn) || a.number - b.number;
    if (a.status === 'answered') return at(b.answeredAt) - at(a.answeredAt) || a.number - b.number;
    return at(b.closedAt) - at(a.closedAt) || a.number - b.number;
  });
}

/** A drawing version handed to the project from its design (TX-01), as the register reads it. */
export interface HandedDrawingVersion {
  deliverableId: string;
  versionId: string;
  versionNumber: number;
  title: string;
  sheetRef: string | null;
  /** The files the contractor may have: previews, and working files once funded (FE7). */
  mediaIds: string[];
}

/** What the register holds of the design: its drawings by deliverable and versions taken. */
export interface RegisterFacts {
  /** The register's drawings: their number and the deliverable they came from, if any. */
  drawings: { id: string; number: string; designDeliverableId: string | null }[];
  /** The design versions already in the register. */
  takenVersionIds: ReadonlySet<string>;
}

export type DesignStep =
  | { do: 'add'; number: string; title: string; mark: string; version: HandedDrawingVersion }
  | { do: 'revise'; drawingId: string; mark: string; version: HandedDrawingVersion }
  | {
      do: 'skip';
      versionId: string;
      title: string;
      why: 'taken' | 'older' | 'number_taken' | 'no_files';
    };

/** The mark a design version takes in the register: `D` and its number (R10). */
export const designMark = (versionNumber: number) => `D${versionNumber}`;

/**
 * D5: for each deliverable, its newest handed version not yet taken becomes a new drawing (its
 * sheet reference or `D-<n>` as the number) or a revision of the drawing it came from; older
 * versions and versions already taken are skipped, as is a number another drawing already uses.
 */
export function designSteps(
  handed: readonly HandedDrawingVersion[],
  register: RegisterFacts,
): DesignStep[] {
  const byDeliverable = new Map<string, HandedDrawingVersion[]>();
  for (const version of handed) {
    byDeliverable.set(version.deliverableId, [
      ...(byDeliverable.get(version.deliverableId) ?? []),
      version,
    ]);
  }
  const numbers = register.drawings.map((d) => d.number);
  const steps: DesignStep[] = [];
  let fallback = 0;
  for (const [deliverableId, versions] of byDeliverable) {
    const sorted = [...versions].sort((a, b) => b.versionNumber - a.versionNumber);
    const [newest, ...older] = sorted;
    for (const version of older) {
      steps.push({
        do: 'skip',
        versionId: version.versionId,
        title: version.title,
        why: register.takenVersionIds.has(version.versionId) ? 'taken' : 'older',
      });
    }
    if (!newest) continue;
    const skip = (why: 'taken' | 'number_taken' | 'no_files') =>
      steps.push({ do: 'skip', versionId: newest.versionId, title: newest.title, why });
    if (register.takenVersionIds.has(newest.versionId)) {
      skip('taken');
      continue;
    }
    if (newest.mediaIds.length === 0) {
      skip('no_files');
      continue;
    }
    const mark = designMark(newest.versionNumber);
    const existing = register.drawings.find((d) => d.designDeliverableId === deliverableId);
    if (existing) {
      steps.push({ do: 'revise', drawingId: existing.id, mark, version: newest });
      continue;
    }
    let number = newest.sheetRef?.trim() ?? '';
    if (!number || !numberOk(number)) {
      do {
        fallback += 1;
        number = `D-${fallback}`;
      } while (numbers.some((n) => sameKey(n, number)));
    }
    if (numbers.some((n) => sameKey(n, number))) {
      skip('number_taken');
      continue;
    }
    numbers.push(number);
    steps.push({
      do: 'add',
      number,
      title: newest.title.slice(0, DRAWING_TITLE_MAX),
      mark,
      version: newest,
    });
  }
  return steps;
}
