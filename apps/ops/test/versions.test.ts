// Configuration versions in words (adaptability.md §10.3; R3-38): what made a version and what it
// changed, and what a rollback drafted and left, read back from the URL it redirected to.
import { describe, expect, it } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  changedText,
  leftParam,
  rollbackOutcome,
  VERSION_ID,
  versionSourceText,
} from '../src/lib/versions';

describe('a version in words', () => {
  it('says what made it and what it changed', () => {
    expect(versionSourceText('package')).toBe('A configuration package');
    expect(versionSourceText('draft')).toBe('One change');
    expect(versionSourceText('later')).toBe('later');
    expect(changedText({ settingCount: 1, itemCount: 0 })).toBe('1 setting value');
    expect(changedText({ settingCount: 2, itemCount: 3 })).toBe(
      '2 setting values and 3 definitions',
    );
    expect(changedText({ settingCount: 0, itemCount: 1 })).toBe('1 definition');
  });

  it('takes only core-api’s version ids', () => {
    expect(VERSION_ID.test('cvr_01M4T000000000000000000V01')).toBe(true);
    expect(VERSION_ID.test('cfv_01M4T000000000000000000V01')).toBe(false);
    expect(VERSION_ID.test('cvr_x')).toBe(false);
  });
});

describe('a rollback’s outcome', () => {
  it('keeps the known reasons, each once, in order, for the URL', () => {
    expect(leftParam(['statutory', 'unchanged', 'statutory', 'nonsense'])).toBe(
      'unchanged,statutory',
    );
    expect(leftParam([])).toBe('');
  });

  it('reads the drafts made and what was left back from the URL', () => {
    expect(rollbackOutcome('3', 'statutory')).toEqual({
      drafted: 3,
      left: ['statutory values, which change only by a new cited value or a rule pack'],
    });
    expect(rollbackOutcome('0', 'bogus,added')?.left).toEqual([
      'definitions added since, which are retired on their own pages',
    ]);
    expect(rollbackOutcome('1', 'override,scheduled,drafted')?.left).toEqual([
      'scopes that had no value of their own then: a rollback adds none; set one on the setting’s page',
      'dated values with a later value scheduled: withdraw that one on the setting’s page first',
      'what a draft restoring it already waits for, under Approvals',
    ]);
    expect(rollbackOutcome(undefined, 'statutory')).toBeNull();
    expect(rollbackOutcome('<b>', undefined)).toBeNull();
  });

  it('puts the notice and the refusals in words', () => {
    expect(noticeText('rollback_drafted')).toMatch(/wait under Approvals/);
    expect(errorText('VERSION_CURRENT')).toMatch(/in force/);
    expect(errorText('ROLLBACK_NOTHING')).toMatch(/Nothing to draft/);
    expect(errorText('versions_unavailable')).toMatch(/Nothing was drafted/);
  });
});
