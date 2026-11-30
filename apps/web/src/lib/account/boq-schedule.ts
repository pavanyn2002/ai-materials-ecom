// A business's BOQ need-by schedule on the web (docs/design/need-by.md; plan TD-23): the link
// to it, the form read into core-api's body (only the dates that changed, so a date already past is
// never sent back), each risk's tone, and core-api's refusals as the catalogue's keys. Pure:
// unit-tested.
import type { Tone } from './format';

export const SCHEDULE_RISKS = [
  'overdue',
  'at_risk',
  'lead_time_unknown',
  'on_track',
  'no_date',
  'done',
  'not_needed',
] as const;
export type ScheduleRisk = (typeof SCHEDULE_RISKS)[number];

/** The longest reason core-api keeps with a moved date. */
export const MAX_SCHEDULE_REASON = 300;
const MAX_CITY = 100;
const MAX_ROW = 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The schedule page, opened as the business that owns the BOQ. */
export const scheduleHref = (boqId: string, orgId?: string | null): string =>
  `/account/boqs/${encodeURIComponent(boqId)}/schedule${
    orgId ? `?${new URLSearchParams({ for: orgId }).toString()}` : ''
  }`;

/** Each risk's tone: the words carry the state, the colour repeats them. */
export const RISK_TONE: Readonly<Record<ScheduleRisk, Tone>> = {
  overdue: 'problem',
  at_risk: 'waiting',
  lead_time_unknown: 'waiting',
  on_track: 'safe',
  no_date: 'neutral',
  done: 'done',
  not_needed: 'neutral',
};

export interface ScheduleBody {
  city: string;
  rows: { rowNo: number; needBy: string | null }[];
  reason?: string;
  version?: number;
}

export type ScheduleFormError = 'form' | 'city' | 'reason';

/**
 * The form as core-api's body: the city, and each row whose date field differs from the date it
 * showed (`was:<row>`), set or cleared; a malformed date or row refuses the form.
 */
export function parseSchedule(
  form: FormData,
): { ok: true; value: ScheduleBody } | { ok: false; error: ScheduleFormError } {
  const city = String(form.get('city') ?? '').trim();
  if (city.length < 2 || city.length > MAX_CITY) return { ok: false, error: 'city' };
  const rows: ScheduleBody['rows'] = [];
  for (const [key, raw] of form.entries()) {
    const match = /^needBy:(\d{1,4})$/.exec(key);
    if (!match) continue;
    const rowNo = Number(match[1]);
    if (rowNo < 1 || rowNo > MAX_ROW) return { ok: false, error: 'form' };
    const value = String(raw).trim();
    const was = String(form.get(`was:${rowNo}`) ?? '').trim();
    if (value === was) continue;
    if (value !== '' && !DATE.test(value)) return { ok: false, error: 'form' };
    rows.push({ rowNo, needBy: value === '' ? null : value });
  }
  const reason = String(form.get('reason') ?? '').trim();
  if (reason.length > MAX_SCHEDULE_REASON) return { ok: false, error: 'reason' };
  const version = Number(form.get('version') ?? '');
  return {
    ok: true,
    value: {
      city,
      rows,
      ...(reason ? { reason } : {}),
      ...(Number.isInteger(version) && version >= 1 ? { version } : {}),
    },
  };
}

const ERROR_KEYS = {
  form: 'errorForm',
  city: 'errorCity',
  reason: 'errorReasonLong',
  SCHEDULE_INVALID: 'errorInvalid',
  SCHEDULE_REASON_REQUIRED: 'errorReason',
  SCHEDULE_CHANGED: 'errorChanged',
} as const;
export type ScheduleErrorKey = (typeof ERROR_KEYS)[keyof typeof ERROR_KEYS] | 'errorGeneric';

/** A refusal's words, by the catalogue's key; none for no error. */
export function scheduleErrorKey(code: string | undefined): ScheduleErrorKey | undefined {
  if (!code) return undefined;
  return Object.hasOwn(ERROR_KEYS, code)
    ? ERROR_KEYS[code as keyof typeof ERROR_KEYS]
    : 'errorGeneric';
}
