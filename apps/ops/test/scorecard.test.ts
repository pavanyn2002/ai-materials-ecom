// A vendor's scorecard as Ops read it (vendor-scorecards.md): figures in words, "not enough
// data" instead of a number, the sample behind each figure, records and exclusions, the forms.
import { describe, expect, it } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  EXCLUSION_REASON,
  exclusionNoteOf,
  exclusionsInOrder,
  figureText,
  INDICATOR_TEXT,
  isExclusionReason,
  isIndicator,
  isRecordKind,
  outcomeText,
  periodOf,
  periodText,
  recordHref,
  recordsOf,
  sampleText,
  scorecardError,
  type OpsExclusion,
  type OpsIndicator,
} from '../src/lib/scorecard';

const indicator = (over: Partial<OpsIndicator> = {}): OpsIndicator => ({
  code: 'milestones_on_time',
  measure: 'share',
  status: 'ok',
  value: 75,
  numerator: 3,
  denominator: 4,
  records: [],
  ...over,
});

const exclusion = (over: Partial<OpsExclusion> = {}): OpsExclusion => ({
  id: 'vsx_01JZ0000000000000000000001',
  indicator: 'milestones_on_time',
  recordKind: 'milestone',
  recordId: 'pms_01JZ0000000000000000000001',
  reason: 'customer_caused',
  createdAt: '2026-10-20T06:00:00.000Z',
  note: 'The customer kept the site shut for a week.',
  createdBy: 'usr_01JZ0000000000000000000OPS',
  revokedBy: null,
  revokedAt: null,
  revokeNote: null,
  ...over,
});

describe('figures', () => {
  it('reads each measure in words', () => {
    expect(figureText(indicator())).toBe('75%');
    expect(figureText(indicator({ measure: 'count', value: 2 }))).toBe('2');
    expect(figureText(indicator({ measure: 'per_handover', value: 1.5 }))).toBe('1.50');
    expect(figureText(indicator({ measure: 'median_hours', value: 6 }))).toBe('6 h');
    expect(figureText(indicator({ measure: 'average', value: 4 }))).toBe('4.0 ★');
  });

  it('shows "Not enough data", never a number, below the minimum sample', () => {
    expect(figureText(indicator({ status: 'not_enough_data', value: null }))).toBe(
      'Not enough data',
    );
  });

  it('says what each figure was counted over', () => {
    expect(sampleText(indicator())).toBe('3 of 4');
    expect(sampleText(indicator({ measure: 'average', numerator: 12, denominator: 3 }))).toBe(
      '12 stars over 3 reviews',
    );
    expect(sampleText(indicator({ measure: 'per_handover', numerator: 4, denominator: 1 }))).toBe(
      '4 snags over 1 handover',
    );
    const median = indicator({ measure: 'median_hours', numerator: null, denominator: 3 });
    expect(sampleText(median)).toBe('3 quotes');
    expect(sampleText(indicator({ measure: 'count', numerator: 2, denominator: null }))).toBe(
      '2 counted',
    );
  });

  it('names and explains every indicator', () => {
    for (const text of Object.values(INDICATOR_TEXT)) {
      expect(text.label.length).toBeGreaterThan(3);
      expect(text.counted).toMatch(/window|published|decided/);
    }
  });
});

describe('records', () => {
  const record = {
    kind: 'milestone' as const,
    id: 'pms_1',
    projectId: 'prj_1',
    at: '2026-09-09T06:00:00.000Z',
    outcome: 'late',
    value: 0,
    of: null,
    exclusion: null,
  };

  it('puts outcomes in words and links each record to its project', () => {
    expect(outcomeText(record)).toBe('Late');
    expect(outcomeText({ ...record, kind: 'review', outcome: '4', value: 4 })).toBe('4 ★');
    expect(outcomeText({ ...record, kind: 'invitation', outcome: 'quoted', value: 6 })).toBe(
      'Quoted after 6 h',
    );
    expect(recordHref(record)).toBe('/projects/prj_1');
    expect(recordHref({ projectId: null })).toBeNull();
  });

  it('splits records counted from records left out', () => {
    const mark = { id: 'vsx_1', reason: 'data_error' as const, at: record.at };
    const left = { ...record, id: 'pms_2', exclusion: mark };
    const { counted, excluded } = recordsOf({ records: [record, left] });
    expect(counted.map((r) => r.id)).toEqual(['pms_1']);
    expect(excluded.map((r) => r.id)).toEqual(['pms_2']);
  });

  it('lists exclusions in force first, newest first', () => {
    const old = exclusion({ id: 'a', createdAt: '2026-10-01T00:00:00.000Z' });
    const recent = exclusion({ id: 'b', createdAt: '2026-10-21T00:00:00.000Z' });
    const revoked = exclusion({
      id: 'c',
      createdAt: '2026-10-25T00:00:00.000Z',
      revokedAt: '2026-10-26T00:00:00.000Z',
    });
    expect(exclusionsInOrder([old, revoked, recent]).map((x) => x.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('the forms', () => {
  it('take only known indicators, record kinds and reasons', () => {
    expect(isIndicator('review_average')).toBe(true);
    expect(isIndicator('trust_score')).toBe(false);
    expect(isRecordKind('snag')).toBe(true);
    expect(isRecordKind('order')).toBe(false);
    expect(isExclusionReason('force_majeure')).toBe(true);
    expect(isExclusionReason('favour')).toBe(false);
    expect(Object.keys(EXCLUSION_REASON)).toHaveLength(5);
  });

  it('need a note of 10 to 500 characters and a month', () => {
    expect(exclusionNoteOf('  short  ')).toBeNull();
    expect(exclusionNoteOf('  The customer kept the site shut.  ')).toBe(
      'The customer kept the site shut.',
    );
    expect(exclusionNoteOf('x'.repeat(501))).toBeNull();
    expect(periodOf('2026-10')).toBe('2026-10');
    expect(periodOf('2026-13')).toBeNull();
    expect(periodOf(undefined)).toBeNull();
    expect(periodText('2026-10')).toMatch(/October 2026/);
  });

  it('puts the API’s refusals and the outcomes in words', () => {
    expect(scorecardError('FORBIDDEN')).toBe('network_forbidden');
    expect(errorText(scorecardError('SCORECARD_RECORD_UNKNOWN'))).toMatch(/no longer counts/);
    expect(errorText('SCORECARD_ALREADY_EXCLUDED')).toMatch(/already left out/);
    expect(errorText('SCORECARD_PERIOD_OPEN')).toMatch(/not over yet/);
    expect(noticeText('scorecard_excluded')).toMatch(/not your note/);
    expect(noticeText('scorecard_unchanged')).toMatch(/stays as it was/);
  });
});
