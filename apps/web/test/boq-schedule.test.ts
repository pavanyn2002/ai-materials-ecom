// A business's BOQ schedule on the web (docs/design/need-by.md; plan TD-23): the link opened as
// the business, the form sent with only the dates that changed, and core-api's refusals in words.
import { describe, expect, it } from 'vitest';
import {
  parseSchedule,
  RISK_TONE,
  scheduleErrorKey,
  scheduleHref,
} from '../src/lib/account/boq-schedule';
import { safeNext } from '../src/lib/account/paths';

const ORG = `org_${'T'.repeat(26)}`;
const BOQ = `boq_${'B'.repeat(26)}`;

const form = (fields: [string, string][]) => {
  const data = new FormData();
  for (const [key, value] of fields) data.append(key, value);
  return data;
};

describe('the schedule page', () => {
  it('is opened as the business that owns the BOQ', () => {
    expect(scheduleHref(BOQ, ORG)).toBe(`/account/boqs/${BOQ}/schedule?for=${ORG}`);
    expect(scheduleHref(BOQ)).toBe(`/account/boqs/${BOQ}/schedule`);
  });

  it('comes back as the business after signing in from an alert’s link', () => {
    const href = scheduleHref(BOQ, ORG);
    expect(safeNext(href)).toBe(href);
  });

  it('says a risk in a tone that repeats its words', () => {
    expect(RISK_TONE.overdue).toBe('problem');
    expect(RISK_TONE.at_risk).toBe('waiting');
    expect(RISK_TONE.on_track).toBe('safe');
    expect(RISK_TONE.done).toBe('done');
  });
});

describe('the form sent to core-api', () => {
  it('sends only the dates that changed, set or cleared, with the reason and version', () => {
    const parsed = parseSchedule(
      form([
        ['city', '  Bengaluru '],
        ['version', '3'],
        ['reason', ' Slab poured late '],
        // Unchanged, even a date already past: not sent.
        ['needBy:1', '2026-10-01'],
        ['was:1', '2026-10-01'],
        // Moved.
        ['needBy:2', '2026-12-07'],
        ['was:2', '2026-11-30'],
        // Cleared.
        ['needBy:3', ''],
        ['was:3', '2026-11-30'],
        // Set the first time.
        ['needBy:4', '2026-11-30'],
        ['was:4', ''],
      ]),
    );
    expect(parsed).toEqual({
      ok: true,
      value: {
        city: 'Bengaluru',
        version: 3,
        reason: 'Slab poured late',
        rows: [
          { rowNo: 2, needBy: '2026-12-07' },
          { rowNo: 3, needBy: null },
          { rowNo: 4, needBy: '2026-11-30' },
        ],
      },
    });
  });

  it('refuses a missing city, a malformed date or row, and a long reason', () => {
    expect(parseSchedule(form([['city', 'B']]))).toEqual({ ok: false, error: 'city' });
    expect(
      parseSchedule(
        form([
          ['city', 'Bengaluru'],
          ['needBy:1', '30/11/2026'],
        ]),
      ),
    ).toEqual({ ok: false, error: 'form' });
    expect(
      parseSchedule(
        form([
          ['city', 'Bengaluru'],
          ['needBy:0', '2026-11-30'],
        ]),
      ),
    ).toEqual({ ok: false, error: 'form' });
    expect(
      parseSchedule(
        form([
          ['city', 'Bengaluru'],
          ['reason', 'x'.repeat(301)],
        ]),
      ),
    ).toEqual({ ok: false, error: 'reason' });
  });

  it('says core-api’s refusals by the catalogue’s keys', () => {
    expect(scheduleErrorKey(undefined)).toBeUndefined();
    expect(scheduleErrorKey('SCHEDULE_REASON_REQUIRED')).toBe('errorReason');
    expect(scheduleErrorKey('SCHEDULE_CHANGED')).toBe('errorChanged');
    expect(scheduleErrorKey('city')).toBe('errorCity');
    expect(scheduleErrorKey('SOMETHING_ELSE')).toBe('errorGeneric');
  });
});
