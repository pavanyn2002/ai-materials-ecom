// Vendors and sellers (network.md §3, ops-operations.md §5): decisions per state, words, rows.
import { describe, expect, it } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  allowedDecisions,
  awaitingReview,
  DECISION,
  hasTradeTier,
  ineligibleReason,
  isDecision,
  isPartyKind,
  isWarningReason,
  networkError,
  newestFirst,
  noteOf,
  overrideReasonOf,
  PARTY_STATUS,
  PARTY_VIEWS,
  payoutAccountInFlight,
  partyRow,
  PROFESSION_LABEL,
  scopedChecks,
  tierOf,
  type OpsCheck,
  type OpsParty,
  type OpsWarning,
  type PartyStatus,
} from '../src/lib/network';

const NOW = new Date('2026-10-16T12:00:00Z');

const party = (over: Partial<OpsParty> = {}): OpsParty => ({
  orgId: 'org_01JZ0000000000000000000000',
  kind: 'vendor',
  status: 'in_review',
  legalName: 'Sharma Electricals',
  businessType: 'proprietorship',
  panLast4: '234F',
  panVerified: true,
  panNameMatch: true,
  gstClassification: 'registered',
  gstin: '29ABCDE1234F1Z5',
  gstinVerified: true,
  gstStateCode: '29',
  turnoverDeclaredFy: null,
  suppliesMaterials: false,
  trades: ['electrical'],
  servicePincodes: ['560001'],
  maxConcurrentJobs: 3,
  registeredAddress: {
    line1: '1 MG Road',
    line2: null,
    city: 'Bengaluru',
    state: 'Karnataka',
    pincode: '560001',
  },
  carePhone: null,
  careEmail: null,
  udyamNumber: null,
  profession: null,
  tradeTier: null,
  statusNote: null,
  payoutStatus: 'none',
  bankLast4: null,
  verifiedAt: null,
  updatedAt: '2026-10-13T12:00:00Z',
  ...over,
});

describe('allowedDecisions', () => {
  it('follows the party state machine', () => {
    const expected: Record<PartyStatus, string[]> = {
      draft: [],
      in_review: ['approve', 'return', 'reject'],
      verified: ['suspend', 'return'],
      suspended: ['reinstate', 'return'],
      rejected: ['return'],
    };
    for (const [status, decisions] of Object.entries(expected)) {
      expect(allowedDecisions(status as PartyStatus), status).toEqual(decisions);
    }
  });

  it('offers a label, a hint and a notice for every decision', () => {
    for (const d of ['approve', 'return', 'reject', 'suspend', 'reinstate'] as const) {
      expect(DECISION[d].label.length, d).toBeGreaterThan(0);
      expect(noticeText(`party_${d}`), d).toBeDefined();
    }
  });

  it('takes only the five decisions from a form', () => {
    expect(isDecision('approve')).toBe(true);
    for (const bad of ['submit', '', 'toString', '__proto__'])
      expect(isDecision(bad), bad).toBe(false);
  });
});

describe('labels', () => {
  it('has a view per status, in review first', () => {
    expect(PARTY_VIEWS.map((v) => v.label)).toEqual([
      'In review',
      'Verified',
      'Suspended',
      'Rejected',
      'Drafts',
    ]);
    expect(PARTY_VIEWS.map((v) => v.key).sort()).toEqual(Object.keys(PARTY_STATUS).sort());
  });

  it('says why a party is not eligible, with a fallback for new reasons', () => {
    expect(ineligibleReason('background_check_adverse')).toMatch(/adverse and not cleared/);
    expect(ineligibleReason('payout_not_active')).toMatch(/payout account/);
    expect(ineligibleReason('payout_outdated')).toMatch(/onboarded again/);
    expect(ineligibleReason('something_new')).toBe('Not eligible: something new.');
  });

  it('checks kinds and warning reasons', () => {
    expect(isPartyKind('seller')).toBe(true);
    expect(isPartyKind('household')).toBe(false);
    expect(isWarningReason('delay')).toBe(true);
    expect(isWarningReason('rude')).toBe(false);
  });
});

describe('checks and warnings', () => {
  it('finds adverse checks nobody reviewed', () => {
    expect(awaitingReview({ status: 'adverse', reviewOutcome: null })).toBe(true);
    expect(awaitingReview({ status: 'adverse', reviewOutcome: 'cleared' })).toBe(false);
    expect(awaitingReview({ status: 'clear', reviewOutcome: null })).toBe(false);
  });

  it('sets each check by whom it is about: the business first, then team members (R2-30)', () => {
    const check = (id: string, extra: object = {}) =>
      ({
        id,
        status: 'adverse',
        reviewOutcome: null,
        subjectUserId: `usr_${id}`,
        ...extra,
      }) as unknown as OpsCheck;
    const scoped = scopedChecks({
      checks: [check('p1')],
      memberChecks: [check('m1'), check('m2', { subjectBoundAt: null })],
    });
    expect(scoped.map((c) => [c.id, c.scope, c.memberUserId])).toEqual([
      ['p1', 'party', null],
      ['m1', 'member', 'usr_m1'],
      ['m2', 'member', 'usr_m2'],
    ]);
    expect(scoped.filter(awaitingReview)).toHaveLength(3);
    expect(scopedChecks({ checks: [check('p2')], memberChecks: [] })[0]?.scope).toBe('party');
  });

  it('puts warnings newest first without changing the input', () => {
    const w = (id: string, createdAt: string): OpsWarning => ({
      id,
      reason: 'delay',
      note: 'Late twice',
      createdBy: 'usr_1',
      createdAt,
    });
    const input = [w('a', '2026-10-01T00:00:00Z'), w('b', '2026-10-10T00:00:00Z')];
    expect(newestFirst(input).map((x) => x.id)).toEqual(['b', 'a']);
    expect(input.map((x) => x.id)).toEqual(['a', 'b']);
  });
});

describe('noteOf', () => {
  it('takes 3 to max characters once trimmed', () => {
    expect(noteOf('  ok fine ', 500)).toBe('ok fine');
    expect(noteOf('ab', 500)).toBeNull();
    expect(noteOf('a'.repeat(501), 500)).toBeNull();
    expect(noteOf('a'.repeat(1000), 1000)).toHaveLength(1000);
  });
});

describe('overrideReasonOf', () => {
  it('takes a PAN name override reason of 10 to 500 characters once trimmed (R1-52)', () => {
    expect(overrideReasonOf('  Married name; PAN shows the maiden name ')).toBe(
      'Married name; PAN shows the maiden name',
    );
    expect(overrideReasonOf('too short')).toBeNull();
    expect(overrideReasonOf('a'.repeat(501))).toBeNull();
  });
});

describe('networkError', () => {
  it('puts refusals in the queue’s words', () => {
    expect(errorText(networkError('INVALID_TRANSITION'))).toMatch(/party’s state/);
    expect(errorText(networkError('CONFLICT'))).toMatch(/party’s state/);
    expect(errorText(networkError('FORBIDDEN'))).toMatch(/network access/);
    expect(errorText(networkError('NOT_ELIGIBLE'))).toMatch(/cannot be verified yet/);
  });

  it('explains the second approver and the PAN name override (R1-52)', () => {
    expect(errorText(networkError('OWN_APPLICATION'))).toMatch(/another Ops member/);
    expect(errorText(networkError('PAN_NAME_MISMATCH'))).toMatch(/override/);
    expect(errorText('pan_override')).toMatch(/10 to 500 characters/);
  });
});

describe('partyRow', () => {
  it('maps a party to a queue row, never with the full PAN', () => {
    expect(partyRow(party(), NOW)).toEqual({
      orgId: 'org_01JZ0000000000000000000000',
      status: 'in_review',
      statusLabel: 'In review',
      tone: 'warning',
      name: 'Sharma Electricals',
      kind: 'Vendor',
      pan: '••••••234F',
      gst: '29ABCDE1234F1Z5',
      place: 'Bengaluru, Karnataka',
      waiting: '3d',
      invited: null,
    });
  });

  it('badges a party a seller invited, and none without an inviter (R2-53)', () => {
    expect(
      partyRow({ ...party({ kind: 'trade_buyer' }), invitedBy: 'Kaveri Tiles' }, NOW),
    ).toMatchObject({ kind: 'Trade buyer', invited: 'Invited by Kaveri Tiles' });
    expect(partyRow({ ...party(), invitedBy: null }, NOW).invited).toBeNull();
    expect(partyRow({ ...party(), invitedBy: '' }, NOW).invited).toBeNull();
  });

  it('says when a party is unregistered or has no address', () => {
    const row = partyRow(
      party({ kind: 'seller', gstin: null, registeredAddress: null, status: 'suspended' }),
      NOW,
    );
    expect(row).toMatchObject({ kind: 'Seller', gst: 'Unregistered', place: '—', tone: 'danger' });
  });
});

describe('trade buyers (trade-accounts.md)', () => {
  it('are a kind of party with a profession, and with vendors may have a tier', () => {
    expect(isPartyKind('trade_buyer')).toBe(true);
    const row = partyRow(party({ kind: 'trade_buyer', profession: 'architect' }), NOW);
    expect(row.kind).toBe('Trade buyer');
    expect(PROFESSION_LABEL.architect).toBe('Architect');
    expect([hasTradeTier('trade_buyer'), hasTradeTier('vendor'), hasTradeTier('seller')]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('takes a tier as Pricing names one, or none, from a form', () => {
    expect(tierOf('gold')).toBe('gold');
    expect(tierOf('trade_plus')).toBe('trade_plus');
    expect(tierOf('none')).toBeNull();
    expect(tierOf('')).toBeUndefined();
    expect(tierOf('Gold Tier')).toBeUndefined();
  });

  it('reads the party again only while its payout account waits to be activated (FI-07)', () => {
    const states = [
      'none',
      'created',
      'activated',
      'needs_clarification',
      'suspended',
      'outdated',
    ] as const;
    expect(states.filter((payoutStatus) => payoutAccountInFlight({ payoutStatus }))).toEqual([
      'created',
    ]);
  });

  it('explains a tier Pricing does not hold, and the tier change', () => {
    expect(errorText('TIER_UNKNOWN')).toMatch(/Pricing first/);
    expect(errorText('tier_form')).toMatch(/tiers Pricing holds/);
    expect(noticeText('tier_changed')).toMatch(/placed orders keep theirs/);
  });
});
