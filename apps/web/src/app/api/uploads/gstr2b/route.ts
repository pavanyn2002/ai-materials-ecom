// A business's GSTR-2B files (docs/design/gstr2b-reconciliation.md G-I1, §6; FG-29). Server
// actions are held at 1 MB (R1-52 APP-16) and a month's 2B is often more, so the browser posts the
// files here as JSON with the business in the address (`for`): web's own Origin and JSON only, as
// web's other JSON routes; the business is made the session's and core-api imports them as the
// customer (its permission and the business's GSTIN are core-api's to check). The browser's
// attempt id is the Idempotency-Key, so a retry never imports twice.
import { NextResponse } from 'next/server';
import { ORG_ID } from '../../../../lib/account/boq-owners';
import { MAX_FILE_BYTES, PERIOD, refusalOf } from '../../../../lib/account/gstr2b';
import { jsonRefusal, refuse } from '../../../../lib/account/same-origin';
import { coreApi, sessionToken } from '../../../../lib/account/session';
import { boqOrgsOf } from '../../../account/(signed-in)/boqs/org';

const ATTEMPT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Six files at most, each within core-api's limit. */
const MAX_BODY_BYTES = 16 * 1024 * 1024;

interface Body {
  period: string;
  attempt: string;
  files: { name: string; format: 'json' | 'csv'; content: string }[];
}

function bodyOf(value: unknown): Body | null {
  const b = value as Partial<Body> | null;
  if (!b || typeof b.period !== 'string' || !PERIOD.test(b.period)) return null;
  if (typeof b.attempt !== 'string' || !ATTEMPT.test(b.attempt)) return null;
  if (!Array.isArray(b.files) || b.files.length < 1 || b.files.length > 6) return null;
  const ok = b.files.every(
    (f) =>
      typeof f?.name === 'string' &&
      f.name.length >= 1 &&
      f.name.length <= 100 &&
      (f.format === 'json' || f.format === 'csv') &&
      typeof f.content === 'string' &&
      f.content.length >= 1 &&
      f.content.length <= MAX_FILE_BYTES,
  );
  return ok ? (b as Body) : null;
}

export async function POST(request: Request) {
  const refused = jsonRefusal(request);
  if (refused) return refused;
  const orgId = new URL(request.url).searchParams.get('for') ?? '';
  if (!ORG_ID.test(orgId)) return refuse('FORBIDDEN', 403);
  const size = Number(request.headers.get('content-length'));
  if (!Number.isSafeInteger(size) || size < 1) return refuse('LENGTH_REQUIRED', 411);
  if (size > MAX_BODY_BYTES) return refuse('FILE_TOO_LARGE', 413);
  const token = await sessionToken();
  if (!token) return refuse('UNAUTHENTICATED', 401);
  const body = bodyOf(await request.json().catch(() => null));
  if (!body) return refuse('FILE_UNREADABLE', 422);
  const { acting } = await boqOrgsOf(token, orgId);
  if (!acting) return refuse('FORBIDDEN', 403);
  const { data, error, response } = await coreApi(token).POST('/v1/orgs/{orgId}/gstr2b/imports', {
    params: { path: { orgId }, header: { 'idempotency-key': body.attempt } },
    body: { period: body.period, files: body.files },
  });
  if (!data) return refuse(refusalOf(error), response.status);
  return NextResponse.json(
    { period: data.import.period, entries: data.import.entriesCount },
    { status: 201, headers: { 'cache-control': 'no-store' } },
  );
}
