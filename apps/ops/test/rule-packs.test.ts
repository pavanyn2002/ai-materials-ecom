// Rule packs in the Settings console (configuration.md §3, §4.1, §10 S5): who may decide, review,
// reopen, reject and activate a pack; rows and cases in words; core-api's import problems.
import { describe, expect, it } from 'vitest';
import {
  caseText,
  familyText,
  importProblems,
  isTableRow,
  lateRows,
  outcomeText,
  packMoves,
  packName,
  plannedText,
  rowValueText,
  signOffText,
  tableRowLabel,
  tableValueText,
  type Pack,
  type PackRow,
} from '../src/lib/rule-packs';
import type { SettingDefinition } from '../src/lib/settings';

const FINANCE = ['config:read', 'config:tax:manage', 'config:activate'];
const ADMIN = ['config:read', 'config:manage', 'config:activate'];

const row = (over: Partial<PackRow> = {}): PackRow => ({
  id: 'cfv_01M5JNZ2KNRHSXA95J63E41TH2',
  key: 'tax.gst_tcs.rate_bps',
  scope: 'default',
  value: 100,
  validFrom: '2026-10-31T18:30:00.000Z',
  citation: 'Notification',
  note: null,
  supersedes: null,
  change: 'changed',
  current: { rowId: 'cfv_a', value: 50, validFrom: '2017-06-30T18:30:00.000Z' },
  conflicts: [],
  decision: null,
  decidedBy: null,
  decidedAt: null,
  family: null,
  rowKey: null,
  confidence: null,
  blocked: null,
  outcome: null,
  planned: null,
  ...over,
});

const pack = (over: Partial<Pack> = {}): Pack => ({
  id: 'cfp_01M5JNZ2KNRHSXA95J63E41TH2',
  pack: 'IN-FY2026-27',
  version: 1,
  country: 'IN',
  title: null,
  note: null,
  sha256: '0'.repeat(64),
  status: 'draft',
  counts: {
    new: 0,
    changed: 1,
    unchanged: 0,
    present: 0,
    conflict: 0,
    accepted: 1,
    excluded: 0,
    undecided: 0,
  },
  importedBy: 'usr_importer',
  importedAt: '2026-10-13T06:00:00.000Z',
  reviewedBy: null,
  reviewedAt: null,
  activatedBy: null,
  activatedAt: null,
  closedBy: null,
  closedAt: null,
  envelope: null,
  rows: [row({ decision: 'accept' })],
  cases: [{ name: 'TCS', check: 'settlement', pass: true, actual: {}, problems: [], reads: [] }],
  unchecked: [],
  ...over,
});

describe('a pack’s steps for this viewer (§3, C5)', () => {
  it('Finance decides and reviews a draft once every row is decided and one accepted', () => {
    const viewer = { userId: 'usr_importer', permissions: FINANCE };
    expect(packMoves(pack(), viewer)).toEqual({
      decide: true,
      review: true,
      reopen: false,
      reject: true,
      activate: false,
      activateBlocked: null,
    });
    const undecided = pack({ counts: { ...pack().counts, accepted: 0, undecided: 1 } });
    expect(packMoves(undecided, viewer).review).toBe(false);
    // An admin without Finance's permission only reads.
    expect(packMoves(pack(), { userId: 'usr_admin', permissions: ADMIN })).toMatchObject({
      decide: false,
      review: false,
      reject: false,
    });
  });

  it('someone who neither imported nor reviewed activates a reviewed pack whose cases pass', () => {
    const reviewed = pack({ status: 'reviewed', reviewedBy: 'usr_reviewer' });
    expect(packMoves(reviewed, { userId: 'usr_second', permissions: FINANCE })).toMatchObject({
      activate: true,
      reopen: true,
      decide: false,
      activateBlocked: null,
    });
    for (const own of ['usr_importer', 'usr_reviewer']) {
      expect(packMoves(reviewed, { userId: own, permissions: FINANCE })).toMatchObject({
        activate: false,
        activateBlocked:
          'You imported, decided or reviewed this pack, so someone else activates it.',
      });
    }
    expect(
      packMoves(reviewed, { userId: 'usr_admin', permissions: ADMIN }).activateBlocked,
    ).toMatch(/Finance/);
    const failing = pack({
      status: 'reviewed',
      reviewedBy: 'usr_reviewer',
      cases: [
        { name: 'TCS', check: 'settlement', pass: false, actual: {}, problems: ['x'], reads: [] },
      ],
    });
    expect(packMoves(failing, { userId: 'usr_second', permissions: FINANCE })).toMatchObject({
      activate: false,
      activateBlocked: '1 golden case fails; the pack cannot be activated.',
    });
    expect(
      packMoves(pack({ status: 'active' }), { userId: 'usr_second', permissions: FINANCE }),
    ).toEqual({
      decide: false,
      review: false,
      reopen: false,
      reject: false,
      activate: false,
      activateBlocked: null,
    });
  });
});

describe('what activating would do (C4, §5)', () => {
  it('blocks a decider, and a key no case reads; names late starts and their gap', () => {
    const reviewed = pack({
      status: 'reviewed',
      reviewedBy: 'usr_reviewer',
      rows: [row({ decision: 'accept', decidedBy: 'usr_decider' })],
    });
    expect(
      packMoves(reviewed, { userId: 'usr_decider', permissions: FINANCE }).activateBlocked,
    ).toMatch(/decided/);
    expect(
      packMoves(
        { ...reviewed, unchecked: ['tax.eway.threshold_paise'] },
        { userId: 'usr_second', permissions: FINANCE },
      ),
    ).toMatchObject({
      activate: false,
      activateBlocked: expect.stringMatching(/No golden case reads tax\.eway\.threshold_paise/),
    });
    const late = row({
      decision: 'accept',
      validFrom: '2026-04-01',
      planned: { kind: 'late', validFrom: '2026-10-23' },
    });
    expect(lateRows(pack({ rows: [late, row()] }))).toEqual([late]);
    const moment = (iso: string) => iso;
    expect(plannedText(late, moment, (v) => `${v as number}bps`)).toBe(
      'On activation: its date has passed, so it applies from activation (about 2026-10-23). Documents dated from 2026-04-01 until then keep 50bps.',
    );
    expect(
      plannedText(
        row({ planned: { kind: 'skipped', reason: 'already the value in force' } }),
        moment,
        String,
      ),
    ).toBe('On activation: not added, already the value in force.');
    expect(plannedText(row(), moment, String)).toBeNull();
  });
});

describe('rows and cases in words', () => {
  const tcs = {
    key: 'tax.gst_tcs.rate_bps',
    type: { kind: 'bps', min: 0, max: 500 },
  } as SettingDefinition;
  const moment = (iso: string) => `at ${iso}`;

  it('names the pack, shows values by type, and what activation did', () => {
    expect(packName(pack())).toBe('IN-FY2026-27 v1');
    expect(rowValueText(tcs, 100)).toBe('1%');
    expect(rowValueText(undefined, [1, 2])).toBe('[1,2]');
    expect(outcomeText(row(), moment)).toBeNull();
    expect(
      outcomeText(
        row({ outcome: { kind: 'added', validFrom: '2026-11-01', clamped: false } }),
        moment,
      ),
    ).toBe('Added from at 2026-11-01.');
    expect(
      outcomeText(
        row({ outcome: { kind: 'added', validFrom: '2026-11-01', clamped: true } }),
        moment,
      ),
    ).toMatch(/five minutes after activation/);
    expect(
      outcomeText(
        row({ outcome: { kind: 'skipped', reason: 'already the value in force' } }),
        moment,
      ),
    ).toBe('Not added: already the value in force.');
    expect(
      caseText({ name: 'A', check: 'value', pass: true, actual: {}, problems: [], reads: [] }),
    ).toBe('A: passes.');
    expect(
      caseText({
        name: 'B',
        check: 'value',
        pass: false,
        actual: null,
        problems: ['p', 'q'],
        reads: [],
      }),
    ).toBe('B: p; q.');
  });

  it('reads the problems of a refused import, at most ten', () => {
    const problems = Array.from({ length: 12 }, (_, i) => `rows.${i}: wrong`);
    expect(importProblems({ error: { code: 'PACK_INVALID', details: { problems } } })).toHaveLength(
      10,
    );
    expect(importProblems({ error: { code: 'PACK_DUPLICATE' } })).toEqual([]);
    expect(importProblems(undefined)).toEqual([]);
  });
});

describe('rule packs v2 in words (adaptability.md §4.5)', () => {
  it('names a row’s family, and a rate per HSN or SAC with its value', () => {
    expect(familyText(row())).toBeNull();
    expect(familyText(row({ family: 'gst_rate', rowKey: '27-R01' }))).toBe(
      'GST rate per HSN or SAC, row 27-R01',
    );
    expect(familyText(row({ family: 'new_family', rowKey: null }))).toBe('new_family');
    const gst = row({ key: 'table:tax_rates', scope: 'code:9403', value: { rateBps: 1800 } });
    expect(isTableRow(gst)).toBe(true);
    expect(isTableRow(row())).toBe(false);
    expect(tableRowLabel(gst)).toBe('GST rate for 9403');
    expect(tableValueText(gst.value)).toBe('18%');
    const cess = row({
      key: 'table:tax_levy_rates',
      scope: 'levy:CESS|code:2402|uqc:KGS',
      value: { rateBps: 0, specificPaise: 4200 },
    });
    expect(tableRowLabel(cess)).toBe('CESS rate for 2402 (KGS)');
    expect(tableValueText(cess.value)).toBe('0% + ₹42.00 per unit');
  });

  it('says whether the CA has signed the pack off', () => {
    const pending = { status: 'PENDING_SPECIALIST', reviewer: null, date: null, reference: null };
    expect(signOffText(pending)).toBe('Awaiting the CA’s sign-off');
    expect(
      signOffText({ status: 'SIGNED_OFF', reviewer: 'A CA', date: '2027-03-01', reference: 'L-1' }),
    ).toBe('Signed off by A CA on 2027-03-01 (L-1)');
  });
});
