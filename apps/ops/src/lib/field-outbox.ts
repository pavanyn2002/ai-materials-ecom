// The field-mode queue (field-mode.md §2, §3; F1, F2): an inspection report is written to the
// phone first, with a client id it keeps for life, then sent: its photos and signature one by one
// through Ops' upload route (each media id kept as it arrives, so a retry never uploads a picture
// twice), then the report, which core-api files once per client id (F1). No signal leaves it
// queued; a refusal marks it failed and it is never resent with that id. Pure over a store and a
// transport, so the rules are unit-tested; the browser's IndexedDB store is field-idb.ts.
// A site phone may be shared (R1-52 APP-4): each report keeps the staff member who wrote it and is
// sent only while they are signed in; sign-out deletes the queue.
// shortcut: duplicates Pro's outbox (its src/lib/outbox.ts) because apps may not import each
// other; move both into a shared package if a third app needs an offline queue.

export interface QueuedPhoto {
  localId: string;
  /** The checklist item it answers, or a surveyed room (`room:<roomKey>`, R2-37). */
  itemKey: string;
  /** A signature answers with one media id; photos with a list. */
  kind: 'photo' | 'signature';
  name: string;
  type: string;
  size: number;
  /** The picture itself until it is uploaded; dropped once Media has it. */
  blob?: Blob | undefined;
  /** Media's id once uploaded and completed. */
  mediaId?: string | undefined;
}

/** Answers typed on the form: yes/no, a number, text or the chosen option. */
export type FormAnswer = boolean | number | string;
export type Answers = Record<string, FormAnswer | string[]>;

export type QueuedStatus = 'queued' | 'sending' | 'failed';

/** Feet or metres, chosen once per survey (inspection-reports.md Q4). */
export type SurveyUnit = 'ft' | 'm';

/**
 * One surveyed room (inspection-reports.md §2): figures as typed (R2); photos as media ids once
 * sent, as the queued photos' local ids while on the phone.
 */
export interface SurveyRoom {
  name: string;
  lengthText: string;
  widthText: string;
  heightText: string;
  damp: boolean;
  cracks: boolean;
  levelling: boolean;
  photos: string[];
  note?: string | undefined;
}

export interface Survey {
  unit: SurveyUnit;
  rooms: SurveyRoom[];
}

/** Room photos carry their room in the item key; they never join the checklist's answers. */
export const ROOM_ITEM_PREFIX = 'room:';
export const roomItemKey = (roomKey: string) => `${ROOM_ITEM_PREFIX}${roomKey}`;
export const isRoomPhoto = (photo: Pick<QueuedPhoto, 'itemKey'>) =>
  photo.itemKey.startsWith(ROOM_ITEM_PREFIX);

export interface QueuedReport {
  clientId: string;
  /**
   * The staff member who wrote it: never filed as whoever signs in next. Missing on reports
   * queued before the rule (APP-4); those count as another account's.
   */
  userId?: string | undefined;
  projectId: string;
  /** What the inspector sees in the list: "Bathroom renovation, Bengaluru · 16 Oct, 10:30". */
  label: string;
  answers: Record<string, FormAnswer>;
  photos: QueuedPhoto[];
  /** The room survey (R2-37), its photos by local id; missing on reports queued before it. */
  survey?: Survey | undefined;
  /**
   * A milestone's quality or handover check (qc-snags-handover.md §7) instead of an inspection:
   * its answers are each item's outcome (`pass`, `fail`, `na`), its notes by item.
   */
  qc?: { milestoneId: string; notes: Record<string, string> } | undefined;
  status: QueuedStatus;
  /** Why it was refused, as the API's code. */
  error?: string | undefined;
  /** Why it is still waiting, when not for a signal: `UNAUTHENTICATED`, `USER_CHANGED`. */
  waitingFor?: string | undefined;
  attempts: number;
  queuedAt: string;
}

/** A report with the staff member who wrote it, as every report queued since APP-4 has. */
export type OwnedReport = QueuedReport & { userId: string };

/** Whether a report is this staff member's; one without a user is another account's. */
export function isMine(report: QueuedReport, userId: string): report is OwnedReport {
  return report.userId !== undefined && report.userId === userId;
}

/**
 * Why this session may not send a queued item, as Ops' routes check again: another staff member
 * wrote it. A request that names no one (a seller's proof photo) has nothing to compare.
 */
export function ownerConflict(
  queuedUserId: string | undefined,
  sessionUserId: string,
): 'USER_CHANGED' | null {
  return queuedUserId !== undefined && queuedUserId !== sessionUserId ? 'USER_CHANGED' : null;
}

export interface FieldStore {
  all(): Promise<QueuedReport[]>;
  get(clientId: string): Promise<QueuedReport | undefined>;
  put(report: QueuedReport): Promise<void>;
  remove(clientId: string): Promise<void>;
}

/**
 * Not now, but not no: no signal, the server down or busy, the session ended or is now someone
 * else's. Tried again later with the same id; `code` says why when it is not signal.
 */
export class Unreachable extends Error {
  constructor(readonly code?: string) {
    super(code ?? 'unreachable');
    this.name = 'Unreachable';
  }
}

/** The server said no: keep it for the inspector to read, never resend it as it is. */
export class Refused extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'Refused';
  }
}

/** A QC item's result as core-api files it (qc-snags-handover.md Q3). */
export type QcOutcome = 'pass' | 'fail' | 'na';
export interface QcResult {
  itemKey: string;
  outcome: QcOutcome;
  note?: string;
  photoIds?: string[];
}

const OUTCOMES: readonly string[] = ['pass', 'fail', 'na'];

/**
 * A QC check's results: each answered item's outcome with its note and uploaded photos, in the
 * order answered. An answer that is not an outcome is left out; core-api refuses what is missing.
 */
export function qcResultsOf(report: QueuedReport): QcResult[] {
  const answers = answersOf(report);
  const notes = report.qc?.notes ?? {};
  return Object.entries(report.answers).flatMap(([itemKey, outcome]) => {
    if (typeof outcome !== 'string' || !OUTCOMES.includes(outcome)) return [];
    const note = notes[itemKey]?.trim();
    const photos = answers[itemKey];
    const photoIds = Array.isArray(photos) ? photos : [];
    return [
      {
        itemKey,
        outcome: outcome as QcOutcome,
        ...(note ? { note } : {}),
        ...(photoIds.length ? { photoIds } : {}),
      },
    ];
  });
}

export interface Transport {
  /** Uploads one photo or signature as a site photo for its writer; returns its media id. */
  upload(photo: QueuedPhoto & { blob: Blob }, userId: string): Promise<string>;
  /**
   * Sends the report, with its room survey when it has one; core-api answers filed (201) or
   * already filed (200).
   */
  send(report: OwnedReport, answers: Answers, survey?: Survey): Promise<void>;
  /** Sends a QC check (§7); core-api answers filed (201) or already filed (200). */
  sendQc?(report: OwnedReport, results: QcResult[]): Promise<void>;
}

export interface FlushResult {
  sent: number;
  failed: number;
  /** Still queued, waiting for a signal. */
  waiting: number;
}

const byAge = (a: QueuedReport, b: QueuedReport) => a.queuedAt.localeCompare(b.queuedAt);

/** The report's answers with its uploaded photos (a list per item) and signature (one id). */
export function answersOf(report: QueuedReport): Answers {
  const answers: Answers = { ...report.answers };
  for (const photo of report.photos) {
    if (!photo.mediaId || isRoomPhoto(photo)) continue;
    if (photo.kind === 'signature') answers[photo.itemKey] = photo.mediaId;
    else {
      const earlier = answers[photo.itemKey];
      answers[photo.itemKey] = [...(Array.isArray(earlier) ? earlier : []), photo.mediaId];
    }
  }
  return answers;
}

/**
 * The report's room survey with each room's uploaded photos as media ids, in the order taken;
 * undefined for a report queued without one. A photo not uploaded yet is left out.
 */
export function surveyOf(report: QueuedReport): Survey | undefined {
  if (!report.survey) return undefined;
  const mediaIds = new Map(
    report.photos.flatMap((p) => (p.mediaId ? [[p.localId, p.mediaId] as const] : [])),
  );
  return {
    unit: report.survey.unit,
    rooms: report.survey.rooms.map((room) => ({
      ...room,
      photos: room.photos.flatMap((localId) => {
        const id = mediaIds.get(localId);
        return id ? [id] : [];
      }),
    })),
  };
}

/** Saves progress only while the record is still there (discarded or sent elsewhere: gone). */
async function keep(store: FieldStore, report: QueuedReport): Promise<boolean> {
  if (!(await store.get(report.clientId))) return false;
  await store.put(report);
  return true;
}

/** Sends one report; returns how it ended. Persists progress after each photo. */
async function sendOne(
  report: OwnedReport,
  store: FieldStore,
  transport: Transport,
): Promise<'sent' | 'failed' | 'waiting' | 'gone'> {
  let current: OwnedReport = {
    ...report,
    status: 'sending',
    waitingFor: undefined,
    attempts: report.attempts + 1,
  };
  if (!(await keep(store, current))) return 'gone';
  try {
    for (const photo of current.photos) {
      if (photo.mediaId) continue;
      if (!photo.blob) throw new Refused('PHOTO_LOST');
      const mediaId = await transport.upload({ ...photo, blob: photo.blob }, current.userId);
      current = {
        ...current,
        photos: current.photos.map((p) =>
          p.localId === photo.localId ? { ...p, mediaId, blob: undefined } : p,
        ),
      };
      if (!(await keep(store, current))) return 'gone';
    }
    // A report queued before the survey (R2-37) is sent as it was.
    const survey = surveyOf(current);
    if (current.qc) {
      if (!transport.sendQc) throw new Refused('QC_UNSUPPORTED');
      await transport.sendQc(current, qcResultsOf(current));
    } else if (survey) await transport.send(current, answersOf(current), survey);
    else await transport.send(current, answersOf(current));
    await store.remove(current.clientId);
    return 'sent';
  } catch (error) {
    if (error instanceof Refused) {
      return (await keep(store, { ...current, status: 'failed', error: error.code }))
        ? 'failed'
        : 'gone';
    }
    const waitingFor = error instanceof Unreachable ? error.code : undefined;
    return (await keep(store, { ...current, status: 'queued', waitingFor })) ? 'waiting' : 'gone';
  }
}

/**
 * Sends what this staff member queued, oldest first; another account's reports stay where they
 * are. Stops at the first sign of no signal (the rest would fail the same way); a refused report
 * does not stop the others.
 */
export async function flush(
  store: FieldStore,
  transport: Transport,
  userId: string,
): Promise<FlushResult> {
  const result: FlushResult = { sent: 0, failed: 0, waiting: 0 };
  const pending = (await store.all())
    .filter((r): r is OwnedReport => isMine(r, userId) && r.status !== 'failed')
    .sort(byAge);
  for (const [i, report] of pending.entries()) {
    const outcome = await sendOne(report, store, transport);
    if (outcome === 'sent') result.sent += 1;
    else if (outcome === 'failed') result.failed += 1;
    else if (outcome === 'gone') continue;
    else {
      result.waiting = pending.length - i;
      break;
    }
  }
  return result;
}

/** Queues a report, with who wrote it, and leaves sending to `flush`. */
export async function enqueue(
  store: FieldStore,
  report: Omit<OwnedReport, 'status' | 'attempts' | 'error'>,
): Promise<QueuedReport> {
  const queued: QueuedReport = { ...report, status: 'queued', attempts: 0 };
  await store.put(queued);
  return queued;
}

const reports = (n: number) => `${n} report${n === 1 ? '' : 's'}`;

/**
 * What the queue says on screen for this staff member: their reports waiting or not accepted, and
 * apart from them, how many another account left on the phone.
 */
export function queueSummary(
  items: readonly QueuedReport[],
  userId: string,
): { waiting: number; failed: number; others: number; text: string } {
  const own = items.filter((r) => isMine(r, userId));
  const waiting = own.filter((r) => r.status !== 'failed').length;
  const failed = own.length - waiting;
  const others = items.length - own.length;
  const parts = [
    waiting > 0 ? `${reports(waiting)} waiting to send` : '',
    failed > 0 ? `${failed} not accepted` : '',
    others > 0 ? `${reports(others)} saved by another account` : '',
  ].filter(Boolean);
  return {
    waiting,
    failed,
    others,
    text: parts.length ? parts.join(' · ') : 'Everything is sent.',
  };
}

/** The question before sign-out deletes the queue; null when none of theirs is unsent. */
export function signOutWarning(items: readonly QueuedReport[], userId: string): string | null {
  const unsent = items.filter((r) => isMine(r, userId)).length;
  if (unsent === 0) return null;
  return `${reports(unsent)} not sent yet will be deleted from this phone. Sign out anyway?`;
}

/** A memory store, for tests and for browsers without IndexedDB (nothing survives a reload). */
export function memoryStore(): FieldStore & { items: Map<string, QueuedReport> } {
  const items = new Map<string, QueuedReport>();
  return {
    items,
    all: async () => [...items.values()],
    get: async (clientId) => items.get(clientId),
    put: async (report) => {
      items.set(report.clientId, report);
    },
    remove: async (clientId) => {
      items.delete(clientId);
    },
  };
}
