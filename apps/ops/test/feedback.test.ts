// Feedback as Ops read it (two-way-feedback.md §3, §4): the customer's summary in words, the
// tag counts, the tones and where a rated job lives in Ops.
import { describe, expect, it } from 'vitest';
import {
  feedbackView,
  jobHref,
  ratingTone,
  summaryLine,
  tagCounts,
  type CustomerSummary,
} from '../src/lib/feedback';

const tags = (given: Partial<CustomerSummary['tags']> = {}): CustomerSummary['tags'] => ({
  site_ready: 0,
  site_access_issues: 0,
  prompt_approvals: 0,
  slow_approvals: 0,
  clear_brief: 0,
  scope_changes: 0,
  respectful: 0,
  hard_to_reach: 0,
  ...given,
});

describe("a customer's summary", () => {
  it('says when no vendor has rated them', () => {
    expect(
      summaryLine({ count: 0, average: null, tags: tags(), lowRatedVendors: 0, lowRating: 2 }),
    ).toBe('No vendor has rated this customer yet.');
  });

  it('gives the count and average, and names how many vendors matching now orders last', () => {
    const summary = { count: 3, average: 2.7, tags: tags(), lowRatedVendors: 0, lowRating: 2 };
    expect(summaryLine(summary)).toBe('3 ratings from vendors, average 2.7 of 5.');
    expect(summaryLine({ ...summary, lowRatedVendors: 1 })).toBe(
      '3 ratings from vendors, average 2.7 of 5. 1 vendor rated them 2 or lower: matching puts it after the others for this customer.',
    );
    expect(summaryLine({ ...summary, count: 1, lowRatedVendors: 2 })).toMatch(
      /^1 rating from vendors.*2 vendors rated them 2 or lower: matching puts them after/,
    );
    // The low rating in force, as core-api counted with it (feedback.ratings.low_rating, R2-74).
    expect(summaryLine({ ...summary, lowRatedVendors: 1, lowRating: 3 })).toContain(
      '1 vendor rated them 3 or lower',
    );
  });

  it('counts the tags given, most often first, and leaves the rest out', () => {
    expect(
      tagCounts({
        count: 2,
        average: 3,
        tags: tags({ slow_approvals: 1, site_access_issues: 2 }),
        lowRatedVendors: 0,
        lowRating: 2,
      }),
    ).toEqual([
      { label: 'Site access problems', tone: 'danger', n: 2 },
      { label: 'Slow approvals', tone: 'danger', n: 1 },
    ]);
  });
});

describe('the rest', () => {
  it('tones low ratings as a problem and links projects only', () => {
    expect([1, 2, 3, 4, 5].map((n) => ratingTone(n, 2))).toEqual([
      'danger',
      'danger',
      'warning',
      'success',
      'success',
    ]);
    // Toned by the low rating in force.
    expect([1, 2, 3, 4, 5].map((n) => ratingTone(n, 1))).toEqual([
      'danger',
      'warning',
      'warning',
      'success',
      'success',
    ]);
    expect([3, 4, 5].map((n) => ratingTone(n, 4))).toEqual(['danger', 'danger', 'success']);
    expect(jobHref('project', 'prj_1')).toBe('/projects/prj_1');
    expect(jobHref('quick_job', 'qjb_1')).toBeNull();
    expect(feedbackView('platform')).toBe('platform');
    expect(feedbackView('anything')).toBe('customers');
  });
});
