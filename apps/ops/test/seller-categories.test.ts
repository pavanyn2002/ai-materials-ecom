// Sellers' category requests (seller-hub.md §3, S3): decisions per state, words, rows, refusals.
import { describe, expect, it } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  allowedCategoryDecisions,
  CATEGORY_DECISION,
  CATEGORY_STATUS,
  CATEGORY_VIEWS,
  categoryError,
  categoryRow,
  isCategoryDecision,
  type CategoryRequest,
  type CategoryStatus,
} from '../src/lib/seller-categories';

const NOW = new Date('2026-10-17T12:00:00Z');

const request = (over: Partial<CategoryRequest> = {}): CategoryRequest => ({
  orgId: 'org_01JZ0000000000000000000000',
  categoryId: 'cat_01JZ0000000000000000000000',
  name: 'Tiles',
  slug: 'tiles',
  status: 'requested',
  note: 'We stock Kajaria and Somany.',
  decisionNote: null,
  requestedAt: '2026-10-17T06:00:00Z',
  decidedAt: null,
  updatedAt: '2026-10-17T06:00:00Z',
  legalName: 'Kaveri Building Supplies Pvt Ltd',
  partyStatus: 'in_review',
  ...over,
});

describe('allowedCategoryDecisions', () => {
  it("follows the approval's state machine: asking and withdrawing are the seller's", () => {
    const expected: Record<CategoryStatus, string[]> = {
      requested: ['approve', 'reject'],
      approved: ['revoke'],
      rejected: [],
      revoked: [],
      withdrawn: [],
    };
    for (const [status, decisions] of Object.entries(expected)) {
      expect(allowedCategoryDecisions(status as CategoryStatus), status).toEqual(decisions);
    }
  });

  it('names every decision it allows, with a hint, and guards the form value', () => {
    for (const status of Object.keys(CATEGORY_STATUS) as CategoryStatus[]) {
      for (const decision of allowedCategoryDecisions(status)) {
        expect(CATEGORY_DECISION[decision].hint.length).toBeGreaterThan(10);
      }
    }
    expect(isCategoryDecision('approve')).toBe(true);
    expect(isCategoryDecision('revoke')).toBe(true);
    expect(isCategoryDecision('withdraw')).toBe(false);
    expect(isCategoryDecision('toString')).toBe(false);
  });
});

describe('the queue', () => {
  it('opens on the requests waiting, then every other state once', () => {
    expect(CATEGORY_VIEWS[0]?.key).toBe('requested');
    expect(new Set(CATEGORY_VIEWS.map((v) => v.key))).toEqual(
      new Set(Object.keys(CATEGORY_STATUS)),
    );
  });

  it('shows a request in words, with its age since the seller asked', () => {
    expect(categoryRow(request(), NOW)).toEqual({
      id: 'org_01JZ0000000000000000000000:cat_01JZ0000000000000000000000',
      orgId: 'org_01JZ0000000000000000000000',
      categoryId: 'cat_01JZ0000000000000000000000',
      status: 'requested',
      statusLabel: 'Asked',
      tone: 'warning',
      seller: 'Kaveri Building Supplies Pvt Ltd',
      category: 'Tiles',
      note: 'We stock Kajaria and Somany.',
      decisionNote: null,
      party: 'In review',
      waiting: '6h',
    });
  });

  it('names a category gone from the catalogue by its id', () => {
    const row = categoryRow(
      request({
        name: null,
        status: 'revoked',
        decisionNote: 'Range not stocked.',
        partyStatus: 'verified',
      }),
      NOW,
    );
    expect(row).toMatchObject({
      category: 'cat_01JZ0000000000000000000000',
      statusLabel: 'Revoked',
      tone: 'danger',
      decisionNote: 'Range not stocked.',
      party: 'Verified',
    });
    expect(categoryRow(request({ requestedAt: '2026-10-14T12:00:00Z' }), NOW).waiting).toBe('3d');
  });
});

describe('refusals and notices', () => {
  it("puts core-api's refusals in this queue's words", () => {
    expect(categoryError('INVALID_TRANSITION')).toBe('category_state');
    expect(categoryError('CONFLICT')).toBe('category_state');
    expect(categoryError('FORBIDDEN')).toBe('network_forbidden');
    expect(categoryError('NOT_FOUND')).toBe('NOT_FOUND');
    expect(errorText('category_state')).toMatch(/withdrawn/);
  });

  it('says what each decision did', () => {
    expect(noticeText('category_approve')).toMatch(/may list/);
    expect(noticeText('category_reject')).toMatch(/ask again/);
    expect(noticeText('category_revoke')).toMatch(/Existing offers stay/);
  });
});
