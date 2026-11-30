// A stock summary import's preview (docs/design/seller-api.md §6.4): the text the browser read
// from Tally's file, sent to core-api as the signed-in owner. Seller Hub's own origin and JSON only
// (S7), with its own size limit (server actions keep Next's default); the business the page was
// loaded for must still be the active one.
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { MAX_IMPORT_CHARS } from '../../../../../lib/integrations';
import { LOCATION_ID } from '../../../../../lib/paths';
import { crossSiteRefusal } from '../../../../../lib/same-origin';
import { apiSeller, coreApi } from '../../../../../lib/session';

/** 2 million characters of text, JSON-escaped (up to six bytes each for control characters). */
const MAX_BODY_BYTES = 8 * 1024 * 1024;

const Body = z.object({
  orgId: z.string().max(40),
  locationId: z.string().regex(LOCATION_ID),
  format: z.enum(['xml', 'csv']),
  content: z.string().min(1).max(MAX_IMPORT_CHARS),
  applyPrices: z.boolean(),
});

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(request: NextRequest) {
  const refused = crossSiteRefusal(request);
  if (refused) return refused;
  if (Number(request.headers.get('content-length') ?? '0') > MAX_BODY_BYTES) {
    return json({ error: 'FILE_INVALID' }, 413);
  }
  const who = await apiSeller();
  if ('response' in who) return who.response;
  const { seller } = who;
  const text = await request.text().catch(() => '');
  if (text.length > MAX_BODY_BYTES) return json({ error: 'FILE_INVALID' }, 413);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = null;
  }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return json({ error: 'form' }, 422);
  const { orgId, ...body } = parsed.data;
  if (orgId !== seller.org.id) return json({ error: 'ORG_CHANGED' }, 409);
  if (!seller.isOwner) return json({ error: 'owners_only' }, 403);
  const { data, error, response } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/tally/imports',
    { params: { path: { orgId } }, body },
  );
  if (!data) {
    const code = (error as { error?: { code?: string } } | undefined)?.error?.code ?? 'failed';
    return json({ error: code }, response.status);
  }
  return json(data);
}
