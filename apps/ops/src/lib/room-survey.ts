// The rooms step of a field inspection (inspection-reports.md §1, §2, Q4): each room's name, its
// length, width and height as typed (R2: never rounded or converted), condition toggles, 2–4
// camera photos and a note. The figures stay text; an area is worked out for display only. The
// survey is queued with the report, its photos by local id until they are uploaded
// (field-outbox.ts). Pure: unit-tested.
import { roomItemKey, type QueuedPhoto, type Survey, type SurveyUnit } from './field-outbox';

export const MAX_ROOMS = 20;
export const MIN_ROOM_PHOTOS = 2;
export const MAX_ROOM_PHOTOS = 4;
export const ROOM_NAME_MAX = 60;
export const ROOM_NOTE_MAX = 1000;
/** Up to three digits and two decimals, as core-api takes them. */
export const DIMENSION = /^\d{1,3}(\.\d{1,2})?$/;

/** Feet first (Q4). */
export const UNITS: Record<SurveyUnit, { label: string; short: string; area: string }> = {
  ft: { label: 'Feet', short: 'ft', area: 'sq ft' },
  m: { label: 'Metres', short: 'm', area: 'sq m' },
};

export const CONDITIONS = {
  damp: 'Damp',
  cracks: 'Cracks',
  levelling: 'Needs levelling',
} as const;
export type Condition = keyof typeof CONDITIONS;

/** A figure the survey takes: the pattern, and above zero. */
export const dimensionOk = (text: string) => DIMENSION.test(text) && Number(text) > 0;

/** A room on the wizard's screen, its photos by local id in the order taken. */
export interface RoomDraft {
  key: string;
  name: string;
  lengthText: string;
  widthText: string;
  heightText: string;
  damp: boolean;
  cracks: boolean;
  levelling: boolean;
  note: string;
  photoIds: string[];
}

export const emptyRoom = (key: string): RoomDraft => ({
  key,
  name: '',
  lengthText: '',
  widthText: '',
  heightText: '',
  damp: false,
  cracks: false,
  levelling: false,
  note: '',
  photoIds: [],
});

export type RoomField = 'name' | 'lengthText' | 'widthText' | 'heightText' | 'photos' | 'note';
export type RoomProblems = Partial<Record<RoomField, string>>;

const DIMENSIONS = { lengthText: 'length', widthText: 'width', heightText: 'height' } as const;

/** What is missing or wrong in one room, by field, in words. Empty when it can be filed. */
export function roomProblems(room: RoomDraft): RoomProblems {
  const problems: RoomProblems = {};
  const name = room.name.trim();
  if (!name) problems.name = 'Name the room, like Kitchen or Bedroom 2.';
  else if (name.length > ROOM_NAME_MAX)
    problems.name = `Keep the name to ${ROOM_NAME_MAX} characters.`;
  for (const [field, word] of Object.entries(DIMENSIONS) as [keyof typeof DIMENSIONS, string][]) {
    const text = room[field].trim();
    if (!text) problems[field] = `Enter the ${word}.`;
    else if (!dimensionOk(text)) {
      problems[field] = 'Type a figure above 0 such as 12 or 10.5, with at most two decimals.';
    }
  }
  const photos = room.photoIds.length;
  if (photos < MIN_ROOM_PHOTOS) {
    problems.photos = `Take at least ${MIN_ROOM_PHOTOS} photos of the room (${photos} taken).`;
  } else if (photos > MAX_ROOM_PHOTOS) {
    problems.photos = `Keep at most ${MAX_ROOM_PHOTOS} photos of the room.`;
  }
  if (room.note.trim().length > ROOM_NOTE_MAX) {
    problems.note = 'Keep the note to 1,000 characters.';
  }
  return problems;
}

export interface SurveyCheck {
  ok: boolean;
  /** About the list as a whole: no rooms, or too many. */
  list: string | null;
  /** Each room's problems, in the rooms' order. */
  rooms: RoomProblems[];
}

/** Whether the rooms step can be left: 1–20 rooms, each complete. */
export function checkSurvey(rooms: readonly RoomDraft[]): SurveyCheck {
  const list =
    rooms.length === 0
      ? 'Add at least one room.'
      : rooms.length > MAX_ROOMS
        ? `A survey has at most ${MAX_ROOMS} rooms.`
        : null;
  const each = rooms.map(roomProblems);
  return { ok: !list && each.every((p) => Object.keys(p).length === 0), list, rooms: each };
}

/** How many rooms of the check have something to fix. */
export const roomsToFix = (check: SurveyCheck) =>
  check.rooms.filter((p) => Object.keys(p).length > 0).length;

/** The survey as queued on the phone: trimmed, figures as typed, photos by local id. */
export function queuedSurvey(unit: SurveyUnit, rooms: readonly RoomDraft[]): Survey {
  return {
    unit,
    rooms: rooms.map((room) => {
      const note = room.note.trim();
      return {
        name: room.name.trim(),
        lengthText: room.lengthText.trim(),
        widthText: room.widthText.trim(),
        heightText: room.heightText.trim(),
        damp: room.damp,
        cracks: room.cracks,
        levelling: room.levelling,
        photos: [...room.photoIds],
        ...(note ? { note } : {}),
      };
    }),
  };
}

/** A room photo for the queue: uploaded like the checklist's, kept apart by its item key. */
export function roomPhoto(
  roomKey: string,
  localId: string,
  file: { name: string; type: string; size: number } & Blob,
): QueuedPhoto {
  return {
    localId,
    itemKey: roomItemKey(roomKey),
    kind: 'photo',
    name: file.name,
    type: file.type,
    size: file.size,
    blob: file,
  };
}

/** A figure in hundredths, so the product is exact. */
const hundredths = (text: string) => Math.round(Number(text) * 100);

const AREA = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

/**
 * Length × width in the survey's unit, for display only (Q4); null while a figure is not one.
 * Ten-thousandths rounded half up to hundredths in whole numbers, as the PDF and the customer's
 * page show it (a float would round 0.045 down).
 */
export function areaText(lengthText: string, widthText: string, unit: SurveyUnit): string | null {
  if (!dimensionOk(lengthText) || !dimensionOk(widthText)) return null;
  const area = Math.floor((hundredths(lengthText) * hundredths(widthText) + 50) / 100);
  return `${AREA.format(area / 100)} ${UNITS[unit].area}`;
}

/** "12 × 10.5 × 9 ft": the figures exactly as typed (R2). */
export const figuresText = (
  room: Pick<RoomDraft, 'lengthText' | 'widthText' | 'heightText'>,
  unit: SurveyUnit,
) => `${room.lengthText} × ${room.widthText} × ${room.heightText} ${UNITS[unit].short}`;

/** The conditions ticked, in words; "None noted" when none. */
export function conditionsText(room: Record<Condition, boolean>): string {
  const ticked = (Object.keys(CONDITIONS) as Condition[]).filter((c) => room[c]);
  return ticked.length ? ticked.map((c) => CONDITIONS[c]).join(', ') : 'None noted';
}
