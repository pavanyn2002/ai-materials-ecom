// What happens when content is published (docs/design/content.md §3): a moved page leaves a
// redirect behind (C2), `web` refreshes its cache (C4), and a gallery needs the customer's
// consent (C3).
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { contentTag, type RevalidateRequest } from '@platform/contracts/content';
import {
  APIError,
  type CollectionAfterChangeHook,
  type CollectionAfterReadHook,
  type CollectionAfterDeleteHook,
  type CollectionBeforeChangeHook,
  type PayloadRequest,
} from 'payload';
import { isEditor } from '../access';
import { readCookie, SESSION_COOKIE } from '../auth/staff';

type Doc = Record<string, unknown> & { _status?: string };

/** The public URL of a document, or null when it has none yet. */
export type PathOf = (doc: Doc, req: PayloadRequest) => Promise<string | null>;

/** C2: once a published page moves, its old URL redirects to the new one, permanently. */
export function redirectOnMove(pathOf: PathOf): CollectionAfterChangeHook {
  return async ({ doc, previousDoc, req }) => {
    if ((doc as Doc)._status !== 'published' || (previousDoc as Doc)?._status !== 'published') {
      return doc;
    }
    const [from, to] = await Promise.all([pathOf(previousDoc, req), pathOf(doc, req)]);
    if (!from || !to || from === to) return doc;
    const common = { collection: 'redirects' as const, overrideAccess: true, req };
    // Older redirects follow the page, and one that would now loop goes.
    await req.payload.update({ ...common, where: { to: { equals: from } }, data: { to } });
    await req.payload.delete({ ...common, where: { from: { equals: to } } });
    const existing = await req.payload.find({ ...common, where: { from: { equals: from } } });
    const [current] = existing.docs;
    if (current) await req.payload.update({ ...common, id: current.id, data: { to } });
    else await req.payload.create({ ...common, data: { from, to } });
    return doc;
  };
}

/** Tells `web` which cache tags to refresh. Never throws: publishing must not fail on it. */
export type Notify = (request: RevalidateRequest) => Promise<boolean>;

export function webNotifier(options: {
  webUrl: string;
  secret: string;
  fetch?: typeof fetch;
  attempts?: number;
  delayMs?: number;
  onFailure?: (error: unknown) => void;
}): Notify {
  const send = options.fetch ?? fetch;
  const attempts = options.attempts ?? 3;
  const delayMs = options.delayMs ?? 500;
  return async (request) => {
    let last: unknown;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await send(new URL('/api/revalidate', options.webUrl), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-revalidate-secret': options.secret,
          },
          body: JSON.stringify(request),
        });
        if (response.ok) return true;
        last = new Error(`web answered ${response.status}`);
      } catch (error) {
        last = error;
      }
      if (attempt < attempts) await new Promise((r) => setTimeout(r, delayMs * 2 ** (attempt - 1)));
    }
    // The page's cache still expires on its own within the hour (design §7).
    options.onFailure?.(last);
    return false;
  };
}

/** C4: published content, and content just unpublished, refreshes `web`. */
export function revalidateOnChange(collection: string, notify: Notify) {
  const afterChange: CollectionAfterChangeHook = async ({ doc, previousDoc }) => {
    const live = (doc as Doc)._status === 'published';
    const wasLive = (previousDoc as Doc | undefined)?._status === 'published';
    if (live || wasLive) await notify({ tags: [contentTag(collection)] });
    return doc;
  };
  const afterDelete: CollectionAfterDeleteHook = async ({ doc }) => {
    if ((doc as Doc)._status === 'published') await notify({ tags: [contentTag(collection)] });
    return doc;
  };
  return { afterChange, afterDelete };
}

/**
 * C3: whether the customer agreed to show this project; `unavailable` when Projects cannot say.
 * Asked with the publishing editor's own staff session (compliance.md §4).
 */
export type ConsentCheck = (
  projectRef: string,
  consentRef: string,
  editorToken: string | undefined,
) => Promise<'granted' | 'missing' | 'unavailable'>;

/** Without core-api configured, galleries are drafted but never published. */
export const consentNotYetAvailable: ConsentCheck = async () => 'unavailable';

const PROJECT_ID = /^prj_[0-9A-HJKMNP-TV-Z]{26}$/;
const CONSENT_ID = /^pgc_[0-9A-HJKMNP-TV-Z]{26}$/;

/** Projects' publish check (compliance.md K6): granted only while the consent is active. */
export function projectsConsent(coreApiUrl: string, fetchImpl: typeof fetch = fetch): ConsentCheck {
  return async (projectRef, consentRef, editorToken) => {
    if (!PROJECT_ID.test(projectRef) || !CONSENT_ID.test(consentRef)) return 'missing';
    if (!editorToken) return 'unavailable';
    try {
      const { data, response } = await createCoreApiClient({
        baseUrl: coreApiUrl,
        getToken: () => editorToken,
        fetch: fetchImpl,
      }).GET('/admin/projects/{id}/gallery-consent', {
        params: { path: { id: projectRef }, query: { consentId: consentRef } },
      });
      if (data) return data.granted ? 'granted' : 'missing';
      return response.status === 404 ? 'missing' : 'unavailable';
    } catch {
      return 'unavailable';
    }
  };
}

/** Whether a gallery's consent is active now, as anyone may ask (compliance.md K6). */
export type PublicConsent = (consentRef: string) => Promise<boolean>;

/** How long Projects' answer may be reused: the same minute `web` allows. */
const PUBLIC_CONSENT_TTL_MS = 60_000;

/**
 * R1-52: Projects' public answer, at most a minute old. Anything but a clear "active" (a
 * withdrawal, an error, Projects down) counts as no consent, so photos are never shown unsure.
 */
export function publicGalleryConsent(
  coreApiUrl: string,
  fetchImpl: typeof fetch = fetch,
  now = () => Date.now(),
): PublicConsent {
  const answers = new Map<string, { active: boolean; at: number }>();
  const ask = async (consentRef: string) => {
    try {
      const res = await fetchImpl(
        new URL(`/v1/public/gallery-consents/${consentRef}`, coreApiUrl).toString(),
      );
      return res.ok && ((await res.json()) as { active?: unknown }).active === true;
    } catch {
      return false;
    }
  };
  return async (consentRef) => {
    if (!CONSENT_ID.test(consentRef)) return false;
    const cached = answers.get(consentRef);
    if (cached && now() - cached.at < PUBLIC_CONSENT_TTL_MS) return cached.active;
    const active = await ask(consentRef);
    answers.set(consentRef, { active, at: now() });
    return active;
  };
}

/**
 * R1-52: the CMS's own API stops showing a gallery's photos and story once the customer withdraws
 * consent, as `web` does; editors still see everything.
 */
export function hideWithoutConsent(check: PublicConsent): CollectionAfterReadHook {
  return async ({ doc, req }) => {
    if (isEditor({ req })) return doc;
    const consentRef = (doc as Doc)['consentRef'];
    if (typeof consentRef === 'string' && (await check(consentRef))) return doc;
    return { ...doc, images: [], story: null };
  };
}

export function requireGalleryConsent(check: ConsentCheck, now = () => new Date()) {
  const hook: CollectionBeforeChangeHook = async ({ data, originalDoc, req }) => {
    if (data._status !== 'published') return data;
    const merged = { ...(originalDoc as Doc | undefined), ...data };
    const projectRef = merged['projectRef'];
    const consentRef = merged['consentRef'];
    if (typeof projectRef !== 'string' || typeof consentRef !== 'string') {
      throw new APIError('A gallery needs its project and consent record.', 422, undefined, true);
    }
    const answer = await check(projectRef, consentRef, readCookie(req.headers, SESSION_COOKIE));
    if (answer === 'unavailable') {
      const message = 'Projects could not confirm consent just now. Try publishing again.';
      throw new APIError(message, 422, undefined, true);
    }
    if (answer === 'missing') {
      const message = 'The customer has not agreed to show this project.';
      throw new APIError(message, 422, undefined, true);
    }
    return { ...data, consentCheckedAt: now().toISOString() };
  };
  return hook;
}
