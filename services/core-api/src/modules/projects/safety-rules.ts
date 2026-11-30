// Site safety's rules (docs/design/site-safety.md S3 to S9): the kinds and severities, what an
// incident, a talk, a checklist and a permit must satisfy, a permit's state on read, and the
// customer's summary. Pure.

export const INCIDENT_KINDS = ['incident', 'near_miss'] as const;
export type IncidentKind = (typeof INCIDENT_KINDS)[number];

/** In order, least first: the notify threshold compares by position (S7). */
export const SEVERITIES = ['minor', 'moderate', 'serious', 'fatal'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const INCIDENT_STATUSES = ['open', 'closed'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const PERMIT_KINDS = [
  'hot_work',
  'height',
  'confined_space',
  'electrical',
  'excavation',
  'lifting',
  'other',
] as const;
export type PermitKind = (typeof PERMIT_KINDS)[number];

export const PERMIT_STATUSES = ['active', 'closed'] as const;
export type PermitStatus = (typeof PERMIT_STATUSES)[number];
/** What a permit reads as: its stored status, or `expired` once its window has passed open. */
export const PERMIT_STATES = ['active', 'expired', 'closed'] as const;
export type PermitState = (typeof PERMIT_STATES)[number];

export const CHECK_RESULTS = ['pass', 'fail', 'na'] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];

export const TITLE_MIN = 3;
export const TITLE_MAX = 120;
export const DETAIL_MAX = 2_000;
export const LOCATION_MAX = 120;
export const ACTIONS_MAX = 2_000;
export const CLOSURE_MIN = 3;
export const CLOSURE_MAX = 1_000;
export const PERMIT_CLOSURE_MAX = 500;
export const NOTES_MAX = 1_000;
export const DESCRIPTION_MIN = 5;
export const DESCRIPTION_MAX = 500;
export const PRECAUTIONS_MAX = 1_000;
export const ITEM_NOTE_MAX = 300;
export const CREW_MAX = 50;
export const TALK_CREW_MAX = 200;
export const PHOTOS_CEILING = 20;
export const PERMIT_HOURS_CEILING = 72;
export const BACKDATE_CEILING = 90;
/** A permit may start up to this long before it is issued (S9). */
export const PERMIT_EARLY_MS = 3_600_000;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const length = (text: string | null | undefined) => text?.trim().length ?? 0;
const within = (text: string | null | undefined, min: number, max: number) =>
  length(text) >= min && length(text) <= max;
const distinct = (ids: readonly string[]) => new Set(ids).size === ids.length;

/** S7: a severity at or above the business's threshold. */
export const atLeast = (severity: Severity, threshold: Severity): boolean =>
  SEVERITIES.indexOf(severity) >= SEVERITIES.indexOf(threshold);

export interface IncidentInput {
  title: string;
  detail: string;
  location: string | null;
  actions: string | null;
  occurredAt: Date;
  crewIds: readonly string[];
  photoIds: readonly string[];
}

/** S3 to S5: an incident's words, crew and photos, and when it happened (not ahead, not too old). */
export function incidentProblems(
  input: IncidentInput,
  now: Date,
  limits: { backdateDays: number; maxPhotos: number },
): string[] {
  const problems: string[] = [];
  if (!within(input.title, TITLE_MIN, TITLE_MAX)) {
    problems.push(`Say what happened in ${TITLE_MIN} to ${TITLE_MAX} characters.`);
  }
  if (!within(input.detail, 1, DETAIL_MAX)) {
    problems.push(`Describe it in up to ${DETAIL_MAX} characters.`);
  }
  if (length(input.location) > LOCATION_MAX)
    problems.push(`The place is at most ${LOCATION_MAX} characters.`);
  if (length(input.actions) > ACTIONS_MAX)
    problems.push(`The actions are at most ${ACTIONS_MAX} characters.`);
  if (input.occurredAt.getTime() > now.getTime())
    problems.push('An incident cannot be in the future.');
  if (now.getTime() - input.occurredAt.getTime() > limits.backdateDays * DAY) {
    problems.push(`Record an incident within ${limits.backdateDays} days of it.`);
  }
  if (input.crewIds.length > CREW_MAX || !distinct(input.crewIds)) {
    problems.push(`Name up to ${CREW_MAX} crew members, each once.`);
  }
  if (input.photoIds.length > limits.maxPhotos || !distinct(input.photoIds)) {
    problems.push(`Attach up to ${limits.maxPhotos} photos, each once.`);
  }
  return problems;
}

/** A talk: a topic, a day not after today, 1 to 200 distinct crew members. */
export function talkProblems(
  input: { topic: string; heldOn: string; notes: string | null; crewIds: readonly string[] },
  today: string,
): string[] {
  const problems: string[] = [];
  if (!within(input.topic, TITLE_MIN, TITLE_MAX)) {
    problems.push(`Give the topic in ${TITLE_MIN} to ${TITLE_MAX} characters.`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.heldOn) || input.heldOn > today) {
    problems.push('Give the day it was held, today or before.');
  }
  if (length(input.notes) > NOTES_MAX)
    problems.push(`The notes are at most ${NOTES_MAX} characters.`);
  if (
    input.crewIds.length === 0 ||
    input.crewIds.length > TALK_CREW_MAX ||
    !distinct(input.crewIds)
  ) {
    problems.push(`Tick who attended: 1 to ${TALK_CREW_MAX} crew members.`);
  }
  return problems;
}

export interface CheckItem {
  key: string;
  label: string;
}

export interface CheckAnswer {
  key: string;
  result: CheckResult;
  note: string | null;
}

/** What a check keeps of each item: its label as the template had it, the result and the note. */
export interface CheckedItem {
  key: string;
  label: string;
  result: CheckResult;
  note: string | null;
}

/**
 * S8: every item of the template answered once, nothing else; a failed item says why. Returns the
 * items as kept, in the template's order, or the problem.
 */
export function checkItems(
  items: readonly CheckItem[],
  answers: readonly CheckAnswer[],
): { items: CheckedItem[] } | { problem: string } {
  const byKey = new Map(answers.map((a) => [a.key, a]));
  if (byKey.size !== answers.length) return { problem: 'Answer each item once.' };
  if (answers.some((a) => !items.some((i) => i.key === a.key))) {
    return { problem: 'An answer names an item the checklist does not have.' };
  }
  const kept: CheckedItem[] = [];
  for (const item of items) {
    const answer = byKey.get(item.key);
    if (!answer) return { problem: `Answer every item: “${item.label}” has no result.` };
    const note = answer.note?.trim() || null;
    if ((note?.length ?? 0) > ITEM_NOTE_MAX) {
      return { problem: `A note is at most ${ITEM_NOTE_MAX} characters.` };
    }
    if (answer.result === 'fail' && !note) {
      return { problem: `Say what is wrong with “${item.label}”.` };
    }
    kept.push({ key: item.key, label: item.label, result: answer.result, note });
  }
  return { items: kept };
}

export interface PermitInput {
  description: string;
  location: string | null;
  precautions: string | null;
  crewIds: readonly string[];
  validFrom: Date;
  validUntil: Date;
}

/** S9: a description, a window that starts no earlier than an hour ago and runs at most the limit. */
export function permitProblems(input: PermitInput, now: Date, maxHours: number): string[] {
  const problems: string[] = [];
  if (!within(input.description, DESCRIPTION_MIN, DESCRIPTION_MAX)) {
    problems.push(`Say what the work is in ${DESCRIPTION_MIN} to ${DESCRIPTION_MAX} characters.`);
  }
  if (length(input.location) > LOCATION_MAX)
    problems.push(`The place is at most ${LOCATION_MAX} characters.`);
  if (length(input.precautions) > PRECAUTIONS_MAX) {
    problems.push(`The precautions are at most ${PRECAUTIONS_MAX} characters.`);
  }
  if (input.crewIds.length > CREW_MAX || !distinct(input.crewIds)) {
    problems.push(`Name up to ${CREW_MAX} crew members, each once.`);
  }
  const from = input.validFrom.getTime();
  const until = input.validUntil.getTime();
  if (from < now.getTime() - PERMIT_EARLY_MS) problems.push('A permit starts now or later.');
  if (until <= from) problems.push('A permit ends after it starts.');
  if (until - from > maxHours * HOUR) problems.push(`A permit runs at most ${maxHours} hours.`);
  return problems;
}

/** S9: a permit's state now: closed, or active within its window, or expired past it. */
export function permitState(
  permit: { status: PermitStatus; validUntil: Date },
  now: Date,
): PermitState {
  if (permit.status === 'closed') return 'closed';
  return now.getTime() > permit.validUntil.getTime() ? 'expired' : 'active';
}

/** The customer's summary (F4): counts only. */
export interface SafetySummary {
  incidents: { total: number; open: number; serious: number };
  nearMisses: number;
  talks: { total: number; lastOn: string | null };
  checks: { total: number; failedItems: number; lastOn: string | null };
  permits: { active: number };
}

const latest = (days: readonly string[]) =>
  days.length === 0 ? null : days.reduce((a, b) => (a > b ? a : b));

export function safetySummary(input: {
  incidents: readonly { kind: IncidentKind; severity: Severity; status: IncidentStatus }[];
  talks: readonly { heldOn: string }[];
  checks: readonly { checkedOn: string; failed: number }[];
  permits: readonly { status: PermitStatus; validUntil: Date }[];
  now: Date;
}): SafetySummary {
  const incidents = input.incidents.filter((i) => i.kind === 'incident');
  return {
    incidents: {
      total: incidents.length,
      open: incidents.filter((i) => i.status === 'open').length,
      serious: incidents.filter((i) => atLeast(i.severity, 'serious')).length,
    },
    nearMisses: input.incidents.filter((i) => i.kind === 'near_miss').length,
    talks: { total: input.talks.length, lastOn: latest(input.talks.map((t) => t.heldOn)) },
    checks: {
      total: input.checks.length,
      failedItems: input.checks.reduce((n, c) => n + c.failed, 0),
      lastOn: latest(input.checks.map((c) => c.checkedOn)),
    },
    permits: {
      active: input.permits.filter((p) => permitState(p, input.now) === 'active').length,
    },
  };
}
