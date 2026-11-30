// The review moderation queue (reviews.md §3, §4): rows, reasons and the decision's inputs.
import { describe, expect, it } from 'vitest';
import { errorText } from '../src/lib/messages';
import { age } from '../src/lib/orders';
import {
  excerpt,
  httpUrl,
  isRejectReason,
  rejectNoteOf,
  reviewError,
  reviewRow,
  stars,
  subjectHref,
  versionOf,
  type OpsReview,
} from '../src/lib/reviews';

const NOW = new Date('2026-10-16T12:00:00Z');

const review = (over: Partial<OpsReview> = {}): OpsReview => ({
  id: 'rev_01JZ0000000000000000000000',
  subjectKind: 'materials_order',
  subjectId: 'mto_01JZ0000000000000000000000',
  rating: 2,
  body: 'Late by  two days.\nCement was fine.',
  displayName: 'Asha K',
  photos: [
    { id: 'med_1', thumbUrl: 'https://media.test/t.webp', mediumUrl: 'https://media.test/m.webp' },
    { id: 'med_2', thumbUrl: 'javascript:alert(1)', mediumUrl: null },
  ],
  status: 'pending',
  rejectReason: null,
  rejectNote: null,
  version: 3,
  updatedAt: '2026-10-16T07:00:00Z',
  publishedAt: null,
  reviewerId: 'usr_1',
  orgId: 'org_1',
  orgName: 'Shree Cements',
  createdAt: '2026-10-15T07:00:00Z',
  ...over,
});

describe('stars', () => {
  it('draws the rating and says it in words', () => {
    expect(stars(3)).toEqual({ glyphs: '★★★☆☆', label: '3 out of 5 stars' });
    expect(stars(5).glyphs).toBe('★★★★★');
    expect(stars(9).label).toBe('5 out of 5 stars');
  });
});

describe('excerpt', () => {
  it('flattens the text and cuts long reviews', () => {
    expect(excerpt('  Good\n\nwork ')).toBe('Good work');
    const long = excerpt('a'.repeat(200));
    expect(long).toHaveLength(80);
    expect(long.endsWith('…')).toBe(true);
  });

  it('says when there is no text', () => {
    expect(excerpt(null)).toBe('(rating only)');
    expect(excerpt('   ')).toBe('(rating only)');
  });
});

describe('subjectHref', () => {
  it('links the subjects Ops has a page for', () => {
    expect(subjectHref('materials_order', 'mto_1')).toBe('/queues/materials-orders/mto_1');
    expect(subjectHref('project', 'prj_1')).toBe('/projects/prj_1');
    expect(subjectHref('quick_job', 'qjb_1')).toBeNull();
  });
});

describe('reviewRow', () => {
  it('maps a review to a queue row', () => {
    const row = reviewRow(review(), NOW, true);
    expect(row).toMatchObject({
      status: 'pending',
      excerpt: 'Late by two days. Cement was fine.',
      body: 'Late by  two days.\nCement was fine.',
      org: 'Shree Cements',
      kind: 'Materials order',
      subjectHref: '/queues/materials-orders/mto_01JZ0000000000000000000000',
      version: 3,
      age: '5h',
      rejectReason: null,
    });
  });

  it('keeps only http(s) photo links', () => {
    expect(reviewRow(review(), NOW, true).photos).toEqual([
      {
        id: 'med_1',
        thumbUrl: 'https://media.test/t.webp',
        mediumUrl: 'https://media.test/m.webp',
      },
      { id: 'med_2', thumbUrl: null, mediumUrl: null },
    ]);
  });

  it('falls back to the org id, names the reason, and links nothing without access', () => {
    const row = reviewRow(
      review({ orgName: null, status: 'rejected', rejectReason: 'personal_data', rejectNote: 'x' }),
      NOW,
      false,
    );
    expect(row.org).toBe('org_1');
    expect(row.rejectReason).toMatch(/^Personal data/);
    expect(row.rejectNote).toBe('x');
    expect(row.subjectHref).toBeNull();
  });
});

describe('the decision inputs', () => {
  it('takes only the five published reasons', () => {
    for (const r of ['personal_data', 'abusive', 'not_about_the_work', 'advertising', 'unlawful'])
      expect(isRejectReason(r), r).toBe(true);
    for (const r of ['low_rating', '', 'toString', '__proto__'])
      expect(isRejectReason(r), r).toBe(false);
  });

  it('takes a positive whole version', () => {
    expect(versionOf('3')).toBe(3);
    for (const bad of ['', '0', '-1', '1.5', 'x', '01']) expect(versionOf(bad), bad).toBeNull();
  });

  it('takes no note, or a note of 3 to 500 characters', () => {
    expect(rejectNoteOf('  ')).toEqual({ note: undefined });
    expect(rejectNoteOf(' Remove the phone number. ')).toEqual({
      note: 'Remove the phone number.',
    });
    expect(rejectNoteOf('ab')).toBeNull();
    expect(rejectNoteOf('a'.repeat(501))).toBeNull();
  });

  it('keeps only http(s) URLs', () => {
    expect(httpUrl('http://localhost:9000/x')).toBe('http://localhost:9000/x');
    expect(httpUrl('data:image/png;base64,x')).toBeNull();
    expect(httpUrl(null)).toBeNull();
  });
});

describe('reviewError', () => {
  it('puts the refusals in the queue’s words', () => {
    expect(errorText(reviewError('REVIEW_CHANGED'))).toMatch(/customer changed this review/);
    expect(errorText(reviewError('INVALID_TRANSITION'))).toMatch(/no longer waiting/);
    expect(errorText(reviewError('NOT_FOUND'))).toMatch(/no longer waiting/);
    expect(errorText(reviewError('FORBIDDEN'))).toMatch(/cannot moderate reviews/);
    expect(reviewError('failed')).toBe('failed');
  });
});

describe('age', () => {
  it('counts hours, then days from two days on', () => {
    expect(age('2026-10-16T11:59:00Z', NOW)).toBe('0h');
    expect(age('2026-10-14T13:00:00Z', NOW)).toBe('47h');
    expect(age('2026-10-13T12:00:00Z', NOW)).toBe('3d');
    expect(age('2026-10-17T12:00:00Z', NOW)).toBe('0h');
  });
});
