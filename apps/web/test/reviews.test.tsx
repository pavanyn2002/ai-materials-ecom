// A customer's review (reviews.md §2–§4): which subject a form names and where its page is, the
// name the form suggests, the form's parsing and loading the review. The screen is in
// review-screen.test.tsx.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/account/(signed-in)/reviews/actions', () => {
  const action = async () => undefined;
  return { saveReview: action, withdrawReview: action, ratePlatform: action };
});

const r = await import('../src/lib/account/reviews');
type MyReview = import('../src/lib/account/reviews').MyReview;

const ULID = '0'.repeat(26);
const JOB = `qjb_${ULID}`;
const MEDIA = (n: number) => `med_${String(n).padStart(26, '0')}`;

describe('what can be reviewed, and where', () => {
  it('knows each kind’s id and page', () => {
    expect(r.reviewPath('quick_job', JOB)).toBe(`/account/jobs/${JOB}/review`);
    expect(r.reviewPath('project', `prj_${ULID}`)).toBe(`/account/projects/prj_${ULID}/review`);
    expect(r.subjectPath('materials_order', `mto_${ULID}`)).toBe(
      `/account/materials-orders/mto_${ULID}`,
    );
  });

  it('takes a subject from a form only when its id is of its kind', () => {
    expect(r.reviewSubject('quick_job', JOB)).toEqual({ kind: 'quick_job', id: JOB });
    expect(r.reviewSubject('project', `prj_${ULID}`)).toEqual({
      kind: 'project',
      id: `prj_${ULID}`,
    });
    expect(r.reviewSubject('project', JOB)).toBeNull();
    expect(r.reviewSubject('toString', JOB)).toBeNull();
    expect(r.reviewSubject(null, JOB)).toBeNull();
    expect(r.reviewSubject('quick_job', null)).toBeNull();
  });
});

describe('the name the form suggests', () => {
  it('is a first name and an initial, from the customer’s own name', () => {
    expect(r.suggestedName('Asha Rao')).toBe('Asha R.');
    expect(r.suggestedName('  meera  krishna iyer ')).toBe('meera I.');
    expect(r.suggestedName('Ravi')).toBe('Ravi');
    expect(r.suggestedName("D'Souza")).toBe("D'Souza");
  });

  it('is nothing without a name, or for what is not one', () => {
    expect(r.suggestedName(null)).toBe('');
    expect(r.suggestedName('   ')).toBe('');
    expect(r.suggestedName('9876543210')).toBe('');
    expect(r.suggestedName('asha@example.com')).toBe('');
    expect(r.suggestedName('A')).toBe('');
    expect(r.suggestedName('x'.repeat(41))).toBe('');
  });
});

describe('the review form', () => {
  const form = (fields: Record<string, string | string[]>, photoIds: string[] = []) => {
    const f = new FormData();
    for (const [name, value] of Object.entries(fields)) {
      for (const v of [value].flat()) f.append(name, v);
    }
    // The photo picker's uploads (R1-52 APP-16): media ids, never the photos themselves.
    for (const id of photoIds) f.append('photoIds', id);
    return f;
  };
  const valid = { rating: '5', body: '  Neat work.  ', displayName: ' Asha R. ' };

  it('reads the rating, words, name and the photos uploaded', () => {
    expect(
      r.reviewForm(
        form({ ...valid, keepPhoto: [MEDIA(1), MEDIA(1), 'med_bad'] }, [
          MEDIA(2),
          MEDIA(2),
          MEDIA(1),
          'med_bad',
        ]),
      ),
    ).toEqual({
      input: {
        rating: 5,
        body: 'Neat work.',
        displayName: 'Asha R.',
        keepPhotoIds: [MEDIA(1)],
        photoIds: [MEDIA(2)],
      },
    });
    expect(r.reviewForm(form({ ...valid, body: '   ' }))).toEqual({
      input: { rating: 5, displayName: 'Asha R.', keepPhotoIds: [], photoIds: [] },
    });
  });

  it('names the first thing wrong', () => {
    expect(r.reviewForm(form({ ...valid, rating: '0' }))).toEqual({ error: 'review_rating' });
    expect(r.reviewForm(form({ ...valid, rating: '4.5' }))).toEqual({ error: 'review_rating' });
    expect(r.reviewForm(form({ displayName: 'Asha R.' }))).toEqual({ error: 'review_rating' });
    expect(r.reviewForm(form({ ...valid, body: 'x'.repeat(2001) }))).toEqual({
      error: 'review_text',
    });
    expect(r.reviewForm(form({ ...valid, displayName: 'A' }))).toEqual({ error: 'review_name' });
    const kept = [1, 2, 3, 4, 5].map(MEDIA);
    expect(r.reviewForm(form({ ...valid, keepPhoto: kept }, [MEDIA(6), MEDIA(7)]))).toEqual({
      error: 'review_photos',
    });
    // Fewer than the route's six when `reviews.limits.max_photos` says so (R2-74).
    expect(r.reviewForm(form(valid, [MEDIA(1), MEDIA(2)]), 2)).toMatchObject({ input: {} });
    expect(r.reviewForm(form({ ...valid, keepPhoto: [MEDIA(1)] }, [MEDIA(2)]), 1)).toEqual({
      error: 'review_photos',
    });
  });
});

describe('loading the review', () => {
  const api = (status: number, data?: MyReview) =>
    ({
      GET: vi.fn(async () => ({ data, response: new Response(null, { status }) })),
    }) as unknown as Parameters<typeof r.loadReview>[0];

  it('reads the customer’s review of a subject', async () => {
    const mine = { eligible: true, review: null };
    const client = api(200, mine);
    expect(await r.loadReview(client, 'project', `prj_${ULID}`)).toEqual(mine);
    expect(client.GET).toHaveBeenCalledWith('/v1/reviews/{subjectKind}/{subjectId}', {
      params: { path: { subjectKind: 'project', subjectId: `prj_${ULID}` } },
    });
  });

  it('has nothing for someone else’s subject, and fails loudly when core-api does', async () => {
    expect(await r.loadReview(api(404), 'quick_job', JOB)).toBeNull();
    await expect(r.loadReview(api(500), 'quick_job', JOB)).rejects.toThrow('500');
  });
});
