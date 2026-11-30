// {Brand} Certified courses (docs/design/certification.md §1, §6): publishing a course sends its
// lessons and test, the key included, to Growth with the publishing editor's own staff session;
// unpublishing or deleting it withdraws it there. Growth unavailable: the change is refused, so
// the CMS never shows a course live that Growth does not have, nor the reverse.
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import {
  APIError,
  type CollectionAfterChangeHook,
  type CollectionBeforeChangeHook,
  type CollectionBeforeDeleteHook,
  type CollectionSlug,
  type PayloadRequest,
} from 'payload';
import { readCookie, SESSION_COOKIE } from '../auth/staff';

type Doc = Record<string, unknown> & { _status?: string };

/** A course as Growth takes it (`PUT /admin/growth/certification/courses/{code}`). */
export interface CoursePayload {
  title: string;
  summary: string;
  trade: string | null;
  lessons: { title: string; body: string }[];
  questions: { prompt: string; options: string[]; answer: number }[];
}

export type SyncAnswer = { ok: true } | { ok: false; message: string };

export interface CourseSync {
  publish(
    code: string,
    course: CoursePayload,
    editorToken: string | undefined,
  ): Promise<SyncAnswer>;
  withdraw(code: string, editorToken: string | undefined): Promise<SyncAnswer>;
}

const UNAVAILABLE = 'Growth could not take the course just now. Try again shortly.';

/** Without core-api configured, courses are drafted but never published. */
export const courseSyncUnavailable: CourseSync = {
  publish: async () => ({ ok: false, message: UNAVAILABLE }),
  withdraw: async () => ({ ok: false, message: UNAVAILABLE }),
};

/** Growth's admin routes, asked as the editor (content:publish). */
export function growthCourseSync(coreApiUrl: string, fetchImpl: typeof fetch = fetch): CourseSync {
  const client = (token: string) =>
    createCoreApiClient({ baseUrl: coreApiUrl, getToken: () => token, fetch: fetchImpl });
  return {
    async publish(code, course, editorToken) {
      if (!editorToken) return { ok: false, message: UNAVAILABLE };
      try {
        const { data, error } = await client(editorToken).PUT(
          '/admin/growth/certification/courses/{code}',
          { params: { path: { code } }, body: course },
        );
        if (data) return { ok: true };
        // Growth's own reason (a question without its right option, say) is the editor's to fix.
        const message = (error as { error?: { message?: string } } | undefined)?.error?.message;
        return { ok: false, message: message ?? UNAVAILABLE };
      } catch {
        return { ok: false, message: UNAVAILABLE };
      }
    },
    async withdraw(code, editorToken) {
      if (!editorToken) return { ok: false, message: UNAVAILABLE };
      try {
        const { data, response } = await client(editorToken).POST(
          '/admin/growth/certification/courses/{code}/withdraw',
          { params: { path: { code } } },
        );
        // Never published to Growth: nothing to withdraw.
        if (data || response.status === 404) return { ok: true };
        return { ok: false, message: UNAVAILABLE };
      } catch {
        return { ok: false, message: UNAVAILABLE };
      }
    },
  };
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const rows = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? (value as Record<string, unknown>[]) : [];

/**
 * A course document as Growth takes it, or why it cannot be published: each question needs
 * exactly one option marked right.
 */
export function courseFromDoc(doc: Doc): { code: string; course: CoursePayload } | string {
  const code = text(doc['slug']);
  if (!code) return 'A course needs its slug.';
  const lessons = rows(doc['lessons']).map((l) => ({
    title: text(l['title']),
    body: text(l['body']),
  }));
  if (lessons.length === 0) return 'A course needs at least one lesson.';
  const questions: CoursePayload['questions'] = [];
  for (const [i, q] of rows(doc['questions']).entries()) {
    const options = rows(q['options']);
    const right = options.flatMap((o, index) => (o['correct'] === true ? [index] : []));
    if (right.length !== 1) return `Question ${i + 1} needs exactly one option marked right.`;
    questions.push({
      prompt: text(q['prompt']),
      options: options.map((o) => text(o['text'])),
      answer: right[0]!,
    });
  }
  if (questions.length === 0) return 'A course needs a test of at least one question.';
  const trade = text(doc['trade']);
  return {
    code,
    course: {
      title: text(doc['title']),
      summary: text(doc['summary']),
      trade: trade || null,
      lessons,
      questions,
    },
  };
}

/**
 * Publishing sends the course to Growth first; its refusal is the editor's message. The course's
 * code must be its own: another document holding the slug would otherwise overwrite that course in
 * Growth before the CMS's unique index refuses the save.
 */
export function publishCourse(sync: CourseSync): CollectionBeforeChangeHook {
  return async ({ data, originalDoc, req, collection }) => {
    if (data._status !== 'published') return data;
    const shaped = courseFromDoc({ ...(originalDoc as Doc | undefined), ...data });
    if (typeof shaped === 'string') throw new APIError(shaped, 422, undefined, true);
    const id = (originalDoc as { id?: number | string } | undefined)?.id;
    const holder = (await req.payload.db.findOne({
      collection: collection.slug,
      where: {
        and: [
          { slug: { equals: shaped.code } },
          ...(id === undefined ? [] : [{ id: { not_equals: id } }]),
        ],
      },
      req,
    })) as Doc | null;
    if (holder) {
      throw new APIError(
        'Another course already uses this slug. Choose another.',
        422,
        undefined,
        true,
      );
    }
    const answer = await sync.publish(
      shaped.code,
      shaped.course,
      readCookie(req.headers, SESSION_COOKIE),
    );
    if (!answer.ok) throw new APIError(answer.message, 422, undefined, true);
    return data;
  };
}

/** The hooks' note, within one save, of whether the course was live before it. */
const WAS_LIVE = 'certificationCourseWasLive';

/**
 * The course as the site has it now: the main document, which a draft saved over a published
 * course leaves alone. Read straight from the database, so no nested operation runs its hooks or
 * replaces the request's context.
 */
async function liveCourse(req: PayloadRequest, slug: CollectionSlug, id: number | string) {
  return (await req.payload.db.findOne({
    collection: slug,
    where: { id: { equals: id } },
    req,
  })) as Doc | null;
}

/**
 * Before a save: whether the course was live, for the unpublish check after it; a live course's
 * slug cannot change.
 */
export const rememberLive: CollectionBeforeChangeHook = async ({
  data,
  originalDoc,
  req,
  collection,
  operation,
}) => {
  const id = (originalDoc as { id?: number | string } | undefined)?.id;
  if (operation === 'update' && id !== undefined) {
    const live = await liveCourse(req, collection.slug, id);
    const liveCode = live?._status === 'published' ? text(live['slug']) : null;
    // A published course's slug is its code in Growth, where attempts and badges name it.
    if (liveCode && typeof data.slug === 'string' && data.slug !== liveCode) {
      throw new APIError(
        'A published course keeps its slug: badges and attempts name it. Unpublish it and make a new course instead.',
        422,
        undefined,
        true,
      );
    }
    req.context[WAS_LIVE] = liveCode;
  }
  return data;
};

/**
 * Unpublishing withdraws the course in Growth: it was live before the save and is not after. A
 * draft saved over a live course leaves the live document published, so withdraws nothing.
 */
export function withdrawOnUnpublish(sync: CourseSync): CollectionAfterChangeHook {
  return async ({ doc, req, collection }) => {
    const wasLive = req.context[WAS_LIVE];
    if (typeof wasLive !== 'string' || !wasLive) return doc;
    if ((doc as Doc)._status === 'published') return doc;
    const live = await liveCourse(req, collection.slug, (doc as { id: number | string }).id);
    if (live?._status === 'published') return doc;
    const answer = await sync.withdraw(wasLive, readCookie(req.headers, SESSION_COOKIE));
    if (!answer.ok) throw new APIError(answer.message, 422, undefined, true);
    return doc;
  };
}

/** Deleting a course withdraws it in Growth first; its badges stand (certification.md §4). */
export function withdrawOnDelete(sync: CourseSync): CollectionBeforeDeleteHook {
  return async ({ id, req, collection }) => {
    const doc = await liveCourse(req, collection.slug, id);
    const code = text(doc?.['slug']);
    if (!code) return;
    const answer = await sync.withdraw(code, readCookie(req.headers, SESSION_COOKIE));
    if (!answer.ok) throw new APIError(answer.message, 422, undefined, true);
  };
}
