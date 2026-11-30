// The customer's rating of us beside their review (two-way-feedback.md §4): the form's parsing,
// loading it only for jobs and projects; the screen is in platform-rating-screen.test.tsx.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/account/(signed-in)/reviews/actions', () => {
  const action = async () => undefined;
  return { saveReview: action, withdrawReview: action, ratePlatform: action };
});

const f = await import('../src/lib/account/feedback');
type MyFeedback = import('../src/lib/account/feedback').MyFeedback;

const ULID = '0'.repeat(26);
const JOB = `qjb_${ULID}`;
const form = (entries: [string, string][]) => {
  const data = new FormData();
  for (const [key, value] of entries) data.append(key, value);
  return data;
};

describe('the rating form', () => {
  it('takes 1 to 5 stars and an optional comment', () => {
    expect(f.platformForm(form([['rating', '5']]))).toEqual({ input: { rating: 5 } });
    expect(
      f.platformForm(
        form([
          ['rating', '2'],
          ['comment', '  Slow replies from support.  '],
        ]),
      ),
    ).toEqual({ input: { rating: 2, comment: 'Slow replies from support.' } });
    expect(f.platformForm(form([['rating', '0']]))).toEqual({ error: 'feedback_rating' });
    expect(f.platformForm(form([]))).toEqual({ error: 'feedback_rating' });
    expect(
      f.platformForm(
        form([
          ['rating', '4'],
          ['comment', 'x'.repeat(501)],
        ]),
      ),
    ).toEqual({ error: 'feedback_comment' });
  });
});

describe('loading it', () => {
  const api = (status: number, data?: MyFeedback) =>
    ({
      GET: vi.fn(async () => ({ data, response: new Response(null, { status }) })),
    }) as unknown as Parameters<typeof f.loadFeedback>[0];

  it('reads jobs and projects only, nothing for materials orders or another’s job', async () => {
    const mine = { open: true, platform: null };
    const client = api(200, mine);
    expect(await f.loadFeedback(client, 'quick_job', JOB)).toEqual(mine);
    expect(client.GET).toHaveBeenCalledWith('/v1/feedback/{subjectKind}/{subjectId}', {
      params: { path: { subjectKind: 'quick_job', subjectId: JOB } },
    });
    const unused = api(200, mine);
    expect(await f.loadFeedback(unused, 'materials_order', `mto_${ULID}`)).toBeNull();
    expect(unused.GET).not.toHaveBeenCalled();
    expect(await f.loadFeedback(api(404), 'project', `prj_${ULID}`)).toBeNull();
    // A failed read hides the prompt rather than breaking the review page.
    expect(await f.loadFeedback(api(500), 'project', `prj_${ULID}`)).toBeNull();
  });
});
